'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const db = new DatabaseSync(path.join(config.dataDir, 'store.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL,
    blurb TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '',
    care TEXT NOT NULL DEFAULT '', size_guide TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS variants (
    id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    label TEXT NOT NULL, stock INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS waitlist (
    id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, source TEXT NOT NULL DEFAULT 'lock',
    token TEXT NOT NULL, created_at TEXT NOT NULL, notified_at TEXT, unsubscribed_at TEXT);
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL, token TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'pending',
    payment_ref TEXT, email TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL,
    items TEXT NOT NULL, subtotal INTEGER NOT NULL, shipping INTEGER NOT NULL, cod_fee INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', tracking TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS emails (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL,
    html TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', error TEXT);
`);

// ---------- settings ----------
const DEFAULTS = {
  locked: '1',                      // launch locked: nothing is on sale until you open the shop
  store_password: 'delusional',
  lock_headline: 'the shop is closed.',
  lock_note: 'join the list. you get the password before anyone else.',
  opens_at: '',                     // optional 'YYYY-MM-DDTHH:MM' in Riyadh time, shown on the lock screen
  announcement: 'free shipping in saudi on orders over SAR 400',
  shipping_fee: '2500',
  free_shipping_over: '40000',
  cod_fee: '0',
  countries: 'Saudi Arabia',
  owner_email: config.ownerEmail,
  next_order: '1001',
};
const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setStmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
for (const [k, v] of Object.entries(DEFAULTS)) db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, v);
const setting = (k) => getStmt.get(k)?.value ?? DEFAULTS[k] ?? '';
const setSetting = (k, v) => setStmt.run(k, String(v));
const settings = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));

// ---------- seed catalogue (placeholder copy, prices and stock: edit in /admin/products) ----------
if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n === 0) {
  const seed = [
    {
      slug: 'cotton-slub-shirt', name: 'cotton slub shirt', price: 24900,
      blurb: 'a shirt with texture you can feel.',
      description: 'woven from slub cotton, so the surface is uneven on purpose. no two are exactly alike. cut relaxed, made to be worn open or buttoned.',
      details: '100% cotton slub\nrelaxed fit\nmade in small batches\npacked by hand in jeddah',
      care: 'cold wash, inside out\nhang dry\nwarm iron if you must',
      size_guide: 'size|chest (cm)|length (cm)\nS|—|—\nM|—|—\nL|—|—\nXL|—|—',
      variants: ['S', 'M', 'L', 'XL'],
    },
    {
      slug: 'wallet', name: 'wallet', price: 14900,
      blurb: 'cards, cash, nothing else.',
      description: 'a slim wallet for the things you actually carry. it softens and marks with use. that is the point.',
      details: 'slim card wallet\nholds cards and folded notes\nmade in small batches\npacked by hand in jeddah',
      care: 'wipe with a dry cloth\nkeep away from water',
      size_guide: '', variants: ['one size'],
    },
    {
      slug: 'stainless-steel-tray', name: 'stainless steel tray', price: 11900,
      blurb: 'a place for keys, rings and bad ideas.',
      description: 'a solid stainless steel tray for the desk, the bedside or the door. heavy enough to stay where you put it.',
      details: 'stainless steel\nwill not rust\nmade in small batches\npacked by hand in jeddah',
      care: 'wipe clean\nfingerprints are part of it',
      size_guide: '', variants: ['one size'],
    },
  ];
  const insP = db.prepare('INSERT INTO products (slug, name, price, blurb, description, details, care, size_guide, position) VALUES (?,?,?,?,?,?,?,?,?)');
  const insV = db.prepare('INSERT INTO variants (product_id, label, stock, position) VALUES (?,?,?,?)');
  seed.forEach((p, i) => {
    const { lastInsertRowid } = insP.run(p.slug, p.name, p.price, p.blurb, p.description, p.details, p.care, p.size_guide, i);
    p.variants.forEach((label, j) => insV.run(lastInsertRowid, label, 20, j));
  });
}

// ---------- catalogue ----------
const IMG_EXT = /\.(jpe?g|png|webp|avif)$/i;
function productImages(slug) {
  const dir = path.join(config.mediaDir, slug);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => IMG_EXT.test(f)).sort().map((f) => `/media/${slug}/${f}`);
}
function hydrate(p) {
  if (!p) return null;
  p.variants = db.prepare('SELECT * FROM variants WHERE product_id = ? ORDER BY position, id').all(p.id);
  p.images = productImages(p.slug);
  p.stock = p.variants.reduce((n, v) => n + Math.max(0, v.stock), 0);
  p.soldOut = p.stock <= 0;
  return p;
}
const products = (all = false) => db.prepare(`SELECT * FROM products ${all ? '' : 'WHERE active = 1'} ORDER BY position, id`).all().map(hydrate);
const productBySlug = (slug) => hydrate(db.prepare('SELECT * FROM products WHERE slug = ?').get(slug));
const productById = (id) => hydrate(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
function variant(id) {
  return db.prepare(`SELECT v.*, p.name AS product_name, p.slug, p.price, p.active
                     FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`).get(id) || null;
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { db, tx, setting, setSetting, settings, products, productBySlug, productById, productImages, variant };
