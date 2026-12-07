// Rushly order storage: orders live in data/orders.json
const fs = require('fs');
const path = require('path');

const ordersFile = path.join(__dirname, '../data/orders.json');

// Read orders from file, or empty if missing
function readOrders() {
  try {
    return JSON.parse(fs.readFileSync(ordersFile, 'utf8'));
  } catch (err) {
    return [];
  }
}

// Save orders to file
function saveOrders(orders) {
  fs.writeFileSync(ordersFile, JSON.stringify(orders, null, 2));
}

module.exports = { readOrders, saveOrders };
