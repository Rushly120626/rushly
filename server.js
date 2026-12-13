// Rushly Backend Server
// Main file that runs the Rushly app

const express = require('express');
const cors = require('cors');
require('dotenv').config();

// Import restaurant and order routes
const restaurantRoutes = require('./routes/restaurants');
const orderRoutes = require('./routes/orders');
const kitchenAuth = require('./routes/kitchenAuth');
const payments = require('./routes/payments');
const accounts = require('./routes/accounts');
const places = require('./routes/places');

// Create the Express app
const app = express();

// Middleware: allow requests and read JSON
app.use(cors());
// Payments come before express.json(): Stripe's webhook needs the raw request body to check its signature
app.use('/api/payments', payments.router);
app.use(express.json());

// Serve frontend files from public folder
app.use(express.static('public'));

// API routes
app.use('/api/restaurants', restaurantRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/kitchen', kitchenAuth.router);
app.use('/api', accounts.router);   // /api/auth/... and /api/account/...
app.use('/api/places', places.router);

// Test route
app.get('/api/test', (req, res) => {
  res.json({ message: 'Welcome to Rushly! 🚀' });
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Rushly server is running on port ${PORT}`);
  if (!payments.enabled()) console.warn('STRIPE_SECRET_KEY is not set in .env: card payments are off, so customers can only pay at the restaurant.');
  if (!process.env.GOOGLE_CLIENT_ID) console.warn('GOOGLE_CLIENT_ID is not set in .env: Sign in with Google is off (guests can still order).');
  if (!process.env.GOOGLE_MAPS_API_KEY) console.warn('GOOGLE_MAPS_API_KEY is not set in .env: no address suggestions (customers type their address).');
  if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET is not set in .env: customers will be signed out whenever the server restarts.');
  if (!process.env.KITCHEN_PASSWORD) console.warn('KITCHEN_PASSWORD is not set in .env: the kitchen board cannot sign in.');
});
