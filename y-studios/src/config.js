'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

// Minimal .env loader (no dependency). Real environment variables win.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const env = process.env;
const production = env.NODE_ENV === 'production';
const dataDir = path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data'));
fs.mkdirSync(path.join(dataDir, 'media'), { recursive: true });

if (production && !env.ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD must be set in production. Refusing to start.');
  process.exit(1);
}

// Cookie-signing secret: from env, or generated once and kept next to the database.
let secret = env.SESSION_SECRET;
if (!secret) {
  const f = path.join(dataDir, '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  secret = fs.readFileSync(f, 'utf8').trim();
}

const port = Number(env.PORT) || 3000;

module.exports = {
  production,
  port,
  dataDir,
  mediaDir: path.join(dataDir, 'media'),
  publicDir: path.join(__dirname, '..', 'public'),
  secret,
  adminPassword: env.ADMIN_PASSWORD || 'admin',
  usingDefaultAdminPassword: !env.ADMIN_PASSWORD,
  siteUrl: (env.SITE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  trustProxy: env.TRUST_PROXY === '1' || production,
  resendKey: env.RESEND_API_KEY || '',
  emailFrom: env.EMAIL_FROM || 'y-studios <onboarding@resend.dev>',
  ownerEmail: env.OWNER_EMAIL || '',
  paymentProvider: env.PAYMENT_PROVIDER || '', // empty = cash on delivery only
  brand: { name: 'y-studios', tagline: 'be delusional.', currency: 'SAR', instagram: env.INSTAGRAM_URL || '' },
};
