// Rushly customer accounts: Sign in with Google
// Accounts are optional; guests can still order. An account keeps the customer's details and order history.
// Settings in .env:
//   GOOGLE_CLIENT_ID  from Google Cloud (APIs & Services > Credentials), ends in .apps.googleusercontent.com
//   SESSION_SECRET    long random text used to sign the sign-in cookie. Changing it signs everyone out.
// Accounts are saved in data/users.json, which is kept out of git.

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { OAuth2Client } = require('google-auth-library');
const { readOrders, saveOrders } = require('./orderStore');

const router = express.Router();
const usersFile = path.join(__dirname, '../data/users.json');
const googleId = () => process.env.GOOGLE_CLIENT_ID || '';
const google = new OAuth2Client();

// Without SESSION_SECRET, make one up for now: sign-ins then last only until the server restarts
const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_DAYS = 30;
const COOKIE = 'rushly_session';

// ---- Saved accounts ----
function readUsers() {
  try { return JSON.parse(fs.readFileSync(usersFile, 'utf8')); } catch (err) { return []; }
}
function saveUsers(users) {
  fs.writeFileSync(usersFile, JSON.stringify(users, null, 2));
}
// What the browser gets to see about an account
const publicUser = u => ({ id: u.id, name: u.name, email: u.email, picture: u.picture || '', phone: u.phone || '', address: u.address || '' });

// ---- Sign-in cookie: "<user id>.<expiry>.<signature>" ----
const sign = text => crypto.createHmac('sha256', secret).update(text).digest('base64url');
function sameText(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function readCookie(req, name) {
  for (const part of String(req.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return '';
}
const secure = req => req.secure || /^https:/.test(process.env.PUBLIC_URL || '');
function setSession(req, res, userId) {
  const expires = Date.now() + SESSION_DAYS * 86400000;
  const value = `${userId}.${expires}.${sign(userId + '.' + expires)}`;
  res.append('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure(req) ? '; Secure' : ''}`);
}
function clearSession(req, res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req) ? '; Secure' : ''}`);
}

// The signed-in account for this request, or null. Other routes use this too (orders are linked to accounts).
function currentUser(req) {
  const [id, expires, signature] = readCookie(req, COOKIE).split('.');
  if (!id || !expires || !signature || Number(expires) < Date.now() || !sameText(signature, sign(id + '.' + expires))) return null;
  return readUsers().find(u => u.id === id) || null;
}
function requireUser(req, res, next) {
  req.user = currentUser(req);
  if (!req.user) return res.status(401).json({ message: 'Please sign in.' });
  next();
}

// ---- Routes ----

// Tells the app whether Google sign-in is set up (the client ID is public, not a secret)
router.get('/auth/config', (req, res) => {
  res.json({ google: googleId() || null });
});

// Who is signed in right now (null for guests)
router.get('/auth/me', (req, res) => {
  const user = currentUser(req);
  res.json({ user: user ? publicUser(user) : null });
});

// The Google button hands the browser a signed "ID token"; Google's library checks it really came from Google,
// for this site, and hasn't expired. The first sign-in creates the account.
router.post('/auth/google', async (req, res) => {
  if (!googleId()) return res.status(503).json({ message: 'Google sign-in is not set up yet.' });
  let info;
  try {
    const ticket = await google.verifyIdToken({ idToken: String(req.body?.credential || ''), audience: googleId() });
    info = ticket.getPayload();
  } catch (err) {
    return res.status(401).json({ message: 'Google sign-in did not work. Please try again.' });
  }
  if (!info?.sub || !info.email || info.email_verified === false) {
    return res.status(401).json({ message: 'Your Google account needs a verified email address.' });
  }
  const users = readUsers();
  let user = users.find(u => u.googleId === info.sub);
  if (!user) {
    user = { id: crypto.randomBytes(9).toString('base64url'), googleId: info.sub, phone: '', address: '', createdAt: new Date().toISOString() };
    users.push(user);
  }
  user.email = info.email;
  user.name = user.nameEdited ? user.name : (info.name || info.email.split('@')[0]);
  user.picture = info.picture || '';
  user.lastSignIn = new Date().toISOString();
  saveUsers(users);
  setSession(req, res, user.id);
  res.json({ user: publicUser(user) });
});

router.post('/auth/logout', (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

// Update saved details (used to fill in checkout)
router.patch('/account', requireUser, (req, res) => {
  const clean = (v, max) => String(v ?? '').trim().slice(0, max);
  const users = readUsers();
  const user = users.find(u => u.id === req.user.id);
  const { name, phone, address } = req.body || {};
  if (name !== undefined) {
    if (!clean(name, 60)) return res.status(400).json({ message: 'Please enter your name.' });
    user.name = clean(name, 60); user.nameEdited = true;
  }
  if (phone !== undefined) {
    const p = clean(phone, 25);
    const d = p.replace(/\D/g, '').length;
    if (p && (d < 7 || d > 15)) return res.status(400).json({ message: 'Please enter a valid phone number.' });
    user.phone = p;
  }
  if (address !== undefined) user.address = clean(address, 200);
  saveUsers(users);
  res.json({ user: publicUser(user) });
});

// This account's orders, newest first, with their tracking codes so they can be followed on any device
router.get('/account/orders', requireUser, (req, res) => {
  const orders = readOrders().filter(o => o.userId === req.user.id).reverse()
    .map(o => ({ id: o.id, token: o.token, status: o.status }));
  res.json({ orders });
});

// Add orders placed on this device before signing in. Each needs its tracking code, so only your own can be added.
router.post('/account/claim', requireUser, (req, res) => {
  const list = Array.isArray(req.body?.orders) ? req.body.orders.slice(0, 100) : [];
  const orders = readOrders();
  let claimed = 0;
  for (const { id, token } of list) {
    const o = orders.find(x => x.id === Number(id));
    if (o && !o.userId && o.token && token && sameText(token, o.token)) { o.userId = req.user.id; claimed++; }
  }
  if (claimed) saveOrders(orders);
  res.json({ claimed });
});

// Delete the account. Its orders stay with the restaurants (they may still be in progress) but are no longer linked to it.
router.delete('/account', requireUser, (req, res) => {
  saveUsers(readUsers().filter(u => u.id !== req.user.id));
  const orders = readOrders();
  let changed = false;
  for (const o of orders) if (o.userId === req.user.id) { delete o.userId; changed = true; }
  if (changed) saveOrders(orders);
  clearSession(req, res);
  res.json({ ok: true });
});

module.exports = { router, currentUser };
