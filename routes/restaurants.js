// Rushly Restaurant Routes
// Handles all restaurant related requests

const express = require('express');
const router = express.Router();
const restaurants = require('../data/restaurants.json');

// Get all restaurants
router.get('/', (req, res) => {
  res.json(restaurants);
});

// Get a single restaurant by ID
router.get('/:id', (req, res) => {
  const restaurant = restaurants.find(r => r.id === parseInt(req.params.id));
  if (!restaurant) {
    return res.status(404).json({ message: 'Restaurant not found' });
  }
  res.json(restaurant);
});

module.exports = router;