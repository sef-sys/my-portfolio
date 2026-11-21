'use strict';
const config = require('./config');
const store = require('./db');
const { db, tx, setting, setSetting } = store;
const { token, isEmail, clean } = require('./util');
const mail = require('./email');
const templates = require('./emails');

const MAX_QTY = 10;

// Cart lives in a cookie as [[variantId, qty], ...]. It is re-validated against the
// database on every read, so prices and stock can never be tampered with client-side.
function loadCart(rawCookie) {
  let pairs = [];
  try { pairs = JSON.parse(rawCookie || '[]'); } catch { /* ignore */ }
  const lines = [];
  for (const pair of Array.isArray(pairs) ? pairs.slice(0, 20) : []) {
    const v = store.variant(Number(pair?.[0]));
    const qty = Math.min(MAX_QTY, Math.floor(Number(pair?.[1])), v ? v.stock : 0);
    if (!v || !v.active || !(qty > 0)) continue;
    lines.push({ variantId: v.id, slug: v.slug, name: v.product_name, variant: v.label, price: v.price, qty, stock: v.stock,
      image: store.productImages(v.slug)[0] || null });
  }
  return summarize(lines);
}
function summarize(lines, paymentMethod = 'cod') {
  const subtotal = lines.reduce((n, l) => n + l.price * l.qty, 0);
  const freeOver = Number(setting('free_shipping_over'));
  const fee = Number(setting('shipping_fee'));
  const shipping = !lines.length || (freeOver > 0 && subtotal >= freeOver) ? 0 : fee;
  const codFee = paymentMethod === 'cod' && lines.length ? Number(setting('cod_fee')) : 0;
  return { lines, count: lines.reduce((n, l) => n + l.qty, 0), subtotal, shipping, codFee, total: subtotal + shipping + codFee,
    freeOver, toFree: freeOver > 0 ? Math.max(0, freeOver - subtotal) : 0 };
}
const serializeCart = (cart) => JSON.stringify(cart.lines.map((l) => [l.variantId, l.qty]));
function setQty(cart, variantId, qty, add = false) {
  const pairs = cart.lines.map((l) => [l.variantId, l.qty]);
  const hit = pairs.find((p) => p[0] === variantId);
  if (hit) hit[1] = add ? hit[1] + qty : qty; else pairs.push([variantId, qty]);
  return loadCart(JSON.stringify(pairs));
}

function validateCheckout(body) {
  const f = {
    email: clean(body.email, 254).toLowerCase(), phone: clean(body.phone, 30), name: clean(body.name, 100),
    country: clean(body.country, 60), city: clean(body.city, 80), district: clean(body.district, 80),
    line1: clean(body.line1, 160), postal: clean(body.postal, 12), note: clean(body.note, 500),
    payment: clean(body.payment, 10), subscribe: body.subscribe === 'on' || body.subscribe === true,
  };
  const errors = {};
  if (!isEmail(f.email)) errors.email = 'enter a valid email.';
  if (f.phone.replace(/\D/g, '').length < 8) errors.phone = 'enter a phone number the courier can call.';
  if (f.name.length < 2) errors.name = 'enter your full name.';
  const countries = setting('countries').split(',').map((s) => s.trim()).filter(Boolean);
  if (!countries.includes(f.country)) errors.country = 'we do not ship there yet.';
  if (!f.city) errors.city = 'enter your city.';
  if (f.line1.length < 4) errors.line1 = 'enter your street and building.';
  const method = require('./payments').methods().find((m) => m.id === f.payment);
  if (!method || !method.enabled) errors.payment = 'choose a payment method.';
  return { fields: f, errors, ok: Object.keys(errors).length === 0 };
}

class StockError extends Error {}

