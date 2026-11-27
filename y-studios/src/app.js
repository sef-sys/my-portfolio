'use strict';
// The whole shop as one function: handle(Request, { ip }) -> Response.
// It only uses web-standard Request/Response, so the same code runs behind Node's
// http server (server.js) and as a Cloudflare Worker (worker.js).
const crypto = require('node:crypto');
const config = require('./config');
const store = require('./db');
const { q, setting, setSetting } = store;
const orders = require('./orders');
const payments = require('./payments');
const mail = require('./email');
const shop = require('./views/shop');
const admin = require('./views/admin');
const { render, sign, unsign, safeEqual, clean, isEmail, toMinor, token } = require('./util');

const DAY = 86400;
const HTML = 'text/html; charset=utf-8';

// ---------- small helpers ----------
function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip */ } }
  }
  return out;
}
class TooLarge extends Error {}
async function readBody(request, limit) {
  if (Number(request.headers.get('content-length')) > limit) throw new TooLarge();
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length > limit) throw new TooLarge();
  return buf;
}
async function form(request) {
  const text = new TextDecoder().decode(await readBody(request, 64 * 1024));
  if ((request.headers.get('content-type') || '').includes('application/json')) {
    try { const j = JSON.parse(text || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
  }
  return Object.fromEntries(new URLSearchParams(text));
}
const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(n) ? n : '/');

// Collects headers and cookies for the response being built.
function responder(request) {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'self'; frame-ancestors 'self'",
  });
  if (config.production) headers.set('Strict-Transport-Security', 'max-age=31536000');
  const r = {
    headers,
    wantsJson: (request.headers.get('accept') || '').includes('application/json'),
    cookie(name, value, maxAge) {
      headers.append('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.production ? '; Secure' : ''}`);
    },
    send(status, body, type = HTML, extra = {}) {
      headers.set('Content-Type', type);
      for (const [k, v] of Object.entries(extra)) headers.set(k, v);
      const out = typeof body === 'string' || body instanceof Uint8Array || body instanceof ReadableStream ? body : render(body);
      return new Response(request.method === 'HEAD' ? null : out, { status, headers });
    },
    text: (status, body) => r.send(status, body, 'text/plain; charset=utf-8'),
    json: (status, obj) => r.send(status, JSON.stringify(obj), 'application/json; charset=utf-8'),
    redirect(to, status = 303) { headers.set('Location', to); return new Response(null, { status, headers }); },
  };
  return r;
}

// ---------- access ----------
const passMark = () => crypto.createHash('sha256').update(`${setting('store_password')}`).digest('hex').slice(0, 16);
const isAdmin = (c) => { const v = unsign(c.ys_admin); return Boolean(v && v.startsWith('admin:') && Number(v.slice(6)) > Date.now()); };
const hasPass = (c) => unsign(c.ys_access) === `pass:${passMark()}`;
const checkStorePassword = (p) => safeEqual(String(p || '').trim().toLowerCase(), setting('store_password').trim().toLowerCase());

