// Rushly Orders Route
// Saves which restaurant each order belongs to, who ordered it and how it's paid

const express = require('express');
const crypto = require('crypto');
const { requireKitchen, sameText } = require('./kitchenAuth');
const { readOrders, saveOrders } = require('./orderStore');
const payments = require('./payments');
const accounts = require('./accounts');
const { openStatus } = require('./hours');
const { priceItem } = require('./menuOptions');

const router = express.Router();
const restaurants = require('./restaurantList');   // data/restaurants.json + data/local-restaurants.json

// Order status:
//   awaiting_payment  card order whose customer is still on Stripe's page (the kitchen doesn't see it yet)
//   expired           card order that was never paid (never sent to the kitchen)
//   new / preparing / ready / completed   the kitchen's steps
//   cancelled         the kitchen rejected it (card payments are refunded)
const FINISHED = ['completed', 'cancelled', 'expired'];
const HIDDEN_FROM_KITCHEN = ['awaiting_payment', 'expired'];

// Change one order safely: re-read the file right before saving, since Stripe calls take time
// and another request may have saved in the meantime. fn returns true if it changed the order.
function updateOrder(id, fn) {
  const orders = readOrders();
  const order = orders.find(o => o.id === id);
  if (order && fn(order)) saveOrders(orders);
  return order;
}

// For a card order still waiting on payment, ask Stripe whether it has been paid (or its page expired)
async function refreshPayment(order) {
  try {
    const session = await payments.fetchSession(order);
    if (!session) return order;
    return updateOrder(order.id, o => payments.applySession(o, session)) || order;
  } catch (err) {
    return order;   // Stripe unreachable: show what we have and try again next time
  }
}

// GET all orders - kitchen only (they include customer names, phones and addresses)
// First checks with Stripe on recent card orders still waiting, in case the customer paid and closed the page.
const lastChecked = new Map();   // order id -> when we last asked Stripe
router.get('/', requireKitchen, async (req, res) => {
  const now = Date.now();
  const waiting = readOrders().filter(o => o.status === 'awaiting_payment'
    && now - new Date(o.createdAt) < 2 * 3600000
    && now - (lastChecked.get(o.id) || 0) > 15000);
  for (const o of waiting) lastChecked.set(o.id, now);
  await Promise.all(waiting.map(refreshPayment));
  res.json(readOrders().filter(o => !HIDDEN_FROM_KITCHEN.includes(o.status)));
});

// The customer's secret code (sent as the X-Order-Token header) must match.
// A wrong or missing code gets the same answer as a missing order, so order numbers can't be probed.
function customerOrder(req) {
  const order = readOrders().find(o => o.id === parseInt(req.params.id));
  const token = req.get('x-order-token') || '';
  return order && order.token && token && sameText(token, order.token) ? order : null;
}

// What a customer sees of their order: everything except the kitchen's own notes
function forCustomer(order) {
  const { history, sentBack, ...rest } = order;
  return { ...rest, items: (order.items || []).map(({ done, ...item }) => item) };
}

// GET one order - for customer tracking
router.get('/:id', async (req, res) => {
  let order = customerOrder(req);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (order.status === 'awaiting_payment') order = await refreshPayment(order);
  res.json(forCustomer(order));
});

// POST /:id/pay - send the customer back to Stripe to finish paying
router.post('/:id/pay', async (req, res) => {
  let order = customerOrder(req);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (order.status !== 'awaiting_payment') return res.status(409).json({ message: 'This order is not waiting for payment.', order: forCustomer(order) });
  try {
    const session = await payments.fetchSession(order);
    if (session?.status === 'open') return res.json({ checkoutUrl: session.url });
    if (session) order = updateOrder(order.id, o => payments.applySession(o, session)) || order;
    res.status(409).json({ message: 'This payment page has closed.', order: forCustomer(order) });
  } catch (err) {
    res.status(502).json({ message: 'Could not reach the payment service. Try again in a moment.' });
  }
});

// ---- Stopping fake orders ----
// Limits per network address and per phone number. Kept in memory, so they reset when the server restarts.
// If the site is put behind a proxy or host that forwards requests, add app.set('trust proxy', 1) in
// server.js so req.ip is the customer's address and not the proxy's.
const ORDERS_PER_IP = 5;            // new orders...
const IP_WINDOW_MIN = 10;           // ...per this many minutes
const OPEN_ORDERS_PER_PHONE = 3;    // unfinished orders one phone number may have at once
const MAX_PER_ITEM = 20;
const MAX_ITEMS = 50;
const recentByIp = new Map();       // ip -> [times of recent orders]

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const digits = phone => phone.replace(/\D/g, '');

