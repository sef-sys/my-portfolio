'use strict';
const crypto = require('node:crypto');
const config = require('./config');

// --- HTML templating: everything interpolated is escaped unless wrapped in raw() ---
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function render(v) {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}
function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += render(vals[i]); });
  return new Raw(out);
}

// --- money: integers in halalas (1/100 SAR) ---
function money(minor) {
  const n = minor / 100;
  return `${config.brand.currency} ${Number.isInteger(n) ? n : n.toFixed(2)}`;
}
function toMinor(input) {
  const n = Math.round(parseFloat(String(input).replace(/[^0-9.]/g, '')) * 100);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// --- signing ---
const hmac = (s) => crypto.createHmac('sha256', config.secret).update(s).digest('base64url');
const sign = (value) => `${value}.${hmac(value)}`;
function unsign(signed) {
  if (typeof signed !== 'string') return null;
  const i = signed.lastIndexOf('.');
  if (i < 1) return null;
  const value = signed.slice(0, i);
  return safeEqual(signed.slice(i + 1), hmac(value)) ? value : null;
}
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
const token = (bytes = 18) => crypto.randomBytes(bytes).toString('base64url');

// --- validation ---
const isEmail = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
const clean = (s, max = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

const fmtDate = (iso) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });

module.exports = { Raw, raw, esc, html, render, money, toMinor, sign, unsign, safeEqual, token, isEmail, clean, fmtDate };
