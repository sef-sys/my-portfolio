'use strict';
// Runtime configuration. Filled in once by the entry point (server.js on Node,
// worker.js on Cloudflare) via configure(); every other module just reads it.
const config = {
  production: false,
  secret: '',
  adminPassword: 'admin',
  usingDefaultAdminPassword: true,
  siteUrl: 'http://localhost:3000',
  resendKey: '',
  emailFrom: 'y-studios <onboarding@resend.dev>',
  ownerEmail: '',
  paymentProvider: '', // empty = cash on delivery only
  brand: { name: 'y-studios', tagline: 'be delusional.', currency: 'SAR', instagram: '' },
};

function configure(env, extra = {}) {
  config.production = env.NODE_ENV === 'production' || Boolean(extra.production);
  config.adminPassword = env.ADMIN_PASSWORD || 'admin';
  config.usingDefaultAdminPassword = !env.ADMIN_PASSWORD;
  // cookie-signing secret: explicit, or supplied by the entry point
  config.secret = env.SESSION_SECRET || extra.secret || '';
  if (env.SITE_URL || extra.siteUrl) config.siteUrl = String(env.SITE_URL || extra.siteUrl).replace(/\/+$/, '');
  config.resendKey = env.RESEND_API_KEY || '';
  if (env.EMAIL_FROM) config.emailFrom = env.EMAIL_FROM;
  config.ownerEmail = env.OWNER_EMAIL || '';
  config.paymentProvider = env.PAYMENT_PROVIDER || '';
  config.brand.instagram = env.INSTAGRAM_URL || '';
  return config;
}
Object.defineProperty(config, 'configure', { value: configure });
module.exports = config;