// ---------- the shop ----------
async function route(request, { ip }) {
  const url = new URL(request.url);
  const p = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const r = responder(request);

  if (p === '/healthz') return r.text(200, 'ok');
  if (p === '/favicon.ico') return r.redirect('/img/favicon.svg', 302);

  await store.begin(); // creates tables on first run, loads settings
  const locked = setting('locked') === '1';

  if (p === '/robots.txt') return r.text(200, locked ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /admin\nDisallow: /checkout\nDisallow: /cart\nDisallow: /order/\n');

  // payment gateway webhook: authenticated by the gateway's signature, not by cookies
  if (p === '/webhooks/payment' && method === 'POST') {
    const rawBody = await readBody(request, 256 * 1024);
    const evt = await payments.parseWebhook(Object.fromEntries(request.headers), rawBody);
    if (evt && evt.paid) await orders.markPaid(evt.orderNumber, evt.ref);
    return r.json(200, { received: true });
  }

  // CSRF: state-changing requests must come from this site
  if (method !== 'GET') {
    const origin = request.headers.get('origin');
    let cross = request.headers.get('sec-fetch-site') === 'cross-site';
    if (origin) { try { cross = new URL(origin).host !== url.host; } catch { cross = true; } }
    if (cross) return r.text(403, 'forbidden');
  }

  const cookies = parseCookies(request);
  const adminOk = isAdmin(cookies);

  if (p === '/admin' || p.startsWith('/admin/')) return adminRoutes(request, r, { p, method, url, ip, adminOk });

  // ----- always reachable, locked or not -----
  if (p === '/waitlist' && method === 'POST') {
    const b = await form(request);
    if (!(await store.rateLimit(`wl:${ip}`, 8, 3600_000))) return r.wantsJson ? r.json(429, { ok: false, message: 'too many tries. come back later.' }) : r.redirect('/');
    // "website" is a honeypot field that only bots fill in
    const res = b.website ? { ok: true } : await orders.joinWaitlist(b.email, (clean(b.source, 40) || 'lock') + (b.size ? `:${clean(b.size, 12)}` : ''));
    if (r.wantsJson) return r.json(res.ok ? 200 : 400, res.ok ? { ok: true, message: 'you are on the list. watch your inbox.' } : { ok: false, message: 'that email does not look right.' });
    return r.redirect(res.ok ? '/?joined=1' : '/');
  }
  if (p === '/unlock') {
    const given = method === 'POST' ? (await form(request)) : { password: url.searchParams.get('p'), next: '/' };
    if (!(await store.rateLimit(`pw:${ip}`, 10, 600_000))) return r.send(429, shop.locked({ error: 'too many tries. wait a few minutes.' }));
    if (checkStorePassword(given.password)) { r.cookie('ys_access', sign(`pass:${passMark()}`), 14 * DAY); return r.redirect(safeNext(given.next)); }
    return r.send(401, shop.locked({ error: 'that is not the password.', next: safeNext(given.next) }));
  }
  if (p === '/unsubscribe' && method === 'GET') {
    await orders.unsubscribe(url.searchParams.get('t') || '');
    return r.send(200, shop.notice({ title: 'you are off the list.', text: 'no more emails from us.' }));
  }

  // ----- the lock -----
  const allowed = !locked || adminOk || hasPass(cookies);
  if (!allowed) {
    if (method !== 'GET') return r.text(403, 'the shop is closed.');
    if (p === '/pages/privacy' || p === '/pages/contact') return r.send(200, shop.staticPage({ slug: p.slice(7), bare: true }));
    if (p !== '/') return r.redirect(`/?next=${encodeURIComponent(p)}`, 302);
    return r.send(200, shop.locked({ joined: url.searchParams.has('joined'), next: safeNext(url.searchParams.get('next')) }), HTML, { 'X-Robots-Tag': 'noindex' });
  }
  const preview = locked && adminOk;

  if (method === 'GET' && p.startsWith('/media/')) {
    const photo = await store.getPhoto(p.slice(7));
    return photo ? r.send(200, photo.body, photo.type, { 'Cache-Control': 'private, max-age=86400' }) : r.text(404, 'not found');
  }
  if (method === 'GET' && p.startsWith('/order/')) {
    const o = await orders.getOrderByToken(p.slice(7));
    return o ? r.send(200, shop.order({ o, fresh: url.searchParams.has('new') })) : notFound(r, { count: 0, lines: [] });
  }

  const all = await store.catalog();
  // Gallery mode: the pieces are on display, nothing can be bought. Archive pieces exist only there.
  const gallery = setting('mode') === 'gallery';
  const products = all.filter((x) => x.active && !x.archived);
  const archive = gallery ? all.filter((x) => x.active && x.archived) : [];
  const cart = orders.loadCart(gallery ? '[]' : cookies.ys_cart, all.filter((x) => !x.archived));
  const saveCart = (c) => r.cookie('ys_cart', orders.serializeCart(c), 30 * DAY);

  if (gallery && (p === '/checkout' || p === '/cart' || p.startsWith('/cart/') || p === '/cart.json')) {
    if (method === 'GET') return r.redirect('/', 302);
    return r.wantsJson ? r.json(409, { ok: false, message: 'not for sale yet.', count: 0, html: '' }) : r.redirect('/');
  }
  if (method === 'GET' && p === '/archive') return gallery ? r.send(200, shop.archive({ products: archive, cart, preview })) : notFound(r, cart);

  if (method === 'GET' && p === '/') return r.send(200, shop.home({ products, cart, preview }));
  if (method === 'GET' && p.startsWith('/products/')) {
    const prod = all.find((x) => x.slug === p.slice(10));
    if (!prod || (!prod.active && !adminOk) || (prod.archived && !gallery && !adminOk)) return notFound(r, cart);
    return r.send(200, shop.product({ p: prod, cart, preview, others: (prod.archived ? archive : products).filter((x) => x.id !== prod.id) }));
  }
  if (method === 'GET' && p.startsWith('/pages/')) {
    const pg = shop.staticPage({ slug: p.slice(7), cart, preview });
    return pg ? r.send(200, pg) : notFound(r, cart);
  }
  if (method === 'GET' && p === '/cart') return r.send(200, shop.cartPage({ cart, preview }));
  if (method === 'GET' && p === '/cart.json') return r.json(200, { count: cart.count, html: render(shop.cartLines(cart, true)) });

  if (method === 'POST' && (p === '/cart/add' || p === '/cart/update')) {
    const b = await form(request);
    const hit = store.findVariant(products, Number(b.variant));
    let next = cart, message = '';
    if (!hit) message = 'pick a size first.';
    else if (p === '/cart/add') {
      const have = cart.lines.find((l) => l.variantId === hit.v.id)?.qty || 0;
      if (hit.v.stock <= 0) message = 'that one just sold out.';
      else if (have >= Math.min(hit.v.stock, orders.MAX_QTY)) message = `you already have all we can give you (${have}).`;
      else next = orders.setQty(cart, hit.v.id, 1, true);
    } else next = orders.setQty(cart, hit.v.id, Math.max(0, Math.floor(Number(b.qty)) || 0));
    saveCart(next);
    if (r.wantsJson) return r.json(message ? 409 : 200, { ok: !message, message, count: next.count, html: render(shop.cartLines(next, true)) });
    return r.redirect('/cart');
  }

  if (p === '/checkout') {
    if (!cart.lines.length) return r.redirect('/cart');
    if (method === 'GET') return r.send(200, shop.checkout({ cart, preview }));
    if (method === 'POST') {
      const b = await form(request);
      if (!(await store.rateLimit(`co:${ip}`, 12, 3600_000))) return r.send(429, shop.checkout({ cart, fields: b, formError: 'too many attempts. try again in a while.', preview }));
      const v = orders.validateCheckout(b);
      const withMethod = { ...cart, ...orders.summarize(cart.lines, v.fields.payment || 'cod') };
      if (!v.ok) return r.send(422, shop.checkout({ cart: withMethod, fields: v.fields, errors: v.errors, preview }));
      let order;
      try { order = await orders.createOrder(cart, v.fields); } catch (e) {
        if (!(e instanceof orders.StockError)) throw e;
        const fresh = orders.loadCart(cookies.ys_cart, await store.catalog()); saveCart(fresh);
        if (!fresh.lines.length) return r.redirect('/cart');
        return r.send(409, shop.checkout({ cart: fresh, fields: v.fields, formError: `${e.message} your bag has been updated.`, preview }));
      }
      r.cookie('ys_cart', '[]', 0);
      if (order.payment_method === 'card') {
        try { return r.redirect(await payments.createCardPayment(order)); } catch (e) {
          console.error('payment error', e);
          await orders.setStatus(order.id, 'cancelled');
          return r.send(502, shop.message({ title: 'payment unavailable', text: 'we could not start the card payment and nothing was charged. please try again or choose cash on delivery.', cart }));
        }
      }
      return r.redirect(`/order/${order.token}?new=1`);
    }
  }
  return notFound(r, cart);
}

const notFound = (r, cart) => r.send(404, shop.message({ title: 'nothing here.', text: 'that page does not exist, or it used to.', cart }));

// ---------- admin ----------
async function adminRoutes(request, r, { p, method, url, ip, adminOk }) {
  r.headers.set('X-Robots-Tag', 'noindex, nofollow');
  if (p === '/admin/login') {
    if (method === 'GET') return adminOk ? r.redirect('/admin') : r.send(200, admin.login({}));
    const b = await form(request);
    if (!(await store.rateLimit(`adm:${ip}`, 6, 900_000))) return r.send(429, admin.login({ error: 'too many tries. wait 15 minutes.' }));
    if (!safeEqual(b.password || '', config.adminPassword)) return r.send(401, admin.login({ error: 'wrong password.' }));
    r.cookie('ys_admin', sign(`admin:${Date.now() + 14 * DAY * 1000}`), 14 * DAY);
    return r.redirect('/admin');
  }
  if (!adminOk) return method === 'GET' ? r.redirect('/admin/login', 302) : r.text(401, 'sign in first');
  if (p === '/admin/logout' && method === 'POST') { r.cookie('ys_admin', '', 0); return r.redirect('/admin/login'); }

  const flash = url.searchParams.get('ok') ? clean(url.searchParams.get('ok'), 160) : '';
  const back = (to, msg) => r.redirect(`${to}?ok=${encodeURIComponent(msg)}`);
  const s = store.settings();
  const id = Number(p.split('/')[3]);

  if (method === 'GET') {
    if (p === '/admin') {
      const [all, wlAll, failed] = await Promise.all([orders.listOrders(), orders.listWaitlist(), q.get("SELECT COUNT(*) AS n FROM emails WHERE status = 'failed'")]);
      const live = all.filter((o) => o.status !== 'cancelled'); const wl = wlAll.filter((w) => !w.unsubscribed_at);
      const warnings = [];
      if (config.usingDefaultAdminPassword) warnings.push('you are using the default admin password ("admin"). set ADMIN_PASSWORD before going live.');
      if (!config.resendKey) warnings.push('email delivery is off (no RESEND_API_KEY). emails are stored under “emails” but not sent.');
      if (!s.owner_email) warnings.push('no owner email set. add yours in settings to get new-order alerts.');
      if (failed.n) warnings.push(`${failed.n} email(s) failed to send. check “emails”.`);
      return r.send(200, admin.overview({ s, flash, warnings, orders: all, stats: { orders: live.length, revenue: live.reduce((n, o) => n + o.total, 0),
        toShip: live.filter((o) => ['new', 'confirmed'].includes(o.status)).length, waitlist: wl.length, waitlistNew: wl.filter((w) => !w.notified_at).length } }));
    }
    if (p === '/admin/orders') return r.send(200, admin.orders({ orders: await orders.listOrders(), flash }));
    if (p === '/admin/orders.csv') return csv(r, 'orders', [['number', 'date', 'status', 'payment', 'payment_status', 'name', 'email', 'phone', 'city', 'address', 'items', 'total_sar', 'tracking'],
      ...(await orders.listOrders()).map((o) => [o.number, o.created_at, o.status, o.payment_method, o.payment_status, o.name, o.email, o.phone, o.address.city,
        [o.address.line1, o.address.district, o.address.postal, o.address.country].filter(Boolean).join(', '), o.items.map((i) => `${i.qty}x ${i.name} ${i.variant}`).join('; '), o.total / 100, o.tracking])]);
    if (/^\/admin\/orders\/\d+$/.test(p)) { const o = await orders.getOrder(id); return o ? r.send(200, admin.order({ o, statuses: orders.STATUSES, flash })) : r.text(404, 'not found'); }
    if (p === '/admin/waitlist') return r.send(200, admin.waitlist({ rows: await orders.listWaitlist(), flash }));
    if (p === '/admin/waitlist.csv') return csv(r, 'waitlist', [['email', 'joined', 'source', 'password_sent', 'unsubscribed'], ...(await orders.listWaitlist()).map((w) => [w.email, w.created_at, w.source, w.notified_at || '', w.unsubscribed_at || ''])]);
    if (p === '/admin/products') return r.send(200, admin.products({ products: await store.catalog(), flash }));
    if (/^\/admin\/products\/\d+$/.test(p)) { const pr = (await store.catalog()).find((x) => x.id === id); return pr ? r.send(200, admin.product({ p: pr, flash })) : r.text(404, 'not found'); }
    if (p === '/admin/emails') return r.send(200, admin.emails({ rows: await q.all('SELECT id, created_at, recipient, subject, kind, status, error FROM emails ORDER BY id DESC LIMIT 300'), flash, delivering: Boolean(config.resendKey) }));
    if (/^\/admin\/emails\/\d+$/.test(p)) {
      const m = await q.get('SELECT html FROM emails WHERE id = ?', [id]);
      if (!m) return r.text(404, 'not found');
      return r.send(200, m.html, HTML, { 'Content-Security-Policy': "default-src 'none'; img-src * data:; style-src 'unsafe-inline'; sandbox" });
    }
    if (p === '/admin/settings') return r.send(200, admin.settings({ s, flash }));
    return r.text(404, 'not found');
  }
  if (method !== 'POST') return r.text(405, 'method not allowed');

  // photo upload: the request body is the file itself
  if (/^\/admin\/products\/\d+\/images$/.test(p)) {
    const pr = (await store.catalog()).find((x) => x.id === id);
    const type = request.headers.get('content-type');
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[type];
    if (!pr || !ext) return r.json(400, { ok: false, message: 'jpg, png or webp only.' });
    let buf; try { buf = await readBody(request, 8 * 1024 * 1024); } catch { return r.json(413, { ok: false, message: 'that file is over 8 mb.' }); }
    const magic = String.fromCharCode(...buf.subarray(0, 12));
    if (!(magic.startsWith('\xff\xd8\xff') || magic.startsWith('\x89PNG') || (magic.startsWith('RIFF') && magic.slice(8) === 'WEBP'))) return r.json(400, { ok: false, message: 'that does not look like an image.' });
    await store.addPhoto(pr.slug, buf, type, ext, token(4));
    return r.json(200, { ok: true });
  }

  const b = await form(request);
  if (p === '/admin/mode') {
    const mode = b.mode === 'gallery' ? 'gallery' : 'shop';
    await setSetting('mode', mode);
    return back('/admin', mode === 'gallery' ? 'gallery mode is on. nothing can be bought.' : 'shop mode is on. people can buy.');
  }
  if (p === '/admin/gallery-prices') { await setSetting('gallery_prices', b.show ? '1' : '0'); return back('/admin', 'saved.'); }
  if (p === '/admin/products/new') {
    const name = clean(b.name, 80).toLowerCase();
    if (name.length < 2) return back('/admin/products', 'give it a name first.');
    const sizes = clean(b.sizes, 80).split(',').map((x) => clean(x, 12)).filter(Boolean).slice(0, 8);
    const newId = await store.addProduct(name, sizes, Boolean(b.archived));
    return back(`/admin/products/${newId}`, 'created. it is hidden until you tick “visible”.');
  }
  if (p === '/admin/lock') { await setSetting('locked', b.locked === '1' ? '1' : '0'); return back('/admin', b.locked === '1' ? 'the shop is now closed.' : 'the shop is now open.'); }
  if (p === '/admin/lock-settings') {
    const pw = clean(b.store_password, 60);
    if (pw.length < 4) return back('/admin', 'password needs at least 4 characters. nothing saved.');
    await q.batch([['store_password', pw], ['lock_headline', clean(b.lock_headline, 80) || 'the shop is closed.'], ['lock_note', clean(b.lock_note, 200)],
      ['opens_at', /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(b.opens_at || '') ? b.opens_at : '']].map(upsert));
    return back('/admin', 'lock screen saved.');
  }
  if (p === '/admin/waitlist/send') {
    const res = await orders.sendEarlyAccess(b.who !== 'all');
    if (!res.total) return back('/admin', 'nobody to send to.');
    if (res.error) return back('/admin', `sent to ${res.sent} of ${res.total}, then stopped: ${!config.resendKey ? 'email delivery is not set up yet (no RESEND_API_KEY)' : res.error}. nobody else was marked as emailed.`);
    return back('/admin', `password emailed to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}.${res.more ? ' there are more on the list: press send again for the next batch.' : ''}`);
  }
  if (/^\/admin\/waitlist\/\d+\/delete$/.test(p)) { await q.run('DELETE FROM waitlist WHERE id = ?', [id]); return back('/admin/waitlist', 'removed.'); }
  if (/^\/admin\/orders\/\d+$/.test(p)) {
    const o = await orders.setStatus(id, b.status, b.tracking);
    if (!o) return r.text(400, 'bad request');
    return back(p, o.error || `order is now ${o.status}.`);
  }
  if (/^\/admin\/products\/\d+\/images\/delete$/.test(p)) {
    const pr = (await store.catalog()).find((x) => x.id === id);
    const file = String(b.file || '').split('/').pop();
    if (pr && file) await store.deletePhoto(pr.slug, file);
    return back(`/admin/products/${id}`, 'photo deleted.');
  }
  if (/^\/admin\/products\/\d+$/.test(p)) {
    const pr = (await store.catalog()).find((x) => x.id === id); if (!pr) return r.text(404, 'not found');
    const multi = (v, n) => String(v ?? '').replace(/\r/g, '').slice(0, n).trim();
    const stmts = [['UPDATE products SET name=?, price=?, blurb=?, description=?, details=?, care=?, size_guide=?, active=?, archived=? WHERE id=?',
      [clean(b.name, 80) || pr.name, toMinor(b.price), clean(b.blurb, 160), multi(b.description, 2000), multi(b.details, 1000), multi(b.care, 1000), multi(b.size_guide, 1000), b.active ? 1 : 0, b.archived ? 1 : 0, pr.id]]];
    for (const v of pr.variants) { const n = Math.floor(Number(b[`stock_${v.id}`])); if (Number.isFinite(n) && n >= 0) stmts.push(['UPDATE variants SET stock = ? WHERE id = ?', [n, v.id]]); }
    await q.batch(stmts);
    return back(p, 'saved.');
  }
  if (/^\/admin\/emails\/\d+\/resend$/.test(p)) {
    const res = await mail.resend(id);
    return back('/admin/emails', !res ? 'that one cannot be re-sent from here.' : res.ok ? 'sent.' : `not sent: ${res.error}`);
  }
  if (p === '/admin/settings') {
    await q.batch([['announcement', clean(b.announcement, 120)], ['shipping_fee', toMinor(b.shipping_fee)], ['free_shipping_over', toMinor(b.free_shipping_over)],
      ['cod_fee', toMinor(b.cod_fee)], ['countries', clean(b.countries, 300) || 'Saudi Arabia'],
      ['owner_email', isEmail(clean(b.owner_email, 254)) ? clean(b.owner_email, 254) : '']].map(upsert));
    return back('/admin/settings', 'saved.');
  }
  return r.text(404, 'not found');
}
const upsert = ([k, v]) => ['INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(v)]];

function csv(r, name, rows) {
  // a leading ' neutralises spreadsheet formula injection from customer-typed fields
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  return r.send(200, '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n'), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="y-studios-${name}.csv"` });
}

async function handle(request, platform) {
  try { return await route(request, platform); } catch (e) {
    if (e instanceof TooLarge) return new Response('too large', { status: 413 });
    console.error(e);
    return new Response('something broke on our side. try again.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

module.exports = { handle };
