// Rushly Orders Route
// Saves which restaurant each order belongs to and who ordered it

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { requireKitchen, sameText } = require('./kitchenAuth');

const router = express.Router();
const ordersFile = path.join(__dirname, '../data/orders.json');
const restaurants = require('../data/restaurants.json');

// Read orders from file, or empty if missing
function readOrders() {
  try {
    const data = fs.readFileSync(ordersFile, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    return [];
  }
}

// Save orders to file
function saveOrders(orders) {
  fs.writeFileSync(ordersFile, JSON.stringify(orders, null, 2));
}

// GET all orders - kitchen only (they include customer names, phones and addresses)
router.get('/', requireKitchen, (req, res) => {
  res.json(readOrders());
});

// GET one order - for customer tracking
// Needs the secret code the customer got when ordering, sent as the X-Order-Token header.
// A wrong or missing code gets the same answer as a missing order, so order numbers can't be probed.
router.get('/:id', (req, res) => {
  const order = readOrders().find(o => o.id === parseInt(req.params.id));
  const token = req.get('x-order-token') || '';
  if (!order || !order.token || !token || !sameText(token, order.token)) {
    return res.status(404).json({ message: 'Order not found' });
  }
  res.json(order);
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
const FINISHED = ['completed', 'cancelled'];

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const digits = phone => phone.replace(/\D/g, '');

// POST new order
// The browser only says which restaurant, which menu items and how many. The server looks up names and
// prices in data/restaurants.json and works out the total itself, so they can't be made up.
router.post('/', (req, res) => {
  const { items, orderType, restaurantId, customer, website } = req.body || {};
  const fail = (code, message) => res.status(code).json({ message });

  // Hidden form field: people never see it, bots fill it in
  if (website) return fail(400, 'Could not place the order.');

  // Too many orders from this address recently
  const now = Date.now();
  if (recentByIp.size > 5000) {   // forget addresses that have gone quiet
    for (const [ip, times] of recentByIp) if (times.every(t => now - t >= IP_WINDOW_MIN * 60000)) recentByIp.delete(ip);
  }
  const recent = (recentByIp.get(req.ip) || []).filter(t => now - t < IP_WINDOW_MIN * 60000);
  if (recent.length >= ORDERS_PER_IP) {
    return fail(429, `Too many orders from this device. Please wait ${IP_WINDOW_MIN} minutes and try again.`);
  }

  // Restaurant and order type must be real
  const restaurant = restaurants.find(r => r.id === Number(restaurantId));
  if (!restaurant) return fail(400, 'That restaurant was not found.');
  const type = orderType || restaurant.orderTypes[0];
  if (!restaurant.orderTypes.includes(type)) return fail(400, `${restaurant.name} does not offer that order type.`);

  // Items must be on this restaurant's menu, in sensible amounts
  if (!Array.isArray(items) || items.length === 0) return fail(400, 'Cart is empty');
  const wanted = new Map();   // menu item id -> quantity
  for (const i of items) {
    const quantity = Number(i?.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_PER_ITEM) {
      return fail(400, `You can order between 1 and ${MAX_PER_ITEM} of each item.`);
    }
    if (!restaurant.menu.some(m => m.id === Number(i?.id))) return fail(400, 'An item in your cart is no longer on the menu. Please refresh.');
    wanted.set(Number(i.id), (wanted.get(Number(i.id)) || 0) + quantity);
  }
  const lines = restaurant.menu.filter(m => wanted.has(m.id))
    .map(m => ({ id: m.id, name: m.name, price: m.price, quantity: wanted.get(m.id) }));
  if (lines.some(l => l.quantity > MAX_PER_ITEM)) return fail(400, `You can order between 1 and ${MAX_PER_ITEM} of each item.`);
  if (lines.reduce((n, l) => n + l.quantity, 0) > MAX_ITEMS) {
    return fail(400, `Orders are limited to ${MAX_ITEMS} items. For bigger orders, please call ${restaurant.name}.`);
  }
  const total = Math.round(lines.reduce((sum, l) => sum + l.price * l.quantity, 0) * 100) / 100;

  // Customer details: name and phone always, address only for delivery
  const name = clean(customer?.name, 60);
  const phone = clean(customer?.phone, 25);
  const address = clean(customer?.address, 200);
  const notes = clean(customer?.notes, 300);
  if (!name) return fail(400, 'Please enter your name.');
  if (digits(phone).length < 7 || digits(phone).length > 15) return fail(400, 'Please enter a valid phone number.');
  if (type === 'delivery' && !address) return fail(400, 'Please enter a delivery address.');

  // One phone number can't have a pile of orders waiting at once
  const orders = readOrders();
  const open = orders.filter(o => !FINISHED.includes(o.status) && o.customer && digits(o.customer.phone) === digits(phone));
  if (open.length >= OPEN_ORDERS_PER_PHONE) {
    return fail(429, `You already have ${open.length} orders in progress. Please wait for one to finish before ordering again.`);
  }

  const newOrder = {
    id: orders.reduce((max, o) => Math.max(max, o.id), 0) + 1,
    items: lines,
    orderType: type,
    total,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    customer: { name, phone, address: type === 'delivery' ? address : '', notes },
    status: 'new',
    token: crypto.randomBytes(18).toString('base64url'),   // the customer's secret code for tracking
    createdAt: new Date().toISOString()
  };

  orders.push(newOrder);
  saveOrders(orders);
  recent.push(now);
  recentByIp.set(req.ip, recent);
  res.status(201).json({ message: 'Order saved!', order: newOrder });
});

// PATCH status - new / preparing / ready / completed, or cancelled (kitchen rejects the order) - kitchen only
router.patch('/:id', requireKitchen, (req, res) => {
  const orders = readOrders();
  const order = orders.find(o => o.id === parseInt(req.params.id));
  if (!order) return res.status(404).json({ message: 'Order not found' });

  const { status } = req.body;
  if (!['new','preparing','ready','completed','cancelled'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status' });
  }

  order.status = status;
  saveOrders(orders);
  res.json({ message: 'Status updated', order });
});

module.exports = router;
