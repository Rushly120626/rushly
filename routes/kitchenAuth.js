// Rushly Kitchen sign-in
// The kitchen password lives in .env as KITCHEN_PASSWORD (never in the code or in git).
// Signing in returns a pass that lasts 12 hours. The pass is signed with the password,
// so changing the password signs every kitchen out.

const express = require('express');
const crypto = require('crypto');

const router = express.Router();
const PASS_HOURS = 12;

const password = () => process.env.KITCHEN_PASSWORD || '';
const sign = text => crypto.createHmac('sha256', password()).update(text).digest('hex');

// Compare two strings without leaking how much of them matched
function sameText(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Slow down password guessing: 10 wrong tries per address locks it out for 15 minutes
const failures = new Map();   // ip -> { count, until }
const LOCK_AFTER = 10;
const LOCK_MINUTES = 15;

router.post('/login', (req, res) => {
  if (!password()) {
    return res.status(503).json({ message: 'Kitchen password is not set up. Add KITCHEN_PASSWORD to the .env file and restart the server.' });
  }
  const ip = req.ip;
  const f = failures.get(ip);
  if (f && f.count >= LOCK_AFTER && Date.now() < f.until) {
    return res.status(429).json({ message: 'Too many wrong tries. Wait 15 minutes and try again.' });
  }
  if (!sameText(req.body?.password || '', password())) {
    const next = { count: (f && Date.now() < f.until ? f.count : 0) + 1, until: Date.now() + LOCK_MINUTES * 60000 };
    failures.set(ip, next);
    return res.status(401).json({ message: 'Wrong password.' });
  }
  failures.delete(ip);
  const expires = String(Date.now() + PASS_HOURS * 3600000);
  res.json({ token: expires + '.' + sign(expires), expiresAt: Number(expires) });
});

// Use on any route only the kitchen may reach. Expects: Authorization: Bearer <pass>
function requireKitchen(req, res, next) {
  const [expires, signature] = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').split('.');
  const valid = password() && expires && signature && Number(expires) > Date.now() && sameText(signature, sign(expires));
  if (!valid) return res.status(401).json({ message: 'Kitchen sign-in required.' });
  next();
}

module.exports = { router, requireKitchen, sameText };
