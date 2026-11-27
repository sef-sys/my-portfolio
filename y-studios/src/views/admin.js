'use strict';
const config = require('../config');
const { html, raw, money, fmtDate } = require('../util');

function shell({ title, body, active = '', flash, bare = false }) {
  const nav = [['', 'overview'], ['orders', 'orders'], ['waitlist', 'waitlist'], ['products', 'products'], ['emails', 'emails'], ['settings', 'settings']];
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · y-studios admin</title><meta name="robots" content="noindex,nofollow">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/site.css?v=1"><link rel="stylesheet" href="/css/admin.css?v=1"><script src="/js/admin.js?v=1" defer></script></head>
<body class="admin">
${bare ? '' : html`<header class="a-head"><a class="wordmark" href="/admin">y-studios</a>
<nav aria-label="admin">${nav.map(([p, l]) => html`<a href="/admin${p ? `/${p}` : ''}" ${active === p ? raw('aria-current="page"') : ''}>${l}</a>`)}</nav>
<div class="a-end"><a href="/" target="_blank" rel="noopener">view shop ↗</a><form method="post" action="/admin/logout"><button class="link">sign out</button></form></div></header>`}
<main class="a-main">${flash ? html`<p class="alert ok" role="status">${flash}</p>` : ''}${body}</main></body></html>`;
}

function login({ error }) {
  return shell({ title: 'sign in', bare: true, body: html`<form class="a-login" method="post" action="/admin/login">
  <p class="wordmark">y-studios</p><h1 class="label">admin</h1>
  <label class="sr" for="pw">password</label><input id="pw" type="password" name="password" placeholder="admin password" autocomplete="current-password" required autofocus>
  <button class="btn btn-full">sign in</button>${error ? html`<p class="err" role="alert">${error}</p>` : ''}</form>` });
}

const pill = (s) => html`<span class="pill pill-${s}">${s}</span>`;

function orderRows(orders) {
  if (!orders.length) return html`<p class="muted">no orders yet.</p>`;
  return html`<div class="tablewrap"><table class="a-table"><thead><tr><th>order</th><th>date</th><th>customer</th><th>items</th><th>total</th><th>payment</th><th>status</th></tr></thead><tbody>
${orders.map((o) => html`<tr><td><a href="/admin/orders/${o.id}"><b>${o.number}</b></a></td><td>${fmtDate(o.created_at)}</td><td>${o.name}<br><span class="muted">${o.address.city}</span></td>
<td>${o.items.map((i) => `${i.qty}× ${i.name}${i.variant !== 'one size' ? ` (${i.variant})` : ''}`).join(', ')}</td><td>${money(o.total)}</td><td>${o.payment_method} · ${o.payment_status}</td><td>${pill(o.status)}</td></tr>`)}
</tbody></table></div>`;
}

function overview({ s, stats, orders, flash, warnings }) {
  const locked = s.locked === '1';
  return shell({ title: 'overview', flash, body: html`
${warnings.map((w) => html`<p class="alert">${w}</p>`)}
<section class="a-status ${locked ? 'is-locked' : 'is-open'}">
  <div><p class="label">the shop is</p><p class="display a-state">${locked ? 'closed.' : 'open.'}</p>
  <p class="muted">${locked ? 'visitors see the waitlist page. only people with the password get in.' : s.mode === 'gallery' ? 'anyone can browse. nothing is for sale while it is a gallery.' : 'anyone can browse and order.'}</p></div>
  <form method="post" action="/admin/lock"><input type="hidden" name="locked" value="${locked ? '0' : '1'}">
  <button class="btn ${locked ? '' : 'btn-danger'}">${locked ? 'open the shop' : 'close the shop'}</button></form>
</section>
<section class="a-status a-mode">
  <div><p class="label">the site is a</p><p class="display a-state">${s.mode === 'gallery' ? 'gallery.' : 'shop.'}</p>
  <p class="muted">${s.mode === 'gallery' ? 'pieces are on display. no bag, no checkout. the archive is showing.' : 'people can add to the bag and order. the archive is hidden.'}</p>
  ${s.mode === 'gallery' ? html`<form method="post" action="/admin/gallery-prices" class="a-inline"><label class="check"><input type="checkbox" name="show" ${s.gallery_prices === '1' ? raw('checked') : ''} data-autosubmit> <span>show prices in the gallery</span></label><noscript><button class="link">save</button></noscript></form>` : ''}</div>
  <form method="post" action="/admin/mode"><input type="hidden" name="mode" value="${s.mode === 'gallery' ? 'shop' : 'gallery'}">
  <button class="btn">${s.mode === 'gallery' ? 'switch to shop' : 'switch to gallery'}</button></form>
</section>
<div class="a-stats">
  <p><span class="label">orders</span><b>${stats.orders}</b></p><p><span class="label">revenue</span><b>${money(stats.revenue)}</b></p>
  <p><span class="label">to ship</span><b>${stats.toShip}</b></p><p><span class="label">waitlist</span><b>${stats.waitlist}</b></p>
</div>
<div class="a-cols">
<section class="a-card"><h2 class="label">lock screen</h2>
<form method="post" action="/admin/lock-settings" class="a-form">
  <label>shop password<input name="store_password" value="${s.store_password}" required minlength="4" autocomplete="off"></label>
  <label>headline<input name="lock_headline" value="${s.lock_headline}" required></label>
  <label>line under it<input name="lock_note" value="${s.lock_note}"></label>
  <label>opening date and time, riyadh time (optional)<input type="datetime-local" name="opens_at" value="${s.opens_at || ''}"></label>
  <p class="muted small">the date only shows a countdown on the lock screen. the shop still opens when you press the button.</p>
  <button class="btn">save</button>
  <p class="muted small">changing the password signs out everyone who entered the old one.</p>
</form></section>
<section class="a-card"><h2 class="label">early access</h2>
<p>email the current password (<b>${s.store_password}</b>) to the waitlist. ${stats.waitlistNew} of ${stats.waitlist} have not received one yet.</p>
<form method="post" action="/admin/waitlist/send" class="a-form" data-confirm="send the password email now?">
  <label class="check"><input type="radio" name="who" value="new" checked> <span>only people who have not been emailed yet (${stats.waitlistNew})</span></label>
  <label class="check"><input type="radio" name="who" value="all"> <span>everyone on the list (${stats.waitlist})</span></label>
  <button class="btn" ${stats.waitlist ? '' : raw('disabled')}>send password to the list</button>
</form></section>
</div>
<section><div class="sec-head"><h2 class="label">latest orders</h2><a class="link" href="/admin/orders">all orders</a></div>${orderRows(orders.slice(0, 8))}</section>` });
}

function orders({ orders, flash }) {
  return shell({ title: 'orders', active: 'orders', flash, body: html`<div class="sec-head"><h1 class="label">orders (${orders.length})</h1><a class="link" href="/admin/orders.csv">export csv</a></div>${orderRows(orders)}` });
}

function order({ o, statuses, flash }) {
  const a = o.address;
  return shell({ title: o.number, active: 'orders', flash, body: html`
<p><a class="link" href="/admin/orders">← orders</a></p>
<div class="sec-head"><h1 class="display a-state">${o.number}</h1>${pill(o.status)}</div>
<p class="muted">${fmtDate(o.created_at)} · ${o.payment_method} · payment ${o.payment_status}</p>
<div class="a-cols">
<section class="a-card"><h2 class="label">items</h2>
<table class="a-table"><tbody>${o.items.map((i) => html`<tr><td>${i.qty}×</td><td>${i.name}${i.variant !== 'one size' ? ` / ${i.variant}` : ''}</td><td class="num">${money(i.price * i.qty)}</td></tr>`)}
<tr><td></td><td>subtotal</td><td class="num">${money(o.subtotal)}</td></tr><tr><td></td><td>shipping</td><td class="num">${money(o.shipping)}</td></tr>
${o.cod_fee ? html`<tr><td></td><td>cod fee</td><td class="num">${money(o.cod_fee)}</td></tr>` : ''}
<tr><td></td><td><b>total${o.payment_method === 'cod' ? ' to collect' : ''}</b></td><td class="num"><b>${money(o.total)}</b></td></tr></tbody></table>
${o.note ? html`<p><span class="label">customer note</span><br>${o.note}</p>` : ''}</section>
<section class="a-card"><h2 class="label">ship to</h2>
<p>${o.name}<br>${a.line1}<br>${a.district ? html`${a.district}<br>` : ''}${a.city} ${a.postal}<br>${a.country}</p>
<p><a href="tel:${o.phone}">${o.phone}</a><br><a href="mailto:${o.email}">${o.email}</a></p>
<h2 class="label">update</h2>
<form method="post" action="/admin/orders/${o.id}" class="a-form">
  <label>status<select name="status">${statuses.map((s) => html`<option ${s === o.status ? raw('selected') : ''}>${s}</option>`)}</select></label>
  <label>tracking number or link<input name="tracking" value="${o.tracking}"></label>
  <button class="btn">save</button>
  <p class="muted small">“shipped” and “cancelled” email the customer. cancelling puts the stock back. “delivered” marks a cod order as paid.</p>
</form>
<p><a class="link" href="/order/${o.token}" target="_blank" rel="noopener">customer’s order page ↗</a></p></section></div>` });
}

function waitlist({ rows, flash }) {
  return shell({ title: 'waitlist', active: 'waitlist', flash, body: html`
<div class="sec-head"><h1 class="label">waitlist (${rows.filter((r) => !r.unsubscribed_at).length})</h1><a class="link" href="/admin/waitlist.csv">export csv</a></div>
${rows.length ? html`<div class="tablewrap"><table class="a-table"><thead><tr><th>email</th><th>joined</th><th>from</th><th>password sent</th><th></th></tr></thead><tbody>
${rows.map((r) => html`<tr class="${r.unsubscribed_at ? 'is-off' : ''}"><td>${r.email}</td><td>${fmtDate(r.created_at)}</td><td>${r.source}</td><td>${r.unsubscribed_at ? 'unsubscribed' : r.notified_at ? fmtDate(r.notified_at) : '—'}</td>
<td><form method="post" action="/admin/waitlist/${r.id}/delete" data-confirm="remove ${r.email}?"><button class="link">remove</button></form></td></tr>`)}</tbody></table></div>` : html`<p class="muted">nobody yet. close the shop and share the link.</p>`}` });
}

function products({ products, flash }) {
  return shell({ title: 'products', active: 'products', flash, body: html`<div class="sec-head"><h1 class="label">products</h1></div>
<div class="tablewrap"><table class="a-table"><thead><tr><th>product</th><th>price</th><th>stock</th><th>photos</th><th>visible</th></tr></thead><tbody>
${products.map((p) => html`<tr><td><a href="/admin/products/${p.id}"><b>${p.name}</b></a></td><td>${money(p.price)}</td>
<td>${p.variants.map((v) => `${v.label}: ${v.stock}`).join(' · ')}</td><td>${p.images.length || html`<span class="muted">none yet</span>`}</td><td>${p.active ? 'yes' : 'hidden'}${p.archived ? ' · archive' : ''}</td></tr>`)}</tbody></table></div>
<form method="post" action="/admin/products/new" class="a-card a-form a-narrow">
  <h2 class="label">add a piece</h2>
  <label>name<input name="name" required minlength="2" maxlength="80"></label>
  <label>sizes, comma separated (leave empty for one size)<input name="sizes" placeholder="S, M, L, XL"></label>
  <label class="check"><input type="checkbox" name="archived"> <span>this is an archive piece (shown only in gallery mode, never sold)</span></label>
  <button class="btn">add</button>
  <p class="muted small">it starts hidden. add photos and copy, then tick “visible”.</p>
</form>` });
}

function product({ p, flash }) {
  return shell({ title: p.name, active: 'products', flash, body: html`
<p><a class="link" href="/admin/products">← products</a></p>
<div class="sec-head"><h1 class="display a-state">${p.name}</h1><a class="link" href="/products/${p.slug}" target="_blank" rel="noopener">view ↗</a></div>
<div class="a-cols">
<form method="post" action="/admin/products/${p.id}" class="a-card a-form">
  <h2 class="label">details</h2>
  <label>name<input name="name" value="${p.name}" required></label>
  <label>price (${config.brand.currency})<input name="price" value="${p.price / 100}" inputmode="decimal" required></label>
  <label>one-liner<input name="blurb" value="${p.blurb}"></label>
  <label>about it<textarea name="description" rows="4">${p.description}</textarea></label>
  <label>details (one per line)<textarea name="details" rows="4">${p.details}</textarea></label>
  <label>care (one per line)<textarea name="care" rows="3">${p.care}</textarea></label>
  <label>size guide (one row per line, columns split with | , first row is the header. leave empty for none)<textarea name="size_guide" rows="5">${p.size_guide}</textarea></label>
  <h2 class="label">stock</h2>
  <div class="a-stock">${p.variants.map((v) => html`<label>${v.label}<input type="number" name="stock_${v.id}" value="${v.stock}" min="0" step="1" required></label>`)}</div>
  <label class="check"><input type="checkbox" name="active" ${p.active ? raw('checked') : ''}> <span>visible</span></label>
  <label class="check"><input type="checkbox" name="archived" ${p.archived ? raw('checked') : ''}> <span>archive piece (shown only in gallery mode, never sold)</span></label>
  <button class="btn">save</button>
</form>
<section class="a-card"><h2 class="label">photos</h2>
  <p class="muted small">jpg, png or webp, up to 8 mb each. portrait 4:5 looks best (for example 1600 × 2000). they show in filename order, the first one is the main photo.</p>
  <div class="a-photos">${p.images.length ? p.images.map((src) => html`<figure><img src="${src}" alt=""><form method="post" action="/admin/products/${p.id}/images/delete" data-confirm="delete this photo?"><input type="hidden" name="file" value="${src.split('/').pop()}"><button class="link">delete</button></form></figure>`) : html`<p class="muted">no photos yet. the shop shows a placeholder.</p>`}</div>
  <label class="btn a-upload">upload photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple data-upload="/admin/products/${p.id}/images" hidden></label>
  <p class="form-msg" data-upload-msg role="status"></p>
</section></div>` });
}

function emails({ rows, flash, delivering }) {
  return shell({ title: 'emails', active: 'emails', flash, body: html`<div class="sec-head"><h1 class="label">emails</h1></div>
${delivering ? '' : html`<p class="alert">email delivery is off: no RESEND_API_KEY is set. messages are stored here but not sent. see the README.</p>`}
${rows.length ? html`<div class="tablewrap"><table class="a-table"><thead><tr><th>when</th><th>to</th><th>subject</th><th>type</th><th>status</th><th></th></tr></thead><tbody>
${rows.map((m) => html`<tr><td>${fmtDate(m.created_at)}</td><td>${m.recipient}</td><td><a href="/admin/emails/${m.id}" target="_blank" rel="noopener">${m.subject}</a></td><td>${m.kind}</td>
<td>${pill(m.status)}${m.status === 'failed' ? html`<br><span class="muted small">${m.error}</span>` : ''}</td>
<td>${m.status !== 'sent' ? html`<form method="post" action="/admin/emails/${m.id}/resend"><button class="link">${m.status === 'failed' ? 'retry' : 'send'}</button></form>` : ''}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">nothing sent yet.</p>`}` });
}

function settings({ s, flash }) {
  return shell({ title: 'settings', active: 'settings', flash, body: html`<div class="sec-head"><h1 class="label">settings</h1></div>
<form method="post" action="/admin/settings" class="a-card a-form a-narrow">
  <label>announcement bar (empty to hide)<input name="announcement" value="${s.announcement}"></label>
  <label>shipping fee (${config.brand.currency})<input name="shipping_fee" value="${s.shipping_fee / 100}" inputmode="decimal" required></label>
  <label>free shipping over (${config.brand.currency}, 0 to turn off)<input name="free_shipping_over" value="${s.free_shipping_over / 100}" inputmode="decimal" required></label>
  <label>cash on delivery fee (${config.brand.currency}, 0 for none)<input name="cod_fee" value="${s.cod_fee / 100}" inputmode="decimal" required></label>
  <label>countries you ship to (comma separated)<input name="countries" value="${s.countries}" required></label>
  <label>your email, for new order alerts and the contact page<input type="email" name="owner_email" value="${s.owner_email}"></label>
  <button class="btn">save</button>
</form>` });
}

module.exports = { login, overview, orders, order, waitlist, products, product, emails, settings };
