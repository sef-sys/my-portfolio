'use strict';
// Storage. Talks to a small async adapter ({ all, get, run, batch }) so the same code
// runs on SQLite (Node, server.js) and Cloudflare D1 (worker.js). Photos go through a
// second adapter ({ put, get, delete }): the filesystem on Node, Workers KV on Cloudflare.
const config = require('./config');

let db = null;
let media = null;
let ready = false;
let S = {}; // settings, reloaded at the start of every request

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL,
    blurb TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '',
    care TEXT NOT NULL DEFAULT '', size_guide TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0)`,
  // CHECK (stock >= 0) is what makes overselling impossible: an order that would take
  // stock below zero fails, and the whole order batch is rolled back with it.
  `CREATE TABLE IF NOT EXISTS variants (
    id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, label TEXT NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0), position INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY, slug TEXT NOT NULL, key TEXT UNIQUE NOT NULL, type TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS waitlist (
    id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, source TEXT NOT NULL DEFAULT 'lock',
    token TEXT NOT NULL, created_at TEXT NOT NULL, notified_at TEXT, unsubscribed_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL, token TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'pending',
    payment_ref TEXT, email TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL,
    items TEXT NOT NULL, subtotal INTEGER NOT NULL, shipping INTEGER NOT NULL, cod_fee INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', tracking TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS emails (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL,
    html TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', error TEXT)`,
  'CREATE TABLE IF NOT EXISTS hits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)',
];

const DEFAULTS = {
  mode: 'shop',                     // 'shop' = selling, 'gallery' = display only (no prices to pay, no bag, no checkout)
  gallery_prices: '0',              // show prices while in gallery mode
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
  owner_email: '',
  next_order: '1001',
};

// Placeholder copy, prices and stock: edit in /admin/products.
const SEED = [
  { slug: 'cotton-slub-shirt', name: 'cotton slub shirt', price: 24900,
    blurb: 'a shirt with texture you can feel.',
    description: 'woven from slub cotton, so the surface is uneven on purpose. no two are exactly alike. cut relaxed, made to be worn open or buttoned.',
    details: '100% cotton slub\nrelaxed fit\nmade in small batches\npacked by hand in jeddah',
    care: 'cold wash, inside out\nhang dry\nwarm iron if you must',
    size_guide: 'size|chest (cm)|length (cm)\nS|—|—\nM|—|—\nL|—|—\nXL|—|—',
    variants: ['S', 'M', 'L', 'XL'] },
  { slug: 'wallet', name: 'wallet', price: 14900,
    blurb: 'cards, cash, nothing else.',
    description: 'a slim wallet for the things you actually carry. it softens and marks with use. that is the point.',
    details: 'slim card wallet\nholds cards and folded notes\nmade in small batches\npacked by hand in jeddah',
    care: 'wipe with a dry cloth\nkeep away from water', size_guide: '', variants: ['one size'] },
  { slug: 'stainless-steel-tray', name: 'stainless steel tray', price: 11900,
    blurb: 'a place for keys, rings and bad ideas.',
    description: 'a solid stainless steel tray for the desk, the bedside or the door. heavy enough to stay where you put it.',
    details: 'stainless steel\nwill not rust\nmade in small batches\npacked by hand in jeddah',
    care: 'wipe clean\nfingerprints are part of it', size_guide: '', variants: ['one size'] },
];

// Changes to tables that already exist on a live database. Each runs once.
const SCHEMA_VERSION = 2;
const MIGRATIONS = { 2: 'ALTER TABLE products ADD COLUMN archived INTEGER NOT NULL DEFAULT 0' };
async function migrate(from) {
  for (let v = from + 1; v <= SCHEMA_VERSION; v += 1) {
    try { await db.run(MIGRATIONS[v]); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  }
  await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ['schema', String(SCHEMA_VERSION)]);
}

function init(dbAdapter, mediaAdapter) { db = dbAdapter; media = mediaAdapter; ready = false; }

