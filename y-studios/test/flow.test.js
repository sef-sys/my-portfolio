'use strict';
// End-to-end checks of every flow against a real server and a throwaway database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ys-test-'));
process.env.ADMIN_PASSWORD = 'test-admin'; process.env.OWNER_EMAIL = 'owner@example.com';
process.env.RESEND_API_KEY = 're_test';
// stand in for the mail service: record what would be sent, deliver nothing
const outbox = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith('https://api.resend.com/')) return realFetch(url, opts);
  assert.equal(opts.headers.Authorization, 'Bearer re_test');
  outbox.push(...JSON.parse(opts.body));
  return new Response('{"data":[]}', { status: 200 });
};
const server = require('../server');
const db = server.sqlite;
const setSetting = (k, v) => db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(String(v), k).changes || db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, String(v));

let base;
before(() => new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => { server.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

// a tiny cookie-keeping browser
function client() {
  const jar = {};
  return async (url, opts = {}) => {
    const headers = { ...(opts.headers || {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    let body = opts.body;
    if (opts.form) { body = new URLSearchParams(opts.form).toString(); headers['content-type'] = 'application/x-www-form-urlencoded'; }
    const res = await realFetch(base + url, { method: opts.form || body ? 'POST' : 'GET', ...opts, headers, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (/Max-Age=0/.test(c)) delete jar[kv.slice(0, i)]; else jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, location: res.headers.get('location'), text: await res.text() };
  };
}
const emails = (kind) => db.prepare('SELECT * FROM emails WHERE kind = ?').all(kind);
const address = { email: 'buyer@example.com', phone: '0551234567', name: 'Sara Test', country: 'Saudi Arabia', city: 'Jeddah', district: '', line1: '12 Tahlia St', postal: '', note: '', payment: 'cod' };

test('starts locked: products are not reachable or leaked', async () => {
  const c = client();
  const home = await c('/');
  assert.equal(home.status, 200); assert.match(home.text, /the shop is closed/); assert.doesNotMatch(home.text, /cotton slub shirt/);
  assert.equal((await c('/products/wallet')).status, 302);
  assert.equal((await c('/cart/add', { form: { variant: 1 } })).status, 403);
  assert.equal((await c('/checkout')).status, 302);
  assert.equal((await c('/pages/privacy')).status, 200);
  assert.match((await c('/robots.txt')).text, /Disallow: \/\n/);
});

test('waitlist: signup stores the email once and sends a welcome', async () => {
  const c = client();
  const r = await c('/waitlist', { body: JSON.stringify({ email: 'Fan@Example.com', source: 'lock' }), headers: { 'content-type': 'application/json', accept: 'application/json' } });
  assert.equal(r.status, 200); assert.equal(JSON.parse(r.text).ok, true);
  await c('/waitlist', { form: { email: 'fan@example.com' } });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM waitlist').get().n, 1);
  assert.equal(emails('waitlist-welcome').length, 1);
  assert.equal((await c('/waitlist', { form: { email: 'nope' }, headers: { accept: 'application/json' } })).status, 400);
  await c('/waitlist', { form: { email: 'bot@example.com', website: 'http://spam' } }); // honeypot
  assert.equal(db.prepare('SELECT COUNT(*) n FROM waitlist').get().n, 1);
});

test('password: wrong is rejected, right unlocks, changing it locks people out again', async () => {
  const c = client();
  assert.equal((await c('/unlock', { form: { password: 'wrong' } })).status, 401);
  const ok = await c('/unlock', { form: { password: 'Delusional', next: '/products/wallet' } });
  assert.equal(ok.status, 303); assert.equal(ok.location, '/products/wallet');
  assert.match((await c('/')).text, /cotton slub shirt/);
  setSetting('store_password', 'newpass');
  assert.match((await c('/')).text, /the shop is closed/);
  const link = client();
  assert.equal((await link('/unlock?p=newpass')).status, 303);
  assert.match((await link('/')).text, /cotton slub shirt/);
  assert.equal((await c('/unlock', { form: { password: 'newpass', next: '//evil.example' } })).location, '/');
});

test('admin: needs the password, toggles the lock, emails the password to the list', async () => {
  const a = client();
  assert.equal((await a('/admin')).status, 302);
  assert.equal((await a('/admin/lock', { form: { locked: '0' } })).status, 401);
  assert.equal((await a('/admin/login', { form: { password: 'admin' } })).status, 401);
  assert.equal((await a('/admin/login', { form: { password: 'test-admin' } })).status, 303);
  assert.match((await a('/admin')).text, /closed\./);
  assert.match((await a('/')).text, /signed in as admin/); // admin previews the locked shop
  await a('/admin/waitlist/send', { form: { who: 'new' } });
  const ea = emails('early-access'); assert.equal(ea.length, 1); assert.match(ea[0].html, /newpass/); assert.equal(ea[0].recipient, 'fan@example.com');
  await a('/admin/waitlist/send', { form: { who: 'new' } });
  assert.equal(emails('early-access').length, 1, 'nobody is emailed twice');
  await a('/admin/lock', { form: { locked: '0' } });
  assert.match((await client()('/')).text, /cotton slub shirt/);
  assert.equal((await client()('/admin/orders.csv')).status, 302);
});

test('cross-site posts are refused', async () => {
  const r = await realFetch(base + '/cart/add', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'variant=1' });
  assert.equal(r.status, 403);
});

test('order: bag, validation, cash on delivery, stock, both emails', async () => {
  const c = client();
  const shirtM = db.prepare("SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'cotton-slub-shirt' AND v.label = 'M'").get().id;
  const tray = db.prepare("SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'stainless-steel-tray'").get().id;
  await c('/cart/add', { form: { variant: shirtM } });
  await c('/cart/add', { form: { variant: shirtM } });
  const add = await c('/cart/add', { form: { variant: tray }, headers: { accept: 'application/json' } });
  assert.equal(JSON.parse(add.text).count, 3);
  assert.match((await c('/cart')).text, /SAR 498/);

  const bad = await c('/checkout', { form: { ...address, email: 'x', phone: '1' } });
  assert.equal(bad.status, 422); assert.match(bad.text, /enter a valid email/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n, 0);

  // 2 x 249 + 119 = 617, over the 400 free-shipping line
  const placed = await c('/checkout', { form: { ...address, price: '1', total: '1' } });
  assert.equal(placed.status, 303); assert.match(placed.location, /^\/order\/[\w-]+\?new=1$/);
  const o = db.prepare('SELECT * FROM orders').get();
  assert.equal(o.number, 'YS-1001'); assert.equal(o.total, 61700); assert.equal(o.shipping, 0); assert.equal(o.payment_method, 'cod');
  assert.equal(db.prepare('SELECT stock FROM variants WHERE id = ?').get(shirtM).stock, 18);
  const page = await c(placed.location);
  assert.match(page.text, /thank you, sara/); assert.match(page.text, /SAR 617/);
  assert.match((await c('/cart')).text, /your bag is empty/);

  const [cust] = emails('order-confirmation'); const [owner] = emails('owner-new-order');
  assert.equal(cust.recipient, 'buyer@example.com'); assert.match(cust.html, /YS-1001/); assert.match(cust.html, /SAR 617/); assert.match(cust.html, /thank you, Sara/);
  assert.equal(owner.recipient, 'owner@example.com'); assert.match(owner.html, /12 Tahlia St/); assert.match(owner.html, /0551234567/);
  assert.equal(cust.status, 'sent');
  const delivered = outbox.find((m) => m.subject.includes('YS-1001') && m.to[0] === 'buyer@example.com');
  assert.ok(delivered, 'the confirmation reached the mail service'); assert.equal(delivered.reply_to, 'owner@example.com');
});

test('shipping fee applies under the free-shipping line', async () => {
  const c = client();
  const wallet = db.prepare("SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'wallet'").get().id;
  await c('/cart/add', { form: { variant: wallet } });
  const placed = await c('/checkout', { form: address });
  const o = db.prepare('SELECT * FROM orders ORDER BY id DESC').get();
  assert.equal(placed.status, 303); assert.equal(o.shipping, 2500); assert.equal(o.total, 17400);
});

test('stock: cannot oversell, card is not selectable until a gateway is connected', async () => {
  const tray = db.prepare("SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'stainless-steel-tray'").get().id;
  db.prepare('UPDATE variants SET stock = 1 WHERE id = ?').run(tray);
  const a = client(), b = client();
  await a('/cart/add', { form: { variant: tray } }); await b('/cart/add', { form: { variant: tray } });
  assert.equal((await a('/checkout', { form: { ...address, payment: 'card' } })).status, 422);
  assert.equal((await a('/checkout', { form: address })).status, 303);
  const count = db.prepare('SELECT COUNT(*) n FROM orders').get().n;
  const late = await b('/checkout', { form: address });
  assert.equal(late.location, '/cart', 'the late buyer is sent back to an updated bag');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n, count);
  // and the true race (bag checked before, order written after someone else bought it) is caught by the database
  const orders = require('../src/orders');
  await require('../src/db').begin();
  const stale = { lines: [{ variantId: tray, slug: 'stainless-steel-tray', name: 'stainless steel tray', variant: 'one size', price: 11900, qty: 1 }] };
  await assert.rejects(() => orders.createOrder(stale, address), orders.StockError);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n, count);
  assert.equal(db.prepare('SELECT stock FROM variants WHERE id = ?').get(tray).stock, 0);
  assert.match((await client()('/products/stainless-steel-tray')).text, /sold out/);
  const again = await client()('/cart/add', { form: { variant: tray }, headers: { accept: 'application/json' } });
  assert.equal(again.status, 409);
});

test('admin order handling: shipped emails the customer, cancel restocks', async () => {
  const a = client();
  await a('/admin/login', { form: { password: 'test-admin' } });
  const o = db.prepare("SELECT * FROM orders WHERE number = 'YS-1001'").get();
  await a(`/admin/orders/${o.id}`, { form: { status: 'shipped', tracking: 'SMSA 123' } });
  const [s] = emails('shipped'); assert.equal(s.recipient, 'buyer@example.com'); assert.match(s.html, /SMSA 123/);
  const shirtM = JSON.parse(o.items)[0].variantId;
  const before = db.prepare('SELECT stock FROM variants WHERE id = ?').get(shirtM).stock;
  await a(`/admin/orders/${o.id}`, { form: { status: 'cancelled' } });
  assert.equal(db.prepare('SELECT stock FROM variants WHERE id = ?').get(shirtM).stock, before + 2);
  assert.equal(emails('cancelled').length, 1);
  assert.match((await a('/admin/orders.csv')).text, /YS-1001/);
  assert.match((await a('/admin/emails')).text, /thank you\. order YS-1001/);
});

test('closing the shop again locks out everyone without the password', async () => {
  const a = client();
  await a('/admin/login', { form: { password: 'test-admin' } });
  await a('/admin/lock', { form: { locked: '1' } });
  const v = client();
  assert.match((await v('/')).text, /the shop is closed/);
  assert.equal((await v('/checkout', { form: address })).status, 403);
  assert.equal((await v('/media/wallet/x.jpg')).status, 302);
});

test('photos: upload, shown in the shop, hidden while locked, delete', async () => {
  const a = client();
  await a('/admin/login', { form: { password: 'test-admin' } });
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
  const up = await a('/admin/products/2/images', { method: 'POST', body: jpg, headers: { 'content-type': 'image/jpeg' } });
  assert.equal(JSON.parse(up.text).ok, true);
  assert.equal((await a('/admin/products/2/images', { method: 'POST', body: Buffer.from('<script>'), headers: { 'content-type': 'image/jpeg' } })).status, 400);
  const src = (await a('/products/wallet')).text.match(/src="(\/media\/wallet\/[^"]+)"/)[1];
  const got = await realFetch(base + src, { redirect: 'manual' });
  assert.equal(got.status, 302, 'a locked-out visitor cannot fetch the photo');
  await a('/admin/products/2/images/delete', { form: { file: src.split('/').pop() } });
  assert.doesNotMatch((await a('/products/wallet')).text, /\/media\/wallet\//);
});

test('waitlist mailing: stops and marks nobody when the mail service fails', async () => {
  const a = client();
  await a('/admin/login', { form: { password: 'test-admin' } });
  db.prepare("INSERT INTO waitlist (email, source, token, created_at) VALUES ('late@example.com','lock','tok2','2026-01-01')").run();
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, o) => String(url).startsWith('https://api.resend.com/') ? new Response('rate limited', { status: 429 }) : realFetch(url, o);
  const r = await a('/admin/waitlist/send', { form: { who: 'new' } });
  globalThis.fetch = saved;
  assert.match(decodeURIComponent(r.location), /sent to 0 of 1, then stopped/);
  assert.equal(db.prepare("SELECT notified_at FROM waitlist WHERE email = 'late@example.com'").get().notified_at, null);
});

test('gallery mode: pieces on display, nothing buyable, archive appears only there', async () => {
  db.prepare('DELETE FROM hits').run(); // earlier tests used up the admin sign-in attempts (6 per 15 minutes)
  const a = client();
  await a('/admin/login', { form: { password: 'test-admin' } });
  await a('/admin/lock', { form: { locked: '0' } });
  const made = await a('/admin/products/new', { form: { name: 'First Sample Tee', sizes: '', archived: 'on' } });
  const pid = made.location.match(/products\/(\d+)/)[1];
  await a(`/admin/products/${pid}`, { form: { name: 'first sample tee', price: '0', active: 'on', archived: 'on' } });
  const wallet = db.prepare("SELECT v.id FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'wallet'").get().id;
  const orderCount = () => db.prepare('SELECT COUNT(*) n FROM orders').get().n;

  // shop mode: archive is invisible everywhere
  const v = client();
  assert.doesNotMatch((await v('/')).text, /first sample tee|href="\/archive"/);
  assert.equal((await v('/archive')).status, 404);
  assert.equal((await v('/products/first-sample-tee')).status, 404);
  await v('/cart/add', { form: { variant: wallet } });

  await a('/admin/mode', { form: { mode: 'gallery' } });
  const home = (await v('/')).text;
  assert.match(home, /wallet/); assert.match(home, /href="\/archive"/);
  assert.doesNotMatch(home, /SAR 149|data-open-bag|first sample tee/);
  assert.match((await v('/archive')).text, /first sample tee/);
  const pdp = (await v('/products/wallet')).text;
  assert.match(pdp, /not for sale yet/); assert.doesNotMatch(pdp, /add to bag|SAR 149/);
  assert.match((await v('/products/first-sample-tee')).text, /archive piece/);
  // buying is blocked on the server, not just hidden
  const n = orderCount();
  assert.equal((await v('/checkout')).status, 302);
  assert.notEqual((await v('/checkout', { form: address })).location, null);
  assert.equal((await v('/cart/add', { form: { variant: wallet }, headers: { accept: 'application/json' } })).status, 409);
  assert.equal(orderCount(), n);
  await a('/admin/gallery-prices', { form: { show: 'on' } });
  assert.match((await v('/')).text, /SAR 149/);

  // back to shop: selling again, archive gone, an archive piece can never be put in a bag
  await a('/admin/mode', { form: { mode: 'shop' } });
  assert.match((await v('/products/wallet')).text, /add to bag/);
  assert.equal((await v('/archive')).status, 404);
  const arcVariant = db.prepare('SELECT id FROM variants WHERE product_id = ?').get(Number(pid)).id;
  db.prepare('UPDATE variants SET stock = 5 WHERE id = ?').run(arcVariant);
  assert.equal((await v('/cart/add', { form: { variant: arcVariant }, headers: { accept: 'application/json' } })).status, 409);
});
