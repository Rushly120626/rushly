// Rushly Orders Route
// Saves which restaurant each order belongs to and who ordered it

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

// POST new order - must include restaurantId and the customer's details
router.post('/', (req, res) => {
  const { items, orderType, total, restaurantId, restaurantName, customer } = req.body;
  if (!items || items.length === 0) {
    return res.status(400).json({ message: 'Cart is empty' });
  }

  // Customer details: name and phone always, address only for delivery
  const type = orderType || 'delivery';
  const name = String(customer?.name || '').trim();
  const phone = String(customer?.phone || '').trim();
  const address = String(customer?.address || '').trim();
  const notes = String(customer?.notes || '').trim();
  if (!name) return res.status(400).json({ message: 'Please enter your name.' });
  if (phone.replace(/\D/g, '').length < 7) return res.status(400).json({ message: 'Please enter a valid phone number.' });
  if (type === 'delivery' && !address) return res.status(400).json({ message: 'Please enter a delivery address.' });

  const orders = readOrders();
  const newOrder = {
    id: orders.reduce((max, o) => Math.max(max, o.id), 0) + 1,
    items,
    orderType: type,
    total,
    restaurantId: restaurantId || null,
    restaurantName: restaurantName || 'Unknown',
    customer: { name, phone, address: type === 'delivery' ? address : '', notes },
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