// Creates the order and takes stock in one transaction, so two people can never buy the last piece.
function createOrder(cart, f) {
  const totals = summarize(cart.lines, f.payment);
  const order = tx(() => {
    for (const l of cart.lines) {
      const r = db.prepare('UPDATE variants SET stock = stock - ? WHERE id = ? AND stock >= ?').run(l.qty, l.variantId, l.qty);
      if (r.changes !== 1) throw new StockError(`${l.name}${l.variant !== 'one size' ? ` (${l.variant})` : ''} just sold out or has fewer left than you asked for.`);
    }
    const n = Number(setting('next_order'));
    setSetting('next_order', n + 1);
    const o = {
      number: `YS-${n}`, token: token(), created_at: new Date().toISOString(), status: 'new',
      payment_method: f.payment, payment_status: 'pending', email: f.email, phone: f.phone, name: f.name,
      address: JSON.stringify({ line1: f.line1, district: f.district, city: f.city, postal: f.postal, country: f.country }),
      items: JSON.stringify(cart.lines.map((l) => ({ variantId: l.variantId, slug: l.slug, name: l.name, variant: l.variant, price: l.price, qty: l.qty }))),
      subtotal: totals.subtotal, shipping: totals.shipping, cod_fee: totals.codFee, total: totals.total, note: f.note,
    };
    const cols = Object.keys(o);
    const { lastInsertRowid } = db.prepare(`INSERT INTO orders (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(o));
    return getOrder(Number(lastInsertRowid));
  });
  if (f.subscribe) joinWaitlist(f.email, 'checkout', false);
  // COD orders are confirmed immediately; card orders send their emails once the gateway says "paid".
  if (order.payment_method === 'cod') sendOrderEmails(order);
  return order;
}

function sendOrderEmails(order) {
  const c = templates.orderConfirmation(order);
  mail.send({ to: order.email, kind: 'order-confirmation', ...c });
  const owner = setting('owner_email') || config.ownerEmail;
  if (owner) mail.send({ to: owner, kind: 'owner-new-order', ...templates.ownerNewOrder(order) });
}

function parseOrder(o) {
  if (!o) return null;
  o.address = JSON.parse(o.address); o.items = JSON.parse(o.items);
  return o;
}
const getOrder = (id) => parseOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id));
const getOrderByToken = (t) => parseOrder(db.prepare('SELECT * FROM orders WHERE token = ?').get(t));
const getOrderByNumber = (n) => parseOrder(db.prepare('SELECT * FROM orders WHERE number = ?').get(n));
const listOrders = () => db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 500').all().map(parseOrder);

const STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'];
function setStatus(id, status, tracking) {
  const o = getOrder(id);
  if (!o || !STATUSES.includes(status)) return null;
  tx(() => {
    if (status === 'cancelled' && o.status !== 'cancelled') for (const i of o.items) db.prepare('UPDATE variants SET stock = stock + ? WHERE id = ?').run(i.qty, i.variantId);
    if (o.status === 'cancelled' && status !== 'cancelled') for (const i of o.items) db.prepare('UPDATE variants SET stock = stock - ? WHERE id = ?').run(i.qty, i.variantId);
    db.prepare('UPDATE orders SET status = ?, tracking = ? WHERE id = ?').run(status, clean(tracking ?? o.tracking, 120), id);
    if (status === 'delivered' && o.payment_method === 'cod') db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(id);
  });
  const updated = getOrder(id);
  if (status !== o.status && status === 'shipped') mail.send({ to: o.email, kind: 'shipped', ...templates.shipped(updated) });
  if (status !== o.status && status === 'cancelled') mail.send({ to: o.email, kind: 'cancelled', ...templates.cancelled(updated) });
  return updated;
}
function markPaid(number, ref) {
  const o = getOrderByNumber(number);
  if (!o || o.payment_status === 'paid') return o;
  db.prepare("UPDATE orders SET payment_status = 'paid', payment_ref = ?, status = 'confirmed' WHERE id = ?").run(ref || null, o.id);
  const updated = getOrder(o.id);
  sendOrderEmails(updated);
  return updated;
}

// ---------- waitlist ----------
function joinWaitlist(email, source = 'lock', welcome = true) {
  email = clean(email, 254).toLowerCase();
  if (!isEmail(email)) return { ok: false };
  const existing = db.prepare('SELECT * FROM waitlist WHERE email = ?').get(email);
  if (existing) {
    if (existing.unsubscribed_at) db.prepare('UPDATE waitlist SET unsubscribed_at = NULL WHERE id = ?').run(existing.id);
    return { ok: true, already: !existing.unsubscribed_at };
  }
  const w = { email, source: clean(source, 40), token: token(), created_at: new Date().toISOString() };
  db.prepare('INSERT INTO waitlist (email, source, token, created_at) VALUES (?,?,?,?)').run(w.email, w.source, w.token, w.created_at);
  if (welcome) mail.send({ to: email, kind: 'waitlist-welcome', ...templates.waitlistWelcome(w) });
  return { ok: true, already: false };
}
const listWaitlist = () => db.prepare('SELECT * FROM waitlist ORDER BY id DESC').all();
function unsubscribe(t) {
  return db.prepare('UPDATE waitlist SET unsubscribed_at = ? WHERE token = ? AND unsubscribed_at IS NULL').run(new Date().toISOString(), String(t)).changes > 0;
}
// Emails the current store password to everyone on the list (or only those not yet notified).
function sendEarlyAccess(onlyNew) {
  const password = setting('store_password');
  const rows = db.prepare(`SELECT * FROM waitlist WHERE unsubscribed_at IS NULL ${onlyNew ? 'AND notified_at IS NULL' : ''}`).all();
  for (const w of rows) {
    mail.send({ to: w.email, kind: 'early-access', ...templates.earlyAccess(w, password) });
    db.prepare('UPDATE waitlist SET notified_at = ? WHERE id = ?').run(new Date().toISOString(), w.id);
  }
  return rows.length;
}

module.exports = { loadCart, serializeCart, setQty, summarize, validateCheckout, createOrder, StockError, getOrder, getOrderByToken, listOrders,
  setStatus, markPaid, STATUSES, joinWaitlist, listWaitlist, unsubscribe, sendEarlyAccess, MAX_QTY };
