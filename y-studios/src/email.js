'use strict';
// Email delivery through Resend's batch endpoint (one HTTP call per send, up to 100 messages).
// Every message is stored in the `emails` table, so nothing is lost and it can be read or
// re-sent in /admin/emails. Without RESEND_API_KEY messages are only stored ("logged").
const config = require('./config');
const { q, setting } = require('./db');

// customers are told to "just reply": replies go to the owner's inbox
const replyTo = () => setting('owner_email') || config.ownerEmail;

async function post(messages) {
  if (!config.resendKey) return { ok: false, status: 'logged', error: 'no RESEND_API_KEY set: stored only, not delivered' };
  try {
    const r = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(messages.map((m) => ({ from: config.emailFrom, to: [m.to], subject: m.subject, html: m.html, ...(replyTo() ? { reply_to: replyTo() } : {}) }))),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return { ok: true, status: 'sent', error: null };
    return { ok: false, status: 'failed', error: `${r.status} ${(await r.text()).slice(0, 300)}` };
  } catch (e) { return { ok: false, status: 'failed', error: String(e.message || e).slice(0, 300) }; }
}

// Store and send a handful of messages (order emails, welcome emails). Never throws:
// a mail problem must not break an order. The outcome is recorded per message.
async function send(messages) {
  const now = new Date().toISOString();
  const rows = await q.batch(messages.map((m) => ['INSERT INTO emails (created_at, recipient, subject, html, kind) VALUES (?,?,?,?,?)', [now, m.to, m.subject, m.html, m.kind]]));
  const r = await post(messages);
  await q.run(`UPDATE emails SET status = ?, error = ? WHERE id IN (${rows.map(() => '?').join(',')})`, [r.status, r.error, ...rows.map((x) => x.lastId)]);
  return r;
}

async function resend(id) {
  const m = await q.get('SELECT * FROM emails WHERE id = ?', [id]);
  if (!m || m.kind === 'early-access-batch') return null;
  const r = await post([{ to: m.recipient, subject: m.subject, html: m.html }]);
  await q.run('UPDATE emails SET status = ?, error = ? WHERE id = ?', [r.status, r.error, id]);
  return r;
}

// Send one mailing to many people without storing a copy per person: one log row for the lot.
async function blast(messages, kind) {
  const r = await post(messages);
  const who = messages.length === 1 ? messages[0].to : `${messages.length} people on the list`;
  await q.run('INSERT INTO emails (created_at, recipient, subject, html, kind, status, error) VALUES (?,?,?,?,?,?,?)',
    [new Date().toISOString(), who, messages[0].subject, messages[0].html, kind, r.status, r.error]);
  return r;
}

module.exports = { send, resend, blast };
