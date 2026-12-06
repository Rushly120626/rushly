// Rushly Backend Server
// Main file that runs the Rushly app

const express = require('express');
const cors = require('cors');
require('dotenv').config();

// Import restaurant routes from routes folder
const restaurantRoutes = require('./routes/restaurants');

// Create the Express app
const app = express();

// Middleware: allow requests and read JSON
app.use(cors());
app.use(express.json());

// Serve frontend files from public folder
// This makes http://localhost:3000/ show index.html
app.use(express.static('public'));

// API route for restaurant data
app.use('/api/restaurants', restaurantRoutes);

// Simple test route to check backend is alive
app.get('/api/test', (req, res) => {
  res.json({ message: 'Welcome to Rushly! 🚀' });
});

// Start server on port 3000
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Rushly server is running on port ${PORT}`);
});
