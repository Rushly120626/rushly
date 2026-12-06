// Rushly Orders Route
// Handles saving, viewing, and updating order status

const express = require('express');
const fs = require('fs');
const path = require('path');

// Create router for /api/orders requests
const router = express.Router();

// File where orders are stored
const ordersFile = path.join(__dirname, '../data/orders.json');

// Helper: read orders from JSON file
function readOrders() {
  try {
    const data = fs.readFileSync(ordersFile, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    // If file missing, start empty
    return [];
  }
}

// Helper: save orders to JSON file
function saveOrders(orders) {
  fs.writeFileSync(ordersFile, JSON.stringify(orders, null, 2));
}

// GET /api/orders - get all orders (for restaurant dashboard)
router.get('/', (req, res) => {
  const orders = readOrders();
  res.json(orders);
});

// GET /api/orders/:id - get ONE order (for customer tracking)
router.get('/:id', (req, res) => {
  const orders = readOrders();
  const order = orders.find(o => o.id === parseInt(req.params.id));
  if (!order) {
    return res.status(404).json({ message: 'Order not found' });
  }
  res.json(order);
});

// POST /api/orders - create a new order
router.post('/', (req, res) => {
  const { items, orderType, total } = req.body;

  // Must have items to order
  if (!items || items.length === 0) {
    return res.status(400).json({ message: 'Cart is empty' });
  }

  const orders = readOrders();

  // Create new order with default status = new
  const newOrder = {
    id: orders.length + 1,
    items,
    orderType: orderType || 'delivery',
    total,
    status: 'new', // new, preparing, ready, completed
    createdAt: new Date().toISOString()
  };

  orders.push(newOrder);
  saveOrders(orders);

  res.status(201).json({ message: 'Order saved!', order: newOrder });
});

// PATCH /api/orders/:id - update order status
router.patch('/:id', (req, res) => {
  const orders = readOrders();
  const orderId = parseInt(req.params.id);
  const order = orders.find(o => o.id === orderId);

  if (!order) {
    return res.status(404).json({ message: 'Order not found' });
  }

  const { status } = req.body;
  const allowed = ['new', 'preparing', 'ready', 'completed'];

  // Only allow valid statuses
  if (!allowed.includes(status)) {
    return res.status(400).json({ message: 'Invalid status' });
  }

  order.status = status;
  saveOrders(orders);

  res.json({ message: 'Status updated', order });
});

module.exports = router;