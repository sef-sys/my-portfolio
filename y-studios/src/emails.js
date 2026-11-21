'use strict';
// Branded email templates. Tables + inline styles only: that is what mail clients support.
const config = require('./config');
const { esc, money, fmtDate } = require('./util');

const INK = '#141210', CREAM = '#F1E8D8', PINK = '#CF7691', STONE = '#8A8178';
const FONT = "Helvetica Neue, Helvetica, Arial, sans-serif";
const label = `font:600 11px ${FONT};letter-spacing:.14em;text-transform:uppercase;color:${STONE}`;

function shell(preheader, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;background:${CREAM};color:${INK}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM}"><tr><td align="center" style="padding:40px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td align="center" style="padding-bottom:36px"><a href="${config.siteUrl}"><img src="${config.siteUrl}/img/logo-email.png" width="170" alt="y-studios" style="display:block;border:0"></a></td></tr>
<tr><td style="font:400 15px/1.6 ${FONT};color:${INK}">${body}</td></tr>
<tr><td align="center" style="padding-top:44px;border-top:1px solid ${INK}22"><p style="${label};margin:28px 0 6px">be delusional.</p>
<p style="font:400 12px/1.6 ${FONT};color:${STONE};margin:0">y-studios · jeddah, saudi arabia</p></td></tr>
</table></td></tr></table></body></html>`;
}
const h1 = (t) => `<h1 style="font:700 26px/1.2 ${FONT};letter-spacing:-.01em;margin:0 0 14px;text-transform:lowercase">${esc(t)}</h1>`;
const p = (t) => `<p style="margin:0 0 16px">${t}</p>`;
const button = (href, text) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0"><tr><td style="background:${INK}"><a href="${href}" style="display:inline-block;padding:15px 30px;font:600 12px ${FONT};letter-spacing:.14em;text-transform:uppercase;color:${CREAM};text-decoration:none">${esc(text)}</a></td></tr></table>`;

function itemsTable(o) {
  const rows = o.items.map((i) => `<tr>
<td style="padding:12px 0;border-bottom:1px solid ${INK}1f;font:400 14px/1.4 ${FONT}">${esc(i.name)}${i.variant && i.variant !== 'one size' ? ` <span style="color:${STONE}">/ ${esc(i.variant)}</span>` : ''}<br><span style="color:${STONE};font-size:12px">qty ${i.qty}</span></td>
<td align="right" style="padding:12px 0;border-bottom:1px solid ${INK}1f;font:400 14px ${FONT};white-space:nowrap">${money(i.price * i.qty)}</td></tr>`).join('');
  const line = (k, v, bold) => `<tr><td style="padding:6px 0;font:${bold ? 700 : 400} 14px ${FONT}">${k}</td><td align="right" style="padding:6px 0;font:${bold ? 700 : 400} 14px ${FONT}">${v}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 4px">${rows}
<tr><td colspan="2" style="height:10px"></td></tr>
${line('subtotal', money(o.subtotal))}${line('shipping', o.shipping ? money(o.shipping) : 'free')}${o.cod_fee ? line('cash on delivery fee', money(o.cod_fee)) : ''}
${line('total', money(o.total), true)}</table>`;
}
const addressBlock = (o) => {
  const a = o.address;
  return [o.name, a.line1, a.district, [a.city, a.postal].filter(Boolean).join(' '), a.country, o.phone].filter(Boolean).map(esc).join('<br>');
};
const payLabel = (o) => o.payment_method === 'cod' ? 'cash on delivery' : `card (${o.payment_status})`;
const two = (a, b) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:26px"><tr>
<td valign="top" width="50%" style="font:400 13px/1.6 ${FONT};padding-right:12px">${a}</td><td valign="top" width="50%" style="font:400 13px/1.6 ${FONT}">${b}</td></tr></table>`;

module.exports = {
  orderConfirmation(o) {
    const first = o.name.split(' ')[0];
    return {
      subject: `thank you. order ${o.number} is in.`,
      html: shell(`we got your order ${o.number}. here is the summary.`,
        h1(`thank you, ${first}.`) +
        p(`your order is in and we are packing it by hand in jeddah. ${o.payment_method === 'cod' ? `have <b>${money(o.total)}</b> ready for the courier when it arrives.` : ''}`) +
        `<p style="${label};margin:28px 0 0">order ${esc(o.number)} · ${esc(fmtDate(o.created_at))}</p>` + itemsTable(o) +
        two(`<span style="${label}">delivering to</span><br>${addressBlock(o)}`, `<span style="${label}">payment</span><br>${payLabel(o)}`) +
        button(`${config.siteUrl}/order/${o.token}`, 'view your order') +
        p(`<span style="color:${STONE};font-size:13px">something wrong? just reply to this email.</span>`)),
    };
  },
  ownerNewOrder(o) {
    return {
      subject: `new order ${o.number} · ${money(o.total)} · ${o.name}`,
      html: shell(`${o.items.reduce((n, i) => n + i.qty, 0)} item(s), ${payLabel(o)}`,
        h1('new order.') + `<p style="${label};margin:0">${esc(o.number)} · ${esc(fmtDate(o.created_at))} · ${payLabel(o)}</p>` + itemsTable(o) +
        two(`<span style="${label}">ship to</span><br>${addressBlock(o)}`, `<span style="${label}">customer</span><br>${esc(o.email)}<br>${esc(o.phone)}`) +
        (o.note ? `<p style="margin:22px 0 0"><span style="${label}">note from customer</span><br>${esc(o.note)}</p>` : '') +
        button(`${config.siteUrl}/admin/orders/${o.id}`, 'open in admin')),
    };
  },
  shipped(o) {
    return {
      subject: `order ${o.number} is on its way.`,
      html: shell('your order has shipped.',
        h1('it left the studio.') + p(`order ${esc(o.number)} is on its way to you.`) +
        (o.tracking ? p(`<span style="${label}">tracking</span><br>${esc(o.tracking)}`) : '') +
        (o.payment_method === 'cod' ? p(`have <b>${money(o.total)}</b> ready for the courier.`) : '') + itemsTable(o) +
        button(`${config.siteUrl}/order/${o.token}`, 'view your order')),
    };
  },
  cancelled(o) {
    return {
      subject: `order ${o.number} was cancelled.`,
      html: shell('your order has been cancelled.',
        h1('order cancelled.') + p(`order ${esc(o.number)} has been cancelled. if that is a surprise, reply to this email and we will sort it out.`) + itemsTable(o)),
    };
  },
  waitlistWelcome(w) {
    return {
      subject: 'you are on the list.',
      html: shell('you get the password before anyone else.',
        h1('you are on the list.') +
        p('the shop is closed right now. when it opens, you get the password before anyone else.') +
        p('nothing else to do. watch this inbox.') +
        `<p style="font:400 12px ${FONT};color:${STONE};margin:30px 0 0"><a href="${config.siteUrl}/unsubscribe?t=${w.token}" style="color:${STONE}">take me off the list</a></p>`),
    };
  },
  earlyAccess(w, password) {
    const link = `${config.siteUrl}/unlock?p=${encodeURIComponent(password)}`;
    return {
      subject: 'the password. you are early.',
      html: shell('your early access password is inside.',
        h1('you are early.') + p('the shop is still closed to everyone else. this gets you in:') +
        `<p style="font:700 28px ${FONT};letter-spacing:.08em;margin:22px 0;padding:20px;border:1px dashed ${INK};text-align:center">${esc(password)}</p>` +
        button(link, 'enter the shop') + p(`<span style="color:${STONE};font-size:13px">small batches. when it is gone, it is gone.</span>`) +
        `<p style="font:400 12px ${FONT};color:${STONE};margin:30px 0 0"><a href="${config.siteUrl}/unsubscribe?t=${w.token}" style="color:${STONE}">take me off the list</a></p>`),
    };
  },
  PINK,
};
