'use strict';
const config = require('../config');
const { html, raw, money } = require('../util');
const { setting } = require('../db');
const payments = require('../payments');

const ASSET_V = '1';

// ---------- shared ----------
// Gallery mode: pieces are shown, not sold. Prices appear only if the owner turned them on.
const isGallery = () => setting('mode') === 'gallery';
const showPrice = () => !isGallery() || setting('gallery_prices') === '1';
function page({ title, description, body, cart, bodyClass = '', bare = false, preview = false, noindex = false, path = '/' }) {
  const t = title ? `${title} · y-studios` : 'y-studios · be delusional.';
  const d = description || 'y-studios. everyday objects in small batches, packed by hand in jeddah. be delusional.';
  const announcement = setting('announcement');
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t}</title>
<meta name="description" content="${d}">
${noindex ? raw('<meta name="robots" content="noindex">') : ''}
<meta property="og:title" content="${t}"><meta property="og:description" content="${d}">
<meta property="og:image" content="${config.siteUrl}/img/og.png"><meta property="og:type" content="website">
<meta name="theme-color" content="#F1E8D8">
<link rel="canonical" href="${config.siteUrl}${path}">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/delusional.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/site.css?v=${ASSET_V}">
<script src="/js/site.js?v=${ASSET_V}" defer></script>
</head>
<body class="${bodyClass}">
<a class="skip" href="#main">skip to content</a>
${preview ? html`<div class="preview-bar">shop is locked. you are seeing it because you are signed in as admin. <a href="/admin">admin</a></div>` : ''}
${bare ? '' : html`
${announcement && !isGallery() ? html`<p class="announce">${announcement}</p>` : ''}
<header class="head">
  <nav class="head-nav" aria-label="main"><a href="/#shop">${isGallery() ? 'objects' : 'shop'}</a>${isGallery() ? html`<a href="/archive">archive</a>` : ''}<a href="/pages/about">about</a></nav>
  <a class="wordmark" href="/" aria-label="y-studios home">y-studios</a>
  <div class="head-end">${isGallery() ? '' : html`<a class="bag-link" href="/cart" data-open-bag>bag <span class="bag-count" data-bag-count>${cart ? cart.count : 0}</span></a>`}</div>
</header>`}
<main id="main">${body}</main>
${bare ? '' : footer()}
${bare || isGallery() ? '' : html`<aside class="drawer" id="bag" aria-label="your bag" hidden><div class="drawer-scrim" data-close-bag></div>
<div class="drawer-panel" role="dialog" aria-modal="true" aria-labelledby="bag-title" tabindex="-1">
<div class="drawer-head"><h2 id="bag-title" class="label">your bag</h2><button class="link" type="button" data-close-bag>close</button></div>
<div class="drawer-body" data-bag-body>${cart ? cartLines(cart, true) : ''}</div></div></aside>`}
</body></html>`;
}

function footer() {
  return html`<footer class="foot">
  <div class="foot-news">
    <h2 class="display">get the next drop first.</h2>
    ${signupForm('footer', 'join')}
  </div>
  <nav class="foot-links" aria-label="footer">
    <a href="/pages/shipping">shipping</a><a href="/pages/returns">returns</a><a href="/pages/contact">contact</a>
    <a href="/pages/privacy">privacy</a><a href="/pages/terms">terms</a>
    ${config.brand.instagram ? html`<a href="${config.brand.instagram}" rel="noopener">instagram</a>` : ''}
  </nav>
  <p class="foot-mark"><span class="display">be delusional.</span><span class="muted">© ${new Date().getFullYear()} y-studios · jeddah</span></p>
</footer>`;
}

function signupForm(source, cta = 'join the list', extra = '') {
  return html`<form class="signup" method="post" action="/waitlist" data-signup>
  <input type="hidden" name="source" value="${source}">
  <input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
  ${extra}<label class="sr" for="email-${source}">email address</label>
  <input id="email-${source}" type="email" name="email" placeholder="your email" autocomplete="email" required>
  <button type="submit">${cta}</button>
  <p class="form-msg" data-msg role="status" aria-live="polite"></p>
</form>`;
}

// Branded stand-in until real photos are uploaded (echoes the story template's "your photo here").
function media(src, alt, { eager = false, n = 1 } = {}) {
  if (src) return html`<img src="${src}" alt="${alt}" loading="${eager ? 'eager' : 'lazy'}" decoding="async">`;
  return html`<div class="ph ph-${n}" role="img" aria-label="${alt}: photo coming soon"><span class="display">photo soon</span></div>`;
}

// ---------- locked ----------
// Opening time is stored as Riyadh wall-clock time (UTC+3, no daylight saving).
function opening() {
  const v = setting('opens_at');
  const d = v ? new Date(`${v}:00+03:00`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.getTime() < Date.now()) return null;
  const text = d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Riyadh' }).toLowerCase();
  return { iso: d.toISOString(), text: `${text} · riyadh time` };
}
const lockLinks = () => html`<nav class="lock-links" aria-label="help"><a href="/pages/contact">contact</a><a href="/pages/privacy">privacy</a>${config.brand.instagram ? html`<a href="${config.brand.instagram}" rel="noopener">instagram</a>` : ''}</nav>`;

function locked({ error, joined, next = '/' }) {
  const when = opening();
  const body = html`<section class="lock">
  <p class="wordmark lock-mark">y-studios</p>
  <div class="lock-core">
    <h1 class="display lock-title">${setting('lock_headline')}</h1>
    ${when ? html`<p class="label lock-when">opens <time datetime="${when.iso}">${when.text}</time><span class="lock-count" data-countdown="${when.iso}" aria-hidden="true"></span></p>` : ''}
    <p class="lock-note">${setting('lock_note')}</p>
    ${joined ? html`<p class="lock-ok" role="status">you are on the list. watch your inbox.</p>` : signupForm('lock')}
  </div>
  <details class="lock-pass" ${error ? raw('open') : ''}>
    <summary>have the password?</summary>
    <form method="post" action="/unlock">
      <input type="hidden" name="next" value="${next}">
      <label class="sr" for="pw">password</label>
      <input id="pw" type="password" name="password" placeholder="password" autocomplete="off" required ${error ? raw('aria-invalid="true" autofocus') : ''}>
      <button type="submit">enter</button>
      ${error ? html`<p class="form-msg err" role="alert">${error}</p>` : ''}
    </form>
  </details>
  <p class="lock-tag display">be delusional.</p>
  ${lockLinks()}
</section>`;
  return page({ title: 'closed', body, bare: true, bodyClass: 'is-lock', noindex: true });
}

// ---------- home ----------
function productCard(p, i) {
  return html`<a class="card" href="/products/${p.slug}">
  <div class="card-media">${media(p.images[0], p.name, { eager: i < 3, n: i + 1 })}${p.archived ? html`<span class="badge">archive</span>` : p.soldOut && !isGallery() ? html`<span class="badge">sold out</span>` : ''}</div>
  <div class="card-meta"><h3 class="display">${p.name}</h3>${showPrice() && !p.archived ? html`<span class="${p.soldOut ? 'muted' : ''}">${money(p.price)}</span>` : ''}</div>
</a>`;
}

function home({ products, cart, preview }) {
  const body = html`
<section class="hero">
  <div class="hero-text">
    <p class="label">batch 001 · jeddah</p>
    <h1 class="display">be delusional.</h1>
    <p class="hero-sub">everyday objects with something to say. made in small batches, packed by hand.</p>
    <a class="btn" href="#shop">${isGallery() ? 'see the batch' : 'shop the batch'}</a>
  </div>
</section>
<section class="shop" id="shop" aria-labelledby="shop-title">
  <div class="sec-head"><h2 id="shop-title" class="label">batch 001</h2><span class="label muted">${products.length} objects</span></div>
  <div class="grid">${products.map(productCard)}</div>
</section>
<section class="story">
  <p class="label">where it came from</p>
  <p class="display story-line">i painted “100% delusional” on a pink canvas. i liked the letters too much to leave them on a wall.</p>
  <a class="link" href="/pages/about">read the story</a>
</section>
<ul class="promises">
  <li><b class="label">small batches</b><span>when it is gone, it is gone.</span></li>
  <li><b class="label">packed by hand</b><span>in jeddah, by the person who made the brand.</span></li>
  ${isGallery() ? html`<li><b class="label">not for sale yet</b><span>join the list to hear when it drops.</span></li>` : html`<li><b class="label">pay on delivery</b><span>cash on delivery across saudi.</span></li>`}
</ul>`;
  return page({ body, cart, preview, path: '/' });
}

// ---------- product ----------
function lines(text) { return String(text || '').split('\n').map((s) => s.trim()).filter(Boolean); }

function sizeGuide(p) {
  const rows = lines(p.size_guide).map((r) => r.split('|').map((c) => c.trim()));
  if (rows.length < 2) return '';
  return html`<dialog class="modal" id="size-guide" aria-labelledby="sg-title">
  <div class="modal-head"><h2 id="sg-title" class="label">size guide · ${p.name}</h2><form method="dialog"><button class="link">close</button></form></div>
  <table class="sizes"><thead><tr>${rows[0].map((c) => html`<th scope="col">${c}</th>`)}</tr></thead>
  <tbody>${rows.slice(1).map((r) => html`<tr>${r.map((c, i) => i === 0 ? html`<th scope="row">${c}</th>` : html`<td>${c}</td>`)}</tr>`)}</tbody></table>
  <p class="muted small">measured flat. between sizes? take the bigger one.</p>
</dialog>`;
}

function product({ p, cart, preview, others }) {
  const single = p.variants.length === 1;
  const firstAvailable = p.variants.find((v) => v.stock > 0);
  const gallery = p.images.length ? p.images : [null, null, null];
  const guide = sizeGuide(p);
  const body = html`
<article class="pdp">
  <div class="pdp-gallery" data-gallery>${gallery.map((src, i) => html`<div class="pdp-shot">${media(src, `${p.name}, photo ${i + 1}`, { eager: i === 0, n: i + 1 })}</div>`)}</div>
  <div class="pdp-info">
    <nav class="crumb label" aria-label="breadcrumb">${p.archived ? html`<a href="/archive">archive</a>` : html`<a href="/#shop">${isGallery() ? 'objects' : 'shop'}</a>`} / <span>${p.name}</span></nav>
    <h1 class="display">${p.name}</h1>
    ${showPrice() && !p.archived ? html`<p class="pdp-price">${money(p.price)}</p>` : ''}
    <p class="pdp-blurb">${p.blurb}</p>
    ${p.archived ? html`
      <p class="soldout label">archive piece · not for sale</p>` : isGallery() ? html`
      <p class="soldout label">not for sale yet</p>
      <p class="muted">leave your email. you will hear first when it drops.</p>
      ${signupForm(`drop:${p.slug}`, 'tell me')}` : p.soldOut ? html`
      <p class="soldout label">sold out</p>
      <p class="muted">leave your email. we will tell you if it comes back.</p>
      ${signupForm(`restock:${p.slug}`, 'notify me')}` : html`
    <form class="buy" method="post" action="/cart/add" data-add>
      ${single ? html`<input type="hidden" name="variant" value="${p.variants[0].id}">` : html`
      <fieldset class="sizes-pick">
        <legend class="label">size ${guide ? html`<button class="link" type="button" data-open-modal="size-guide">size guide</button>` : ''}</legend>
        <div class="chips">${p.variants.map((v) => html`<label class="chip ${v.stock <= 0 ? 'is-out' : ''}">
          <input type="radio" name="variant" value="${v.id}" ${v.stock <= 0 ? raw('disabled') : ''} ${firstAvailable && v.id === firstAvailable.id ? raw('checked') : ''} required>
          <span>${v.label}</span><span class="sr">${v.stock <= 0 ? ' sold out' : ''}</span></label>`)}</div>
      </fieldset>`}
      <button class="btn btn-full" type="submit">add to bag · ${money(p.price)}</button>
      <p class="form-msg" data-msg role="status" aria-live="polite"></p>
      ${p.stock <= 5 ? html`<p class="low label">only ${p.stock} left</p>` : ''}
    </form>
    ${p.variants.some((v) => v.stock <= 0) ? html`<details class="notify"><summary>your size sold out?</summary>
      ${signupForm(`restock:${p.slug}`, 'notify me', html`<label class="sr" for="rs-size">size</label><select id="rs-size" name="size">${p.variants.filter((v) => v.stock <= 0).map((v) => html`<option>${v.label}</option>`)}</select>`)}</details>` : ''}`}
    <ul class="pdp-notes" ${isGallery() ? raw('hidden') : ''}>
      <li>cash on delivery across saudi</li>
      <li>${Number(setting('free_shipping_over')) > 0 ? `free shipping over ${money(Number(setting('free_shipping_over')))}` : `shipping ${money(Number(setting('shipping_fee')))}`}</li>
    </ul>
    <div class="acc">
      <details open><summary>about it</summary><p>${p.description}</p></details>
      ${lines(p.details).length ? html`<details><summary>details</summary><ul>${lines(p.details).map((l) => html`<li>${l}</li>`)}</ul></details>` : ''}
      ${lines(p.care).length ? html`<details><summary>care</summary><ul>${lines(p.care).map((l) => html`<li>${l}</li>`)}</ul></details>` : ''}
      <details ${isGallery() ? raw('hidden') : ''}><summary>shipping & returns</summary><p>orders leave the studio within 1 to 3 working days. unworn, unused pieces can come back within 7 days. <a href="/pages/shipping">shipping</a> · <a href="/pages/returns">returns</a></p></details>
    </div>
  </div>
</article>
${guide}
${others.length ? html`<section class="shop more"><div class="sec-head"><h2 class="label">${p.archived ? 'also in the archive' : 'also in batch 001'}</h2></div><div class="grid">${others.map(productCard)}</div></section>` : ''}
${p.soldOut || isGallery() || p.archived ? '' : html`<div class="sticky-buy" data-sticky><span><b class="display">${p.name}</b> ${money(p.price)}</span><a class="btn" href="#main" data-sticky-add>add to bag</a></div>`}`;
  return page({ title: p.name, description: p.blurb, body, cart, preview, path: `/products/${p.slug}` });
}

// ---------- archive (gallery mode only) ----------
function archive({ products, cart, preview }) {
  return page({ title: 'archive', cart, preview, path: '/archive', body: html`<section class="shop archive" aria-labelledby="arc-title">
  <h1 id="arc-title" class="display page-title">archive</h1>
  <p class="lead archive-lead">pieces made along the way. shown, not sold.</p>
  ${products.length ? html`<div class="grid">${products.map(productCard)}</div>` : html`<p class="muted">nothing in the archive yet.</p>`}
</section>` });
}

// ---------- cart ----------
function cartLines(cart, inDrawer = false) {
  if (!cart.lines.length) return html`<div class="empty"><p class="display">your bag is empty.</p><a class="btn" href="/#shop" ${inDrawer ? raw('data-close-bag') : ''}>shop the batch</a></div>`;
  const pct = cart.freeOver > 0 ? Math.min(100, Math.round((cart.subtotal / cart.freeOver) * 100)) : 0;
  return html`
${cart.freeOver > 0 ? html`<div class="ship-meter"><p class="small">${cart.toFree > 0 ? html`${money(cart.toFree)} away from free shipping` : 'you have free shipping.'}</p>
<progress max="100" value="${pct}">${pct}%</progress></div>` : ''}
<ul class="lines">${cart.lines.map((l) => html`<li class="line">
  <a class="line-media" href="/products/${l.slug}">${media(l.image, l.name)}</a>
  <div class="line-main">
    <a class="display" href="/products/${l.slug}">${l.name}</a>
    ${l.variant !== 'one size' ? html`<span class="muted small">size ${l.variant}</span>` : ''}
    <form class="qty" method="post" action="/cart/update" data-qty>
      <input type="hidden" name="variant" value="${l.variantId}">
      <button name="qty" value="${l.qty - 1}" aria-label="decrease quantity of ${l.name}">−</button>
      <span aria-label="quantity">${l.qty}</span>
      <button name="qty" value="${l.qty + 1}" aria-label="increase quantity of ${l.name}" ${l.qty >= l.stock || l.qty >= 10 ? raw('disabled') : ''}>+</button>
      <button class="link remove" name="qty" value="0">remove</button>
    </form>
  </div>
  <span class="line-price">${money(l.price * l.qty)}</span>
</li>`)}</ul>
<div class="cart-foot">
  <p class="row"><span>subtotal</span><b>${money(cart.subtotal)}</b></p>
  <p class="muted small">shipping ${cart.shipping ? money(cart.shipping) : 'free'}. calculated again at checkout.</p>
  <a class="btn btn-full" href="/checkout">checkout</a>
</div>`;
}

function cartPage({ cart, preview }) {
  return page({ title: 'bag', noindex: true, cart, preview, path: '/cart',
    body: html`<section class="narrow"><h1 class="display page-title">your bag</h1><div data-bag-body>${cartLines(cart)}</div></section>` });
}

// ---------- checkout ----------
function field(name, label, f, errors, attrs = '', opt = false) {
  const err = errors[name];
  return html`<div class="field ${err ? 'has-err' : ''}"><label for="f-${name}">${label}${opt ? html` <span class="muted">(optional)</span>` : ''}</label>
<input id="f-${name}" name="${name}" value="${f[name] || ''}" ${raw(attrs)} ${opt ? '' : raw('required')} ${err ? raw(`aria-invalid="true" aria-describedby="e-${name}"`) : ''}>
${err ? html`<p class="err" id="e-${name}">${err}</p>` : ''}</div>`;
}

function summary(cart) {
  return html`<ul class="lines compact">${cart.lines.map((l) => html`<li class="line">
  <div class="line-media">${media(l.image, l.name)}<span class="line-qty">${l.qty}</span></div>
  <div class="line-main"><span class="display">${l.name}</span>${l.variant !== 'one size' ? html`<span class="muted small">size ${l.variant}</span>` : ''}</div>
  <span class="line-price">${money(l.price * l.qty)}</span></li>`)}</ul>
<div class="totals">
  <p class="row"><span>subtotal</span><span>${money(cart.subtotal)}</span></p>
  <p class="row"><span>shipping</span><span>${cart.shipping ? money(cart.shipping) : 'free'}</span></p>
  ${cart.codFee ? html`<p class="row"><span>cash on delivery fee</span><span>${money(cart.codFee)}</span></p>` : ''}
  <p class="row total"><span>total</span><b>${money(cart.total)}</b></p>
</div>`;
}

function checkout({ cart, fields: f = {}, errors = {}, formError, preview }) {
  const countries = setting('countries').split(',').map((s) => s.trim()).filter(Boolean);
  const methods = payments.methods();
  const chosen = f.payment || methods.find((m) => m.enabled).id;
  const body = html`<div class="checkout">
<form class="co-form" method="post" action="/checkout" novalidate data-checkout>
  <h1 class="display page-title">checkout</h1>
  ${formError ? html`<p class="alert" role="alert">${formError}</p>` : ''}
  ${Object.keys(errors).length ? html`<p class="alert" role="alert">a few things need fixing below.</p>` : ''}
  <fieldset><legend class="label">1 · contact</legend>
    ${field('email', 'email', f, errors, 'type="email" autocomplete="email" inputmode="email"')}
    ${field('phone', 'phone', f, errors, 'type="tel" autocomplete="tel" inputmode="tel" placeholder="05x xxx xxxx"')}
    <label class="check"><input type="checkbox" name="subscribe" ${f.subscribe ? raw('checked') : ''}> <span>email me about new drops</span></label>
  </fieldset>
  <fieldset><legend class="label">2 · delivery</legend>
    ${field('name', 'full name', f, errors, 'autocomplete="name" dir="auto"')}
    <div class="field ${errors.country ? 'has-err' : ''}"><label for="f-country">country</label>
      <select id="f-country" name="country" autocomplete="country-name">${countries.map((c) => html`<option ${f.country === c ? raw('selected') : ''}>${c}</option>`)}</select>
      ${errors.country ? html`<p class="err">${errors.country}</p>` : ''}</div>
    <div class="pair">${field('city', 'city', f, errors, 'autocomplete="address-level2" dir="auto"')}${field('district', 'district', f, errors, 'autocomplete="address-level3" dir="auto"', true)}</div>
    ${field('line1', 'street, building, apartment', f, errors, 'autocomplete="street-address" dir="auto"')}
    ${field('postal', 'postal code', f, errors, 'autocomplete="postal-code" inputmode="numeric"', true)}
    ${field('note', 'note for delivery', f, errors, 'dir="auto"', true)}
  </fieldset>
  <fieldset><legend class="label">3 · payment</legend>
    <div class="pay">${methods.map((m) => html`<label class="pay-opt ${m.enabled ? '' : 'is-off'}">
      <input type="radio" name="payment" value="${m.id}" ${m.enabled ? '' : raw('disabled')} ${chosen === m.id && m.enabled ? raw('checked') : ''} required>
      <span><b>${m.label}</b><span class="muted small">${m.hint}</span></span></label>`)}</div>
    ${errors.payment ? html`<p class="err">${errors.payment}</p>` : ''}
  </fieldset>
  <button class="btn btn-full" type="submit" data-submit>place order · ${money(cart.total)}</button>
  <p class="muted small center">by ordering you agree to the <a href="/pages/terms">terms</a> and <a href="/pages/returns">returns policy</a>.</p>
