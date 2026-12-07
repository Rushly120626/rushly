// Rushly payments with Stripe
// Card orders are paid on Stripe's own checkout page, so card numbers never reach this server.
// Settings in .env:
//   STRIPE_SECRET_KEY      sk_test_... while testing, sk_live_... for real money (required for card payments)
//   STRIPE_WEBHOOK_SECRET  whsec_... lets Stripe tell us about payments even if the customer closes the page (optional)
//   PUBLIC_URL             the site's address, e.g. https://rushly.example, used for the links back from Stripe (optional)

const express = require('express');
const Stripe = require('stripe');
const { readOrders, saveOrders } = require('./orderStore');

const key = process.env.STRIPE_SECRET_KEY || '';
const stripe = key ? new Stripe(key) : null;
const enabled = () => Boolean(stripe);
const testMode = /^(sk|rk)_test_/.test(key);
const PAY_WINDOW_MIN = 31;   // Stripe requires at least 30 minutes

const router = express.Router();

// Where Stripe sends the customer back to
function siteUrl(req) {
  return (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

// Start a Stripe checkout page for an order. Names and prices come from the saved order, which the server priced.
async function createCheckout(order, req) {
  const back = `${siteUrl(req)}/#/order/${order.id}`;
  return stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: order.items.map(i => ({
      quantity: i.quantity,
      price_data: { currency: 'usd', unit_amount: Math.round(i.price * 100), product_data: { name: i.options?.length ? `${i.name} (${i.options.join(', ')})` : i.name } }
    })),
    client_reference_id: String(order.id),
    metadata: { orderId: String(order.id) },
    payment_intent_data: { description: `Rushly order #${order.id} - ${order.restaurantName}`, metadata: { orderId: String(order.id) } },
    success_url: back,
    cancel_url: back,
    expires_at: Math.floor(Date.now() / 1000) + PAY_WINDOW_MIN * 60
  });
}

// Copy what Stripe says about a checkout session onto the order. Returns true if the order changed.
function applySession(order, session) {
  if (order.status !== 'awaiting_payment' || !order.payment || session.id !== order.payment.sessionId) return false;
  if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
    order.status = 'new';                      // now the kitchen sees it
    order.payment.status = 'paid';
    order.payment.paidAt = new Date().toISOString();
    order.payment.paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null;
    return true;
  }
  if (session.status === 'expired') {
    order.status = 'expired';                  // never paid, never sent to the kitchen
    order.payment.status = 'expired';
    return true;
  }
  return false;
}

// Ask Stripe for the latest on an unpaid card order's checkout page (null if there is nothing to ask)
async function fetchSession(order) {
  if (!stripe || order.status !== 'awaiting_payment' || !order.payment?.sessionId) return null;
  return stripe.checkout.sessions.retrieve(order.payment.sessionId);
}

// Give a card payment back (used when the kitchen rejects a paid order)
async function refund(order) {
  return stripe.refunds.create({ payment_intent: order.payment.paymentIntent, metadata: { orderId: String(order.id) } });
}

// Tells the customer app which ways to pay are available
router.get('/config', (req, res) => {
  res.json({ online: enabled(), testMode });
});

// Stripe calls this when a payment finishes or a checkout page expires.
// It needs the raw request body to check Stripe's signature, so server.js mounts this router before express.json().
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) return res.status(404).end();
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), secret);
  } catch (err) {
    return res.status(400).send('Bad signature');
  }
  if (['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.expired'].includes(event.type)) {
    const session = event.data.object;
    const orders = readOrders();
    const order = orders.find(o => String(o.id) === session.metadata?.orderId);
    if (order && applySession(order, session)) saveOrders(orders);
  }
  res.json({ received: true });
});

module.exports = { router, enabled, createCheckout, fetchSession, applySession, refund, PAY_WINDOW_MIN };