async function setup() {
  await db.batch(SCHEMA.map((sql) => [sql, []]));
  const { n } = await db.get('SELECT COUNT(*) AS n FROM products');
  if (n > 0) return;
  const stmts = [['INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', ['next_order', DEFAULTS.next_order]],
    ['INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', ['schema', String(SCHEMA_VERSION)]]];
  SEED.forEach((p, i) => {
    stmts.push(['INSERT INTO products (id, slug, name, price, blurb, description, details, care, size_guide, position) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [i + 1, p.slug, p.name, p.price, p.blurb, p.description, p.details, p.care, p.size_guide, i]]);
    p.variants.forEach((label, j) => stmts.push(['INSERT INTO variants (product_id, label, stock, position) VALUES (?,?,?,?)', [i + 1, label, 20, j]]));
  });
  await db.batch(stmts);
}

// Call once at the start of each request: creates the tables on first run, then loads settings.
async function begin() {
  let rows;
  try { rows = await db.all('SELECT key, value FROM settings'); if (!ready && !rows.some((r) => r.key === 'next_order')) throw new Error('no such table: seed'); } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await setup();
    rows = await db.all('SELECT key, value FROM settings');
  }
  const have = Number((rows.find((r) => r.key === 'schema') || {}).value || 1);
  if (have < SCHEMA_VERSION) await migrate(have);
  ready = true;
  S = { ...DEFAULTS, owner_email: config.ownerEmail, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}
const setting = (k) => S[k] ?? '';
const settings = () => ({ ...S });
async function setSetting(k, v) {
  S[k] = String(v);
  await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(v)]);
}

// ---------- catalogue: three queries, however many products there are ----------
async function catalog() {
  const [products, variants, photos] = await Promise.all([
    db.all('SELECT * FROM products ORDER BY position, id'),
    db.all('SELECT * FROM variants ORDER BY position, id'),
    db.all('SELECT slug, key FROM media ORDER BY key'),
  ]);
  for (const p of products) {
    p.variants = variants.filter((v) => v.product_id === p.id);
    p.images = photos.filter((m) => m.slug === p.slug).map((m) => `/media/${m.key}`);
    p.stock = p.variants.reduce((n, v) => n + Math.max(0, v.stock), 0);
    p.soldOut = p.stock <= 0;
  }
  return products;
}
function findVariant(products, id) {
  for (const p of products) { const v = p.variants.find((x) => x.id === id); if (v) return { v, p }; }
  return null;
}

async function addProduct(name, sizes, archived) {
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'piece'}`;
  const taken = (await db.all('SELECT slug FROM products')).map((r) => r.slug);
  let unique = slug; for (let i = 2; taken.includes(unique); i += 1) unique = `${slug}-${i}`;
  const { n } = await db.get('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM products');
  // new pieces start hidden so nothing half-finished shows up in the shop
  const r = await db.run('INSERT INTO products (slug, name, price, position, active, archived) VALUES (?,?,?,?,0,?)', [unique, name, 0, n, archived ? 1 : 0]);
  await db.batch((sizes.length ? sizes : ['one size']).map((label, j) => ['INSERT INTO variants (product_id, label, stock, position) VALUES (?,?,0,?)', [r.lastId, label, j]]));
  return r.lastId;
}

// ---------- photos ----------
async function addPhoto(slug, bytes, type, ext, rand) {
  const key = `${slug}/${Date.now()}-${rand}${ext}`;
  await media.put(key, bytes, type);
  await db.run('INSERT INTO media (slug, key, type, created_at) VALUES (?,?,?,?)', [slug, key, type, new Date().toISOString()]);
}
async function deletePhoto(slug, file) {
  const key = `${slug}/${file}`;
  const r = await db.run('DELETE FROM media WHERE key = ?', [key]);
  if (r.changes) await media.delete(key);
}
async function getPhoto(key) {
  const row = await db.get('SELECT type FROM media WHERE key = ?', [key]);
  if (!row) return null;
  const body = await media.get(key);
  return body ? { body, type: row.type } : null;
}

// ---------- rate limiting (in the database, so it holds across servers and restarts) ----------
async function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const r = await db.get(
    `INSERT INTO hits (key, n, reset) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset < ? THEN 1 ELSE n + 1 END, reset = CASE WHEN reset < ? THEN ? ELSE reset END
     RETURNING n`, [key, now + windowMs, now, now, now + windowMs]);
  return !r || r.n <= max;
}

module.exports = { init, begin, setting, settings, setSetting, catalog, findVariant, addProduct, addPhoto, deletePhoto, getPhoto, rateLimit,
  q: { all: (...a) => db.all(...a), get: (...a) => db.get(...a), run: (...a) => db.run(...a), batch: (...a) => db.batch(...a) } };
