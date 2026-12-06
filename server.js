// Rushly Backend Server
// Main file that runs the Rushly app

const express = require('express');
const cors = require('cors');
require('dotenv').config();

// Import restaurant and order routes
const restaurantRoutes = require('./routes/restaurants');
const orderRoutes = require('./routes/orders');

// Create the Express app
const app = express();

// Middleware: allow requests and read JSON
app.use(cors());
app.use(express.json());

// Serve frontend files from public folder
app.use(express.static('public'));

// API routes
app.use('/api/restaurants', restaurantRoutes);
app.use('/api/orders', orderRoutes);

// Test route
app.get('/api/test', (req, res) => {
  res.json({ message: 'Welcome to Rushly! 🚀' });
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Rushly server is running on port ${PORT}`);
});
