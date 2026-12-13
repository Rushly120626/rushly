// Rushly address suggestions with Google Places (New)
// The browser asks this server, and this server asks Google, so the API key never reaches the browser.
// Settings in .env:
//   GOOGLE_MAPS_API_KEY  a Google Cloud API key with "Places API (New)" enabled (billing must be on)
// Lookups are limited per visitor and per day so nobody can run up the Google bill.

const express = require('express');

const router = express.Router();
const key = () => process.env.GOOGLE_MAPS_API_KEY || '';

// Suggest places near Bloomsburg, PA first
const NEAR = { latitude: 41.0037, longitude: -76.4549 };
const RADIUS_M = 40000;

// ---- Limits ----
const PER_IP_PER_MIN = 60;          // a fast typist uses maybe 10-15 per address
const PER_DAY = Number(process.env.PLACES_DAILY_LIMIT || 3000);
const recentByIp = new Map();       // ip -> [times]
let day = '', usedToday = 0;
function allowed(ip) {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; usedToday = 0; recentByIp.clear(); }
  if (usedToday >= PER_DAY) return false;
  const recent = (recentByIp.get(ip) || []).filter(t => now - t < 60000);
  if (recent.length >= PER_IP_PER_MIN) return false;
  recent.push(now); recentByIp.set(ip, recent); usedToday++;
  return true;
}

// A session token groups one person's typing and final pick into one billed session
const validSession = s => /^[A-Za-z0-9-]{10,64}$/.test(String(s || ''));

async function google(url, options) {
  const res = await fetch(url, { ...options, headers: { 'X-Goog-Api-Key': key(), ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Shown in the server's terminal: usually "API not enabled" or "billing not enabled" while setting up
    console.error('Google Places error:', res.status, data.error?.message || '');
    throw new Error('lookup failed');
  }
  return data;
}

router.get('/config', (req, res) => res.json({ enabled: Boolean(key()) }));

// GET /api/places/autocomplete?q=123 main&session=<token>
router.get('/autocomplete', async (req, res) => {
  if (!key()) return res.status(503).json({ message: 'Address suggestions are not set up.' });
  const q = String(req.query.q || '').trim().slice(0, 120);
  if (q.length < 3 || !validSession(req.query.session)) return res.json({ suggestions: [] });
  if (!allowed(req.ip)) return res.status(429).json({ message: 'Too many address lookups. Keep typing your address.' });
  try {
    const data = await google('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat' },
      body: JSON.stringify({
        input: q,
        sessionToken: req.query.session,
        includedRegionCodes: ['us'],
        locationBias: { circle: { center: NEAR, radius: RADIUS_M } }
      })
    });
    const suggestions = (data.suggestions || []).map(s => s.placePrediction).filter(Boolean).slice(0, 5).map(p => ({
      id: p.placeId,
      main: p.structuredFormat?.mainText?.text || p.text?.text || '',
      secondary: (p.structuredFormat?.secondaryText?.text || '').replace(/, USA$/, '')
    }));
    res.json({ suggestions });
  } catch (err) {
    res.status(502).json({ message: 'Address suggestions are not available right now. You can type your address.' });
  }
});

// GET /api/places/details?id=<placeId>&session=<token>: the full address for the suggestion picked
router.get('/details', async (req, res) => {
  if (!key()) return res.status(503).json({ message: 'Address suggestions are not set up.' });
  const id = String(req.query.id || '');
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(id) || !validSession(req.query.session)) return res.status(400).json({ message: 'Bad request' });
  if (!allowed(req.ip)) return res.status(429).json({ message: 'Too many address lookups.' });
  try {
    const data = await google(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?sessionToken=${encodeURIComponent(req.query.session)}`, {
      method: 'GET',
      headers: { 'X-Goog-FieldMask': 'formattedAddress' }
    });
    res.json({ address: String(data.formattedAddress || '').replace(/, USA$/, '') });
  } catch (err) {
    res.status(502).json({ message: 'Could not get that address. You can type it instead.' });
  }
});

module.exports = { router };
