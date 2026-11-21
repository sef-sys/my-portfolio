'use strict';
// Email delivery. Every message is stored in the `emails` table first (so nothing is lost
// and you can read/resend it in /admin/emails), then handed to Resend if a key is set.
// Without RESEND_API_KEY messages are only stored ("logged"): fine for testing.
const config = require('./config');
const { db, setting } = require('./db');

// customers are told to "just reply": replies go to the owner's inbox
const replyTo = () => setting('owner_email') || config.ownerEmail;

const queue = [];
let running = false;
const GAP_MS = 550; // stay under Resend's 2 requests/second

function send({ to, subject, html, kind }) {
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO emails (created_at, recipient, subject, html, kind) VALUES (?,?,?,?,?)'
  ).run(new Date().toISOString(), to, subject, html, kind);
  queue.push(Number(lastInsertRowid));
  pump();
  return Number(lastInsertRowid);
}

function resend(id) { queue.push(Number(id)); pump(); }

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const id = queue.shift();
    const m = db.prepare('SELECT * FROM emails WHERE id = ?').get(id);
    if (!m) continue;
    const mark = (status, error = null) => db.prepare('UPDATE emails SET status = ?, error = ? WHERE id = ?').run(status, error, id);
    if (!config.resendKey) { mark('logged', 'no RESEND_API_KEY set: stored only, not delivered'); continue; }
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: config.emailFrom, to: [m.recipient], subject: m.subject, html: m.html, ...(replyTo() ? { reply_to: replyTo() } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (r.ok) mark('sent'); else mark('failed', `${r.status} ${(await r.text()).slice(0, 300)}`);
    } catch (e) { mark('failed', String(e.message || e).slice(0, 300)); }
    await new Promise((res) => setTimeout(res, GAP_MS));
  }
  running = false;
}

const idle = async () => { while (running || queue.length) await new Promise((r) => setTimeout(r, 20)); };

module.exports = { send, resend, idle };
