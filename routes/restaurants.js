// Rushly Restaurant Routes
// Handles all restaurant related requests

const express = require('express');
const router = express.Router();
const restaurants = require('./restaurantList');   // data/restaurants.json + data/local-restaurants.json
const { openStatus, checkHours } = require('./hours');
const { checkOptions } = require('./menuOptions');

// Typos in opening hours show up in the terminal when the server starts
for (const problem of checkHours(restaurants)) console.warn('Opening hours problem:', problem);
for (const problem of checkOptions(restaurants)) console.warn('Menu choices problem:', problem);

// Each restaurant with whether it's open right now (worked out fresh on every request)
const withStatus = r => {
  let status;
  try { status = openStatus(r); } catch { status = { open: true, closingSoon: false, label: '', week: [] }; }
  return { ...r, status };
};

// Get all restaurants
router.get('/', (req, res) => {
  res.json(restaurants.map(withStatus));
});

// Get a single restaurant by ID
router.get('/:id', (req, res) => {
  const restaurant = restaurants.find(r => r.id === parseInt(req.params.id));
  if (!restaurant) {
    return res.status(404).json({ message: 'Restaurant not found' });
  }
  res.json(withStatus(restaurant));
});

module.exports = router;