// An unfinished order counts against the phone limit, unless it's an unpaid card order whose payment page has closed
function stillOpen(o, now) {
  if (FINISHED.includes(o.status)) return false;
  if (o.status === 'awaiting_payment') return now - new Date(o.createdAt) < (payments.PAY_WINDOW_MIN + 2) * 60000;
  return true;
}

// The browser only says which restaurant, which menu items and how many. The server looks up names and
// prices in data/restaurants.json and works out the total itself, so they can't be made up.
// Card orders get a Stripe checkout page; the kitchen sees them only once they're paid.
async function createOrder(req, res, staffOrder = false) {
  const { items, orderType, restaurantId, customer, website, paymentMethod, paidWith } = req.body || {};
  const fail = (code, message) => res.status(code).json({ message });

  // Hidden form field: people never see it, bots fill it in
  if (!staffOrder && website) return fail(400, 'Could not place the order.');

  // Too many orders from this address recently
  const now = Date.now();
  if (!staffOrder && recentByIp.size > 5000) {   // forget addresses that have gone quiet
    for (const [ip, times] of recentByIp) if (times.every(t => now - t >= IP_WINDOW_MIN * 60000)) recentByIp.delete(ip);
  }
  const recent = (recentByIp.get(req.ip) || []).filter(t => now - t < IP_WINDOW_MIN * 60000);
  if (!staffOrder && recent.length >= ORDERS_PER_IP) {
    return fail(429, `Too many orders from this device. Please wait ${IP_WINDOW_MIN} minutes and try again.`);
  }

  // Restaurant and order type must be real
  const restaurant = restaurants.find(r => r.id === Number(restaurantId));
  if (!restaurant) return fail(400, 'That restaurant was not found.');
  const type = orderType || restaurant.orderTypes[0];
  const validStaffType = ['pickup', 'delivery', 'eatIn'].includes(type)
    && (type !== 'delivery' || restaurant.orderTypes.includes('delivery'));
  if (staffOrder ? !validStaffType : !restaurant.orderTypes.includes(type)) {
    return fail(400, `${restaurant.name} does not offer that order type.`);
  }

  // Only while the restaurant is open (bad hours in the data never block orders)
  let hours = { open: true, opens: '' };
  try { hours = openStatus(restaurant); } catch { /* reported when the server starts */ }
  if (!staffOrder && !hours.open) {
    return fail(409, `${restaurant.name} is closed right now${hours.opens ? ` and opens ${hours.opens}` : ''}. Your cart is saved.`);
  }

  // Public delivery orders are paid online; staff-entered delivery orders are paid when delivered.
  const method = staffOrder ? 'counter' : paymentMethod === 'counter' ? 'counter' : 'online';
  if (!staffOrder && method === 'counter' && type === 'delivery') return fail(400, 'Delivery orders must be paid by card.');
  if (method === 'online' && !payments.enabled()) {
    return fail(503, type === 'delivery'
      ? 'Card payments are not set up yet, so delivery is not available. Choose pickup and pay at the restaurant.'
      : 'Card payments are not set up yet. Choose to pay at the restaurant.');
  }

  // Items must be on this restaurant's menu, in sensible amounts
  if (!Array.isArray(items) || items.length === 0) return fail(400, 'Cart is empty');
  // Same item with the same choices = one line. Names and prices come from the menu, never from the browser.
  const byLine = new Map();   // "id:choices" -> line
  for (const i of items) {
    const quantity = Number(i?.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_PER_ITEM) {
      return fail(400, `You can order between 1 and ${MAX_PER_ITEM} of each item.`);
    }
    const item = restaurant.menu.find(m => m.id === Number(i?.id));
    if (!item) return fail(400, 'An item in your cart is no longer on the menu. Please refresh.');
    const picks = Array.isArray(i.options) ? i.options.slice(0, 20).map(p => (p === null || p === undefined ? null
      : Array.isArray(p) ? p.slice(0, 20).map(Number) : Number(p))) : [];
    const priced = priceItem(restaurant, item, picks);
    if (priced.error) return fail(400, priced.error);
    const key = item.id + ':' + picks.map(p => (Array.isArray(p) ? p.join('+') : p)).join('.');
    const line = byLine.get(key) || { id: item.id, name: item.name, ...(priced.labels.length ? { options: priced.labels } : {}), price: priced.price, quantity: 0 };
    line.quantity += quantity;
    byLine.set(key, line);
  }
  const lines = [...byLine.values()];
  if (lines.some(l => l.quantity > MAX_PER_ITEM)) return fail(400, `You can order between 1 and ${MAX_PER_ITEM} of each item.`);
  if (lines.reduce((n, l) => n + l.quantity, 0) > MAX_ITEMS) {
    return fail(400, `Orders are limited to ${MAX_ITEMS} items. For bigger orders, please call ${restaurant.name}.`);
  }
  const total = Math.round(lines.reduce((sum, l) => sum + l.price * l.quantity, 0) * 100) / 100;

  // Online orders need a name and phone; staff orders can use Walk-in and omit the phone.
  const name = clean(customer?.name, 60) || (staffOrder ? 'Walk-in' : '');
  const phone = clean(customer?.phone, 25);
  const address = clean(customer?.address, 200);
  const tableNumber = clean(customer?.tableNumber, 30);
  const notes = clean(customer?.notes, 300);
  if (!name) return fail(400, 'Please enter your name.');
  if (phone && (digits(phone).length < 7 || digits(phone).length > 15)) return fail(400, 'Please enter a valid phone number.');
  if (!staffOrder && !phone) return fail(400, 'Please enter a valid phone number.');
  if (type === 'delivery' && !address) return fail(400, 'Please enter a delivery address.');

  // One phone number can't have a pile of orders waiting at once
  const orders = readOrders();
  const open = staffOrder ? [] : orders.filter(o => stillOpen(o, now) && o.customer && digits(o.customer.phone) === digits(phone));
  if (!staffOrder && open.length >= OPEN_ORDERS_PER_PHONE) {
    return fail(429, `You already have ${open.length} orders in progress. Please wait for one to finish before ordering again.`);
  }

  const newOrder = {
    id: orders.reduce((max, o) => Math.max(max, o.id), 0) + 1,
    items: lines,
    orderType: type,
    total,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    customer: {
      name, phone, address: type === 'delivery' ? address : '', notes,
      ...(staffOrder && type === 'eatIn' && tableNumber ? { tableNumber } : {})
    },
    status: method === 'online' ? 'awaiting_payment' : 'new',
    payment: { method, status: method === 'online' ? 'pending' : 'unpaid' },
    ...(staffOrder ? { source: 'pos' } : {}),
    token: crypto.randomBytes(18).toString('base64url'),   // the customer's secret code for tracking
    createdAt: new Date().toISOString()
  };
  // Staff took the money when the order was entered
  if (staffOrder && ['cash', 'card'].includes(paidWith)) {
    Object.assign(newOrder.payment, { status: 'paid', paidWith, paidAt: newOrder.createdAt });
  }
  const user = staffOrder ? null : accounts.currentUser(req);   // signed in? link the order to the account
  if (user) newOrder.userId = user.id;
  orders.push(newOrder);
  saveOrders(orders);
  if (!staffOrder) {
    recent.push(now);
    recentByIp.set(req.ip, recent);
  }

  if (method === 'counter') return res.status(201).json({ message: 'Order saved!', order: newOrder });

  // Card order: open a Stripe checkout page for it
  try {
    const session = await payments.createCheckout(newOrder, req);
    const saved = updateOrder(newOrder.id, o => { o.payment.sessionId = session.id; return true; });
    res.status(201).json({ message: 'Order saved, waiting for payment.', order: saved, checkoutUrl: session.url });
  } catch (err) {
    console.error('Stripe checkout failed:', err.message);
    updateOrder(newOrder.id, o => { o.status = 'expired'; o.payment.status = 'failed'; return true; });
    fail(502, 'Could not start the card payment. Please try again in a moment.');
  }
}

