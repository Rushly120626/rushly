// Rushly Orders Route
// Saves which restaurant each order belongs to

const express = require('express');
const fs = require('fs');
const path = require('path');

const router = express.Router();
const ordersFile = path.join(__dirname, '../data/orders.json');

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

// GET all orders - for kitchen
router.get('/', (req, res) => {
  res.json(readOrders());
});

// GET one order - for customer tracking
router.get('/:id', (req, res) => {
  const order = readOrders().find(o => o.id === parseInt(req.params.id));
  if (!order) return res.status(404).json({ message: 'Order not found' });
  res.json(order);
});

// POST new order - must include restaurantId
router.post('/', (req, res) => {
  const { items, orderType, total, restaurantId, restaurantName } = req.body;
  if (!items || items.length === 0) {
    return res.status(400).json({ message: 'Cart is empty' });
  }

  const orders = readOrders();
  const newOrder = {
    id: orders.length + 1,
    items,
    orderType: orderType || 'delivery',
    total,
    restaurantId: restaurantId || null,
    restaurantName: restaurantName || 'Unknown',
    status: 'new',
    createdAt: new Date().toISOString()
  };

  orders.push(newOrder);
  saveOrders(orders);
  res.status(201).json({ message: 'Order saved!', order: newOrder });
});

// PATCH status - new / preparing / ready / completed
router.patch('/:id', (req, res) => {
  const orders = readOrders();
  const order = orders.find(o => o.id === parseInt(req.params.id));
  if (!order) return res.status(404).json({ message: 'Order not found' });

  const { status } = req.body;
  if (!['new','preparing','ready','completed'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status' });
  }

  order.status = status;
  saveOrders(orders);
  res.json({ message: 'Status updated', order });
});

module.exports = router;