</form>
<aside class="co-summary" aria-label="order summary"><h2 class="label">your order</h2>${summary(cart)}</aside>
</div>`;
  return page({ title: 'checkout', noindex: true, body, cart, preview, bodyClass: 'is-checkout', path: '/checkout' });
}

// ---------- order confirmation ----------
function order({ o, fresh }) {
  const a = o.address;
  const steps = ['new', 'confirmed', 'shipped', 'delivered'];
  const at = steps.indexOf(o.status);
  const cartLike = { lines: o.items.map((i) => ({ ...i, image: null })), subtotal: o.subtotal, shipping: o.shipping, codFee: o.cod_fee, total: o.total };
  const body = html`<section class="narrow order">
  <p class="label">order ${o.number}</p>
  <h1 class="display page-title">${o.status === 'cancelled' ? 'order cancelled.' : fresh ? `thank you, ${o.name.split(' ')[0].toLowerCase()}.` : 'your order.'}</h1>
  ${o.status === 'cancelled' ? html`<p>this order was cancelled. questions? <a href="/pages/contact">get in touch</a>.</p>` : html`
  <p class="lead">${o.payment_method === 'card' && o.payment_status !== 'paid' ? 'we are waiting for your payment to be confirmed.' : html`we got it. a summary is on its way to <b>${o.email}</b>.`}
  ${o.payment_method === 'cod' && o.status !== 'delivered' ? html` have <b>${money(o.total)}</b> ready for the courier.` : ''}</p>
  <ol class="track">${steps.map((s, i) => html`<li class="${i <= at ? 'done' : ''}" ${i === at ? raw('aria-current="step"') : ''}>${s === 'new' ? 'received' : s}</li>`)}</ol>
  ${o.tracking ? html`<p><span class="label">tracking</span><br>${o.tracking}</p>` : ''}`}
  ${summary(cartLike)}
  <div class="order-meta">
    <p><span class="label">delivering to</span><br>${o.name}<br>${a.line1}<br>${a.district ? html`${a.district}<br>` : ''}${a.city} ${a.postal}<br>${a.country}<br>${o.phone}</p>
    <p><span class="label">payment</span><br>${o.payment_method === 'cod' ? 'cash on delivery' : `card · ${o.payment_status}`}</p>
  </div>
  <a class="btn" href="/">back to the shop</a>