// Staff orders use the same validated menu/pricing flow, require kitchen sign-in, and are paid in person.
router.post('/pos', requireKitchen, (req, res) => createOrder(req, res, true));
router.post('/', (req, res) => createOrder(req, res));

// ---- Kitchen and staff actions (kitchen sign-in needed for all of them) ----
const STEP_ORDER = ['new', 'preparing', 'ready', 'completed'];
const now_ = () => new Date().toISOString();
function logStep(o, status, extra = {}) {
  o.history = Array.isArray(o.history) ? o.history.slice(-30) : [];
  o.history.push({ status, at: now_(), ...extra });
}

// PATCH status - new / preparing / ready / completed, or cancelled (kitchen rejects the order)
// Moving an order to an earlier step with { reason } "sends it back" (a remake, wrong item...); without one it's an undo or recall.
// Rejecting an order that was paid by card refunds the payment first.
router.patch('/:id', requireKitchen, async (req, res) => {
  const id = parseInt(req.params.id);
  const order = readOrders().find(o => o.id === id);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (HIDDEN_FROM_KITCHEN.includes(order.status)) return res.status(409).json({ message: 'This order has not been paid.' });

  const { status } = req.body || {};
  const reason = clean(req.body?.reason, 120);
  if (![...STEP_ORDER, 'cancelled'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status' });
  }
  if (order.status === 'cancelled' && status !== 'cancelled' && order.payment?.status === 'refunded') {
    return res.status(409).json({ message: `Order #${id} was cancelled and refunded, so it cannot be reopened. Start a new order instead.` });
  }

  let refunded = false;
  const paidByCard = order.payment?.method === 'online' && order.payment?.status === 'paid';
  if (status === 'cancelled' && order.status !== 'cancelled' && paidByCard) {
    try {
      await payments.refund(order);
      refunded = true;
    } catch (err) {
      console.error('Stripe refund failed:', err.message);
      return res.status(502).json({ message: `Could not refund the card payment for order #${id}, so it was not rejected. Try again, or refund it from the Stripe dashboard.` });
    }
  }

  const saved = updateOrder(id, o => {
    const from = o.status;
    if (from === status) return false;
    const back = STEP_ORDER.includes(from) && STEP_ORDER.indexOf(status) < STEP_ORDER.indexOf(from);
    o.status = status;
    if (refunded) { o.payment.status = 'refunded'; o.payment.refundedAt = now_(); }
    // Paid at the counter, then cancelled: the money is handed back in person
    if (status === 'cancelled' && o.payment?.method === 'counter' && o.payment.status === 'paid') {
      o.payment.status = 'refunded'; o.payment.refundedAt = now_();
    }
    if (status === 'ready') o.readyAt = now_();
    if (status === 'completed') o.completedAt = now_();
    // Sent back with a reason (remake, wrong item...): the kitchen starts again, so its items are un-checked.
    // Moving back without a reason is just an undo or a recall, and changes nothing else.
    const sentBack = (back && reason) || from === 'cancelled';
    if (sentBack) {
      o.sentBack = { reason: reason || 'Reopened', from, at: now_(), count: (o.sentBack?.count || 0) + 1 };
      for (const item of o.items || []) delete item.done;
    }
    if (back) { if (STEP_ORDER.indexOf(status) < 2) delete o.readyAt; delete o.completedAt; }
    logStep(o, status, sentBack ? { from, reason: o.sentBack.reason } : { from });
    return true;
  }) || order;
  res.json({ message: 'Status updated', order: saved });
});

// PATCH /:id/items/:index { done } - the kitchen ticks off one line of the order as it's made
router.patch('/:id/items/:index', requireKitchen, (req, res) => {
  const id = parseInt(req.params.id);
  const index = parseInt(req.params.index);
  let found = false;
  const saved = updateOrder(id, o => {
    const item = o.items?.[index];
    if (!item || HIDDEN_FROM_KITCHEN.includes(o.status)) return false;
    found = true;
    if (req.body?.done) item.done = true; else delete item.done;
    return true;
  });
  if (!found) return res.status(404).json({ message: 'That item was not found.' });
  res.json({ order: saved });
});

// POST /:id/payment { status: 'paid', paidWith: 'cash' | 'card' } or { status: 'unpaid' }
// For orders paid in person (at the counter, at the table, or on delivery). Online card payments are handled by Stripe.
router.post('/:id/payment', requireKitchen, (req, res) => {
  const id = parseInt(req.params.id);
  const order = readOrders().find(o => o.id === id);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (order.payment?.method !== 'counter') return res.status(409).json({ message: 'This order was paid online.' });
  if (order.status === 'cancelled') return res.status(409).json({ message: 'This order was cancelled.' });
  const { status, paidWith } = req.body || {};
  if (status === 'paid' && !['cash', 'card'].includes(paidWith)) return res.status(400).json({ message: 'Choose cash or card.' });
  if (!['paid', 'unpaid'].includes(status)) return res.status(400).json({ message: 'Invalid payment status' });
  const saved = updateOrder(id, o => {
    if (status === 'paid') { o.payment.status = 'paid'; o.payment.paidWith = paidWith; o.payment.paidAt = now_(); }
    else { o.payment.status = 'unpaid'; delete o.payment.paidWith; delete o.payment.paidAt; }
    return true;
  });
  res.json({ order: saved });
});

module.exports = router;
