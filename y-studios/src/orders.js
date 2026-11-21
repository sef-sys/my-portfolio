'use strict';
const config = require('./config');
const store = require('./db');
const { q, setting } = store;
const { token, isEmail, clean } = require('./util');
const mail = require('./email');
const templates = require('./emails');
const payments = require('./payments');

const MAX_QTY = 10;

// The bag lives in a cookie as [[variantId, qty], ...]. It is rebuilt from the database on
// every request, so prices and stock can never be tampered with in the browser.
function loadCart(rawCookie, products) {
  let pairs = [];
  try { pairs = JSON.parse(rawCookie || '[]'); } catch { /* ignore */ }
  const lines = [];
  for (const pair of Array.isArray(pairs) ? pairs.slice(0, 20) : []) {
    const hit = store.findVariant(products, Number(pair?.[0]));
    if (!hit || !hit.p.active) continue;
    const { v, p } = hit;
    const qty = Math.min(MAX_QTY, Math.floor(Number(pair?.[1])), v.stock);
    if (!(qty > 0)) continue;
    lines.push({ variantId: v.id, slug: p.slug, name: p.name, variant: v.label, price: p.price, qty, stock: v.stock, image: p.images[0] || null });
  }
  return { ...summarize(lines), products };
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
  return loadCart(JSON.stringify(pairs), cart.products);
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
  const method = payments.methods().find((m) => m.id === f.payment);
  if (!method || !method.enabled) errors.payment = 'choose a payment method.';
  return { fields: f, errors, ok: Object.keys(errors).length === 0 };
}

class StockError extends Error {}

// Takes the stock, writes the order and advances the order number in ONE atomic batch.
// If any piece is no longer available the stock CHECK fails and nothing is written,
// so two people can never buy the last piece.
async function createOrder(cart, f) {
  const totals = summarize(cart.lines, f.payment);
  const o = {
    token: token(), created_at: new Date().toISOString(), status: 'new',
    payment_method: f.payment, payment_status: 'pending', email: f.email, phone: f.phone, name: f.name,
    address: JSON.stringify({ line1: f.line1, district: f.district, city: f.city, postal: f.postal, country: f.country }),
    items: JSON.stringify(cart.lines.map((l) => ({ variantId: l.variantId, slug: l.slug, name: l.name, variant: l.variant, price: l.price, qty: l.qty }))),
    subtotal: totals.subtotal, shipping: totals.shipping, cod_fee: totals.codFee, total: totals.total, note: f.note,
  };
  const cols = Object.keys(o);
  try {
    await q.batch([
      ...cart.lines.map((l) => ['UPDATE variants SET stock = stock - ? WHERE id = ?', [l.qty, l.variantId]]),
      [`INSERT INTO orders (number, ${cols.join(',')}) VALUES ('YS-' || (SELECT value FROM settings WHERE key = 'next_order'), ${cols.map(() => '?').join(',')})`, Object.values(o)],
      ["UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'next_order'", []],
    ]);
  } catch (e) {
    if (/constraint/i.test(String(e && e.message))) throw new StockError('something in your bag just sold out, or there are fewer left than you asked for.');
    throw e;
  }
  const order = await getOrderByToken(o.token);
  if (f.subscribe) await joinWaitlist(f.email, 'checkout', false);
  // COD orders are confirmed immediately; card orders send their emails once the gateway says "paid".
  if (order.payment_method === 'cod') await sendOrderEmails(order);
  return order;
}

function sendOrderEmails(order) {
  const list = [{ to: order.email, kind: 'order-confirmation', ...templates.orderConfirmation(order) }];
  const owner = setting('owner_email') || config.ownerEmail;
  if (owner) list.push({ to: owner, kind: 'owner-new-order', ...templates.ownerNewOrder(order) });
  return mail.send(list);
}

function parseOrder(o) {
  if (!o) return null;
  o.address = JSON.parse(o.address); o.items = JSON.parse(o.items);
  return o;
}
const getOrder = async (id) => parseOrder(await q.get('SELECT * FROM orders WHERE id = ?', [id]));
const getOrderByToken = async (t) => parseOrder(await q.get('SELECT * FROM orders WHERE token = ?', [String(t)]));
const getOrderByNumber = async (n) => parseOrder(await q.get('SELECT * FROM orders WHERE number = ?', [String(n)]));
const listOrders = async () => (await q.all('SELECT * FROM orders ORDER BY id DESC LIMIT 500')).map(parseOrder);

const STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'];
async function setStatus(id, status, tracking) {
  const o = await getOrder(id);
  if (!o || !STATUSES.includes(status)) return null;
  const stock = [];
  if (status === 'cancelled' && o.status !== 'cancelled') for (const i of o.items) stock.push(['UPDATE variants SET stock = stock + ? WHERE id = ?', [i.qty, i.variantId]]);
  if (o.status === 'cancelled' && status !== 'cancelled') for (const i of o.items) stock.push(['UPDATE variants SET stock = stock - ? WHERE id = ?', [i.qty, i.variantId]]);
  const paid = status === 'delivered' && o.payment_method === 'cod' ? 'paid' : o.payment_status;
  try {
    await q.batch([...stock, ['UPDATE orders SET status = ?, tracking = ?, payment_status = ? WHERE id = ?', [status, clean(tracking ?? o.tracking, 120), paid, id]]]);
  } catch (e) {
    if (/constraint/i.test(String(e && e.message))) return { ...o, error: 'cannot reopen this order: the stock has been sold since it was cancelled.' };
    throw e;
  }
  const updated = await getOrder(id);
  if (status !== o.status && status === 'shipped') await mail.send([{ to: o.email, kind: 'shipped', ...templates.shipped(updated) }]);
  if (status !== o.status && status === 'cancelled') await mail.send([{ to: o.email, kind: 'cancelled', ...templates.cancelled(updated) }]);
  return updated;
}
async function markPaid(number, ref) {
  const o = await getOrderByNumber(number);
  if (!o || o.payment_status === 'paid') return o;
  await q.run("UPDATE orders SET payment_status = 'paid', payment_ref = ?, status = 'confirmed' WHERE id = ?", [ref || null, o.id]);
  const updated = await getOrder(o.id);
  await sendOrderEmails(updated);
  return updated;
}

// ---------- waitlist ----------
async function joinWaitlist(email, source = 'lock', welcome = true) {
  email = clean(email, 254).toLowerCase();
  if (!isEmail(email)) return { ok: false };
  const existing = await q.get('SELECT * FROM waitlist WHERE email = ?', [email]);
  if (existing) {
    if (existing.unsubscribed_at) await q.run('UPDATE waitlist SET unsubscribed_at = NULL WHERE id = ?', [existing.id]);
    return { ok: true, already: !existing.unsubscribed_at };
  }
  const w = { email, source: clean(source, 60), token: token(), created_at: new Date().toISOString() };
  await q.run('INSERT OR IGNORE INTO waitlist (email, source, token, created_at) VALUES (?,?,?,?)', [w.email, w.source, w.token, w.created_at]);
  if (welcome) await mail.send([{ to: email, kind: 'waitlist-welcome', ...templates.waitlistWelcome(w) }]);
  return { ok: true, already: false };
}
const listWaitlist = () => q.all('SELECT * FROM waitlist ORDER BY id DESC');
async function unsubscribe(t) {
  return (await q.run('UPDATE waitlist SET unsubscribed_at = ? WHERE token = ? AND unsubscribed_at IS NULL', [new Date().toISOString(), String(t)])).changes > 0;
}

// Emails the current shop password to the list, 100 per call to the mail service and at most
// BLAST_MAX per click (free hosting limits how much one request may do). People are only
// marked as "sent" once the mail service accepted their batch, so pressing again continues
// where it stopped and never emails anyone twice.
const BLAST_MAX = 500;
async function sendEarlyAccess(onlyNew) {
  const password = setting('store_password');
  const rows = await q.all(`SELECT * FROM waitlist WHERE unsubscribed_at IS NULL ${onlyNew ? 'AND notified_at IS NULL' : ''} ORDER BY id LIMIT ${BLAST_MAX + 1}`);
  const more = rows.length > BLAST_MAX;
  const todo = rows.slice(0, BLAST_MAX);
  let sent = 0, error = null;
  for (let i = 0; i < todo.length; i += 100) {
    const chunk = todo.slice(i, i + 100);
    const r = await mail.blast(chunk.map((w) => ({ to: w.email, ...templates.earlyAccess(w, password) })), 'early-access');
    if (!r.ok) { error = r.error; break; }
    await q.run(`UPDATE waitlist SET notified_at = ? WHERE id IN (${chunk.map(() => '?').join(',')})`, [new Date().toISOString(), ...chunk.map((w) => w.id)]);
    sent += chunk.length;
  }
  return { sent, total: todo.length, more, error };
}

module.exports = { loadCart, serializeCart, setQty, summarize, validateCheckout, createOrder, StockError, getOrder, getOrderByToken, listOrders,
  setStatus, markPaid, STATUSES, joinWaitlist, listWaitlist, unsubscribe, sendEarlyAccess, MAX_QTY };