</section>`;
  return page({ title: `order ${o.number}`, noindex: true, body, cart: { count: 0, lines: [] }, path: `/order/${o.token}` });
}

// ---------- static pages ----------
const PAGES = {
  about: { title: 'about', body: () => html`
    <p class="lead">y-studios makes everyday objects with something to say.</p>
    <p>it started with a painting. i painted the words “100% delusional” in black brush lettering on a pink canvas, and i liked the letters too much to leave them on a wall. they became the typeface. the typeface spells the name.</p>
    <p>everything is made in small batches and packed by hand in jeddah. when a batch is gone, it is gone.</p>
    <p class="display big">be delusional.</p>` },
  shipping: { title: 'shipping', body: () => html`
    <p>we ship within saudi arabia. orders leave the studio within 1 to 3 working days and usually arrive 2 to 5 working days after that.</p>
    <p>shipping is ${money(Number(setting('shipping_fee')))}${Number(setting('free_shipping_over')) > 0 ? `, and free on orders over ${money(Number(setting('free_shipping_over')))}` : ''}.</p>
    <p>you can pay cash on delivery. the courier will call the phone number on your order before delivering, so make sure it is one you answer.</p>` },
  returns: { title: 'returns', body: () => html`
    <p>if it is not right, tell us within 7 days of delivery. unworn, unwashed, unused pieces in their original packaging can be returned or exchanged.</p>
    <p>to start a return, email us with your order number. return shipping is on you unless the piece arrived damaged or wrong, in which case we fix it at our cost.</p>
    <p>refunds go back the way you paid. cash on delivery orders are refunded by bank transfer.</p>` },
  contact: { title: 'contact', body: () => html`
    <p class="lead">questions, problems, ideas.</p>
    <p>${setting('owner_email') ? html`email <a href="mailto:${setting('owner_email')}">${setting('owner_email')}</a>. ` : ''}${config.brand.instagram ? html`or message us on <a href="${config.brand.instagram}" rel="noopener">instagram</a>. ` : ''}we answer within a day or two.</p>
    <p>already ordered? include your order number.</p>` },
  privacy: { title: 'privacy', body: () => html`
    <p>we collect only what we need to get your order to you: your name, email, phone number and delivery address. if you join the list, we keep your email to tell you about drops.</p>
    <p>we share your details with the courier delivering your order and with the services that send our emails and process payments. we do not sell your data and we do not use advertising trackers on this site.</p>
    <p>this site uses a few cookies that are strictly necessary: one to remember your bag and one to remember that you entered the shop password. nothing else.</p>
    <p>want your data removed or corrected? email us and we will do it.</p>` },
  terms: { title: 'terms', body: () => html`
    <p>by ordering from y-studios you agree to the following.</p>
    <p>prices are in saudi riyals. an order is confirmed when you receive the confirmation email. we may cancel an order if a piece turns out to be unavailable or the delivery details cannot be verified, and we will tell you if we do.</p>
    <p>pieces are made in small batches, so small differences between them are normal and not a defect.</p>
    <p>returns are covered by the <a href="/pages/returns">returns policy</a>. these terms are governed by the laws of the kingdom of saudi arabia.</p>` },
};
function staticPage({ slug, cart, preview, bare = false }) {
  const pg = PAGES[slug];
  if (!pg) return null;
  if (bare) return page({ title: pg.title, bare: true, bodyClass: 'is-lock', noindex: true, body: html`<section class="narrow prose lock-page"><a class="wordmark lock-mark" href="/">y-studios</a><h1 class="display page-title">${pg.title}</h1>${pg.body()}<p><a href="/">← back</a></p></section>` });
  return page({ title: pg.title, cart, preview, path: `/pages/${slug}`, body: html`<section class="narrow prose"><h1 class="display page-title">${pg.title}</h1>${pg.body()}</section>` });
}

function message({ title, text, cart, status }) {
  return page({ title, cart, noindex: true, body: html`<section class="narrow center msg"><h1 class="display page-title">${title}</h1><p>${text}</p><a class="btn" href="/">back to the shop</a></section>` });
}

// bare, lock-styled notice (used when the visitor may not be allowed into the shop)
function notice({ title, text }) {
  return page({ title, bare: true, bodyClass: 'is-lock', noindex: true, body: html`<section class="lock"><a class="wordmark lock-mark" href="/">y-studios</a>
<div class="lock-core"><h1 class="display lock-title">${title}</h1><p class="lock-note">${text}</p></div><p class="lock-tag display">be delusional.</p></section>` });
}

module.exports = { archive, notice, page, locked, home, product, cartPage, cartLines, checkout, order, staticPage, message, PAGES };
