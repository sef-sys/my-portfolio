'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./src/config');
const store = require('./src/db');
const { db, setting, setSetting } = store;
const orders = require('./src/orders');
const payments = require('./src/payments');
const mail = require('./src/email');
const shop = require('./src/views/shop');
const admin = require('./src/views/admin');
const { render, sign, unsign, safeEqual, clean, isEmail, rateLimit, toMinor, token } = require('./src/util');

const MIME = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.otf': 'font/otf',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const DAY = 86400;

// ---------- request / response helpers ----------
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip */ } }
  }
  return out;
}
function setCookie(res, name, value, maxAge) {
  const c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.production ? '; Secure' : ''}`;
  res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), c]);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function form(req) {
  const buf = await readBody(req, 64 * 1024);
  const type = req.headers['content-type'] || '';
  if (type.includes('application/json')) { try { const j = JSON.parse(buf.toString() || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(buf.toString()));
}
const wantsJson = (req) => (req.headers.accept || '').includes('application/json');
function send(res, status, body, type = 'text/html; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : render(body));
}
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');
function redirect(res, to, status = 303) { res.writeHead(status, { Location: to, 'Cache-Control': 'no-store' }); res.end(); }
const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(n) ? n : '/');
function clientIp(req) {
  const xf = config.trustProxy && req.headers['x-forwarded-for'];
  return (xf ? String(xf).split(',')[0].trim() : req.socket.remoteAddress) || 'unknown';
}
function serveFile(req, res, root, rel, cache) {
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep)) return false;
  let st; try { st = fs.statSync(file); } catch { return false; }
  if (!st.isFile()) return false;
  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': cache, ETag: etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true; }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
  return true;
}

// ---------- access ----------
const passMark = () => crypto.createHash('sha256').update(`${setting('store_password')}`).digest('hex').slice(0, 16);
const isAdmin = (c) => { const v = unsign(c.ys_admin); return Boolean(v && v.startsWith('admin:') && Number(v.slice(6)) > Date.now()); };
const hasPass = (c) => unsign(c.ys_access) === `pass:${passMark()}`;
const isLocked = () => setting('locked') === '1';
const checkStorePassword = (p) => safeEqual(String(p || '').trim().toLowerCase(), setting('store_password').trim().toLowerCase());

// ---------- the app ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const ip = clientIp(req);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'self'; frame-ancestors 'self'");
  if (config.production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

  if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');

  // static assets (brand assets are public even when locked; product photos are not)
  if (method === 'GET' && /^\/(css|js|fonts|img)\//.test(p)) {
    if (serveFile(req, res, config.publicDir, p, url.searchParams.has('v') ? `public, max-age=${365 * DAY}, immutable` : 'public, max-age=3600')) return;
    return send(res, 404, 'not found', 'text/plain');
  }
  if (p === '/robots.txt') return send(res, 200, isLocked() ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /admin\nDisallow: /checkout\nDisallow: /cart\nDisallow: /order/\n', 'text/plain');
  if (p === '/favicon.ico') return redirect(res, '/img/favicon.svg', 302);

  // payment gateway webhook: authenticated by the gateway's signature, not by cookies
  if (p === '/webhooks/payment' && method === 'POST') {
    const rawBody = await readBody(req, 256 * 1024);
    const evt = await payments.parseWebhook(req.headers, rawBody);
    if (evt && evt.paid) orders.markPaid(evt.orderNumber, evt.ref);
    return json(res, 200, { received: true });
  }

  // CSRF: state-changing requests must come from this site
  if (method !== 'GET') {
    const origin = req.headers.origin;
    let cross = req.headers['sec-fetch-site'] === 'cross-site';
    if (origin) { try { cross = new URL(origin).host !== req.headers.host; } catch { cross = true; } }
    if (cross) return send(res, 403, 'forbidden', 'text/plain');
  }

  const cookies = parseCookies(req);
  const adminOk = isAdmin(cookies);

  if (p === '/admin' || p.startsWith('/admin/')) return adminRoutes(req, res, { p, method, url, ip, adminOk });

  // ----- always reachable, locked or not -----
  if (p === '/waitlist' && method === 'POST') {
    const b = await form(req);
    if (!rateLimit(`wl:${ip}`, 8, 3600_000)) return wantsJson(req) ? json(res, 429, { ok: false, message: 'too many tries. come back later.' }) : redirect(res, '/');
    const r = b.website ? { ok: true } : orders.joinWaitlist(b.email, (clean(b.source, 40) || 'lock') + (b.size ? `:${clean(b.size, 12)}` : '')); // "website" is a honeypot
    if (wantsJson(req)) return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, message: 'you are on the list. watch your inbox.' } : { ok: false, message: 'that email does not look right.' });
    return redirect(res, r.ok ? '/?joined=1' : '/');
  }
  if (p === '/unlock') {
    const given = method === 'POST' ? (await form(req)) : { password: url.searchParams.get('p'), next: '/' };
    if (!rateLimit(`pw:${ip}`, 10, 600_000)) return send(res, 429, shop.locked({ error: 'too many tries. wait a few minutes.' }));
    if (checkStorePassword(given.password)) { setCookie(res, 'ys_access', sign(`pass:${passMark()}`), 14 * DAY); return redirect(res, safeNext(given.next)); }
    return send(res, 401, shop.locked({ error: 'that is not the password.', next: safeNext(given.next) }));
  }
  if (p === '/unsubscribe' && method === 'GET') {
    orders.unsubscribe(url.searchParams.get('t') || '');
    return send(res, 200, shop.notice({ title: 'you are off the list.', text: 'no more emails from us.' }));
  }

  // ----- the lock -----
  const locked = isLocked();
  const allowed = !locked || adminOk || hasPass(cookies);
  if (!allowed) {
    if (method !== 'GET') return send(res, 403, 'the shop is closed.', 'text/plain');
    if (p === '/pages/privacy' || p === '/pages/contact') return send(res, 200, shop.staticPage({ slug: p.slice(7), bare: true }));
    if (p !== '/') return redirect(res, `/?next=${encodeURIComponent(p)}`, 302);
    return send(res, 200, shop.locked({ joined: url.searchParams.has('joined'), next: safeNext(url.searchParams.get('next')) }), undefined, { 'X-Robots-Tag': 'noindex' });
  }
  const preview = locked && adminOk;
  const cart = orders.loadCart(cookies.ys_cart);
  const saveCart = (c) => setCookie(res, 'ys_cart', orders.serializeCart(c), 30 * DAY);

  if (method === 'GET' && p.startsWith('/media/')) {
    if (serveFile(req, res, config.mediaDir, p.slice(6), 'private, max-age=3600')) return;
    return send(res, 404, 'not found', 'text/plain');
  }
  if (method === 'GET' && p === '/') return send(res, 200, shop.home({ products: store.products(), cart, preview }));
  if (method === 'GET' && p.startsWith('/products/')) {
    const prod = store.productBySlug(p.slice(10));
    if (!prod || (!prod.active && !adminOk)) return notFound(res, cart);
    return send(res, 200, shop.product({ p: prod, cart, preview, others: store.products().filter((x) => x.id !== prod.id) }));
  }
  if (method === 'GET' && p.startsWith('/pages/')) {
    const pg = shop.staticPage({ slug: p.slice(7), cart, preview });
    return pg ? send(res, 200, pg) : notFound(res, cart);
  }
  if (method === 'GET' && p === '/cart') return send(res, 200, shop.cartPage({ cart, preview }));
  if (method === 'GET' && p === '/cart.json') return json(res, 200, { count: cart.count, html: render(shop.cartLines(cart, true)) });

  if (method === 'POST' && (p === '/cart/add' || p === '/cart/update')) {
    const b = await form(req);
    const v = store.variant(Number(b.variant));
    let next = cart, message = '';
    if (!v || !v.active) message = 'pick a size first.';
    else if (p === '/cart/add') {
      const have = cart.lines.find((l) => l.variantId === v.id)?.qty || 0;
      if (v.stock <= 0) message = 'that one just sold out.';
      else if (have >= Math.min(v.stock, orders.MAX_QTY)) message = `you already have all we can give you (${have}).`;
      else next = orders.setQty(cart, v.id, 1, true);
    } else next = orders.setQty(cart, v.id, Math.max(0, Math.floor(Number(b.qty)) || 0));
    saveCart(next);
    if (wantsJson(req)) return json(res, message ? 409 : 200, { ok: !message, message, count: next.count, html: render(shop.cartLines(next, true)) });
    return redirect(res, '/cart');
  }

  if (p === '/checkout') {
    if (!cart.lines.length) return redirect(res, '/cart');
    if (method === 'GET') return send(res, 200, shop.checkout({ cart, preview }));
    if (method === 'POST') {
      const b = await form(req);
      if (!rateLimit(`co:${ip}`, 12, 3600_000)) return send(res, 429, shop.checkout({ cart, fields: b, formError: 'too many attempts. try again in a while.', preview }));
      const v = orders.validateCheckout(b);
      const withMethod = { ...cart, ...orders.summarize(cart.lines, v.fields.payment || 'cod') };
      if (!v.ok) return send(res, 422, shop.checkout({ cart: withMethod, fields: v.fields, errors: v.errors, preview }));
      let order;
      try { order = orders.createOrder(cart, v.fields); } catch (e) {
        if (!(e instanceof orders.StockError)) throw e;
        const fresh = orders.loadCart(cookies.ys_cart); saveCart(fresh);
        if (!fresh.lines.length) return redirect(res, '/cart');
        return send(res, 409, shop.checkout({ cart: fresh, fields: v.fields, formError: `${e.message} your bag has been updated.`, preview }));
      }
      setCookie(res, 'ys_cart', '[]', 0);
      if (order.payment_method === 'card') {
        try { return redirect(res, await payments.createCardPayment(order)); } catch (e) {
          console.error('payment error', e);
          orders.setStatus(order.id, 'cancelled');
          return send(res, 502, shop.message({ title: 'payment unavailable', text: 'we could not start the card payment and nothing was charged. please try again or choose cash on delivery.', cart }));
        }
      }
      return redirect(res, `/order/${order.token}?new=1`);
    }
  }
  if (method === 'GET' && p.startsWith('/order/')) {
    const o = orders.getOrderByToken(p.slice(7));
    return o ? send(res, 200, shop.order({ o, fresh: url.searchParams.has('new') })) : notFound(res, cart);
  }
  return notFound(res, cart);
}

function notFound(res, cart) {
  return send(res, 404, shop.message({ title: 'nothing here.', text: 'that page does not exist, or it used to.', cart }));
}

// ---------- admin ----------
async function adminRoutes(req, res, { p, method, url, ip, adminOk }) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (p === '/admin/login') {
    if (method === 'GET') return adminOk ? redirect(res, '/admin') : send(res, 200, admin.login({}));
    const b = await form(req);
    if (!rateLimit(`adm:${ip}`, 6, 900_000)) return send(res, 429, admin.login({ error: 'too many tries. wait 15 minutes.' }));
    if (!safeEqual(b.password || '', config.adminPassword)) return send(res, 401, admin.login({ error: 'wrong password.' }));
    setCookie(res, 'ys_admin', sign(`admin:${Date.now() + 14 * DAY * 1000}`), 14 * DAY);
    return redirect(res, '/admin');
  }
  if (!adminOk) return method === 'GET' ? redirect(res, '/admin/login', 302) : send(res, 401, 'sign in first', 'text/plain');
  if (p === '/admin/logout' && method === 'POST') { setCookie(res, 'ys_admin', '', 0); return redirect(res, '/admin/login'); }

  const flash = url.searchParams.get('ok') ? clean(url.searchParams.get('ok'), 120) : '';
  const back = (to, msg) => redirect(res, `${to}?ok=${encodeURIComponent(msg)}`);
  const s = store.settings();

  if (method === 'GET') {
    if (p === '/admin') {
      const all = orders.listOrders(); const live = all.filter((o) => o.status !== 'cancelled'); const wl = orders.listWaitlist().filter((w) => !w.unsubscribed_at);
      const warnings = [];
      if (config.usingDefaultAdminPassword) warnings.push('you are using the default admin password ("admin"). set ADMIN_PASSWORD before going live.');
      if (!config.resendKey) warnings.push('email delivery is off (no RESEND_API_KEY). emails are stored under “emails” but not sent.');
      if (!s.owner_email) warnings.push('no owner email set. add yours in settings to get new-order alerts.');
      const failed = db.prepare("SELECT COUNT(*) AS n FROM emails WHERE status = 'failed'").get().n;
      if (failed) warnings.push(`${failed} email(s) failed to send. check “emails”.`);
      return send(res, 200, admin.overview({ s, flash, warnings, orders: all, stats: { orders: live.length, revenue: live.reduce((n, o) => n + o.total, 0),
        toShip: live.filter((o) => ['new', 'confirmed'].includes(o.status)).length, waitlist: wl.length, waitlistNew: wl.filter((w) => !w.notified_at).length } }));
    }
    if (p === '/admin/orders') return send(res, 200, admin.orders({ orders: orders.listOrders(), flash }));
    if (p === '/admin/orders.csv') return csv(res, 'orders', [['number', 'date', 'status', 'payment', 'payment_status', 'name', 'email', 'phone', 'city', 'address', 'items', 'total_sar', 'tracking'],
      ...orders.listOrders().map((o) => [o.number, o.created_at, o.status, o.payment_method, o.payment_status, o.name, o.email, o.phone, o.address.city,
        [o.address.line1, o.address.district, o.address.postal, o.address.country].filter(Boolean).join(', '), o.items.map((i) => `${i.qty}x ${i.name} ${i.variant}`).join('; '), o.total / 100, o.tracking])]);
    if (/^\/admin\/orders\/\d+$/.test(p)) { const o = orders.getOrder(Number(p.split('/')[3])); return o ? send(res, 200, admin.order({ o, statuses: orders.STATUSES, flash })) : send(res, 404, 'not found', 'text/plain'); }
    if (p === '/admin/waitlist') return send(res, 200, admin.waitlist({ rows: orders.listWaitlist(), flash }));
    if (p === '/admin/waitlist.csv') return csv(res, 'waitlist', [['email', 'joined', 'source', 'password_sent', 'unsubscribed'], ...orders.listWaitlist().map((w) => [w.email, w.created_at, w.source, w.notified_at || '', w.unsubscribed_at || ''])]);
    if (p === '/admin/products') return send(res, 200, admin.products({ products: store.products(true), flash }));
    if (/^\/admin\/products\/\d+$/.test(p)) { const pr = store.productById(Number(p.split('/')[3])); return pr ? send(res, 200, admin.product({ p: pr, flash })) : send(res, 404, 'not found', 'text/plain'); }
    if (p === '/admin/emails') return send(res, 200, admin.emails({ rows: db.prepare('SELECT id, created_at, recipient, subject, kind, status, error FROM emails ORDER BY id DESC LIMIT 300').all(), flash, delivering: Boolean(config.resendKey) }));
    if (/^\/admin\/emails\/\d+$/.test(p)) {
      const m = db.prepare('SELECT html FROM emails WHERE id = ?').get(Number(p.split('/')[3]));
      if (!m) return send(res, 404, 'not found', 'text/plain');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src * data:; style-src 'unsafe-inline'; sandbox");
      return send(res, 200, m.html);
    }
    if (p === '/admin/settings') return send(res, 200, admin.settings({ s, flash }));
    return send(res, 404, 'not found', 'text/plain');
  }

  if (method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');

  // photo upload: raw file body
  const up = p.match(/^\/admin\/products\/(\d+)\/images$/);
  if (up) {
    const pr = store.productById(Number(up[1]));
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[req.headers['content-type']];
    if (!pr || !ext) return json(res, 400, { ok: false, message: 'jpg, png or webp only.' });
    let buf; try { buf = await readBody(req, 8 * 1024 * 1024); } catch { return json(res, 413, { ok: false, message: 'that file is over 8 mb.' }); }
    const magic = buf.subarray(0, 12).toString('latin1');
    if (!(magic.startsWith('\xff\xd8\xff') || magic.startsWith('\x89PNG') || (magic.startsWith('RIFF') && magic.slice(8) === 'WEBP'))) return json(res, 400, { ok: false, message: 'that does not look like an image.' });
    const dir = path.join(config.mediaDir, pr.slug); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${Date.now()}-${token(4)}${ext}`), buf);
    return json(res, 200, { ok: true });
  }

  const b = await form(req);
  if (p === '/admin/lock') { setSetting('locked', b.locked === '1' ? '1' : '0'); return back('/admin', b.locked === '1' ? 'the shop is now closed.' : 'the shop is now open.'); }
  if (p === '/admin/lock-settings') {
    const pw = clean(b.store_password, 60);
    if (pw.length < 4) return back('/admin', 'password needs at least 4 characters. nothing saved.');
    setSetting('store_password', pw); setSetting('lock_headline', clean(b.lock_headline, 80) || 'the shop is closed.'); setSetting('lock_note', clean(b.lock_note, 200));
    setSetting('opens_at', /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(b.opens_at || '') ? b.opens_at : '');
    return back('/admin', 'lock screen saved.');
  }
  if (p === '/admin/waitlist/send') { const n = orders.sendEarlyAccess(b.who !== 'all'); return back('/admin', n ? `password email queued for ${n} people.` : 'nobody to send to.'); }
  const wd = p.match(/^\/admin\/waitlist\/(\d+)\/delete$/);
  if (wd) { db.prepare('DELETE FROM waitlist WHERE id = ?').run(Number(wd[1])); return back('/admin/waitlist', 'removed.'); }
  const od = p.match(/^\/admin\/orders\/(\d+)$/);
  if (od) { const o = orders.setStatus(Number(od[1]), b.status, b.tracking); return o ? back(p, `order is now ${o.status}.`) : send(res, 400, 'bad request', 'text/plain'); }
  const imgDel = p.match(/^\/admin\/products\/(\d+)\/images\/delete$/);
  if (imgDel) {
    const pr = store.productById(Number(imgDel[1])); const file = path.basename(String(b.file || ''));
    if (pr && file) fs.rmSync(path.join(config.mediaDir, pr.slug, file), { force: true });
    return back(`/admin/products/${imgDel[1]}`, 'photo deleted.');
  }
  const pe = p.match(/^\/admin\/products\/(\d+)$/);
  if (pe) {
    const pr = store.productById(Number(pe[1])); if (!pr) return send(res, 404, 'not found', 'text/plain');
    const multi = (v, n) => String(v ?? '').replace(/\r/g, '').slice(0, n).trim();
    db.prepare('UPDATE products SET name=?, price=?, blurb=?, description=?, details=?, care=?, size_guide=?, active=? WHERE id=?')
      .run(clean(b.name, 80) || pr.name, toMinor(b.price), clean(b.blurb, 160), multi(b.description, 2000), multi(b.details, 1000), multi(b.care, 1000), multi(b.size_guide, 1000), b.active ? 1 : 0, pr.id);
    for (const v of pr.variants) { const n = Math.floor(Number(b[`stock_${v.id}`])); if (Number.isFinite(n) && n >= 0) db.prepare('UPDATE variants SET stock = ? WHERE id = ?').run(n, v.id); }
    return back(p, 'saved.');
  }
  const er = p.match(/^\/admin\/emails\/(\d+)\/resend$/);
  if (er) { mail.resend(Number(er[1])); return back('/admin/emails', 'queued.'); }
  if (p === '/admin/settings') {
    setSetting('announcement', clean(b.announcement, 120)); setSetting('shipping_fee', toMinor(b.shipping_fee)); setSetting('free_shipping_over', toMinor(b.free_shipping_over));
    setSetting('cod_fee', toMinor(b.cod_fee)); setSetting('countries', clean(b.countries, 300) || 'Saudi Arabia');
    setSetting('owner_email', isEmail(clean(b.owner_email, 254)) ? clean(b.owner_email, 254) : '');
    return back('/admin/settings', 'saved.');
  }
  return send(res, 404, 'not found', 'text/plain');
}

function csv(res, name, rows) {
  // leading ' neutralises spreadsheet formula injection from customer-typed fields
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  send(res, 200, '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="y-studios-${name}.csv"` });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (e.status !== 413) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, e.status === 413 ? 'too large' : 'something broke on our side. try again.', 'text/plain');
    else res.end();
  });
});

if (require.main === module) {
  server.listen(config.port, () => {
    console.log(`y-studios running at ${config.siteUrl}  (admin: ${config.siteUrl}/admin)`);
    if (config.usingDefaultAdminPassword) console.log('  dev mode: admin password is "admin". set ADMIN_PASSWORD before going live.');
    if (!config.resendKey) console.log('  no RESEND_API_KEY: emails are stored in /admin/emails but not delivered.');
  });
}
module.exports = server;
