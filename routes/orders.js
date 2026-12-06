// Rushly Orders Route
// Handles saving and viewing customer orders

const express = require('express');
const fs = require('fs');
const path = require('path');

// Create a router to handle /api/orders requests
const router = express.Router();

// Path to the file where orders are stored
const ordersFile = path.join(__dirname, '../data/orders.json');

// Helper: read orders from the JSON file
function readOrders() {
  try {
    const data = fs.readFileSync(ordersFile, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    // If file is missing or broken, start with empty list
    return [];
  }
}

// Helper: save orders to the JSON file
function saveOrders(orders) {
  fs.writeFileSync(ordersFile, JSON.stringify(orders, null, 2));
}

// GET /api/orders - get all orders (for restaurant view later)
router.get('/', (req, res) => {
  const orders = readOrders();
  res.json(orders);
});

// POST /api/orders - place a new order from the frontend
router.post('/', (req, res) => {
  const { items, orderType, total } = req.body;

  // Basic validation: must have items
  if (!items || items.length === 0) {
    return res.status(400).json({ message: 'Cart is empty' });
  }

  const orders = readOrders();

  // Create new order object with timestamp
  const newOrder = {
    id: orders.length + 1,
    items,
    orderType: orderType || 'delivery',
    total,
    createdAt: new Date().toISOString()
  };

  orders.push(newOrder);
  saveOrders(orders);

  // Send confirmation back to frontend
  res.status(201).json({ message: 'Order saved!', order: newOrder });
});

module.exports = router;
