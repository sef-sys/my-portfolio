'use strict';
// Payment methods. Cash on delivery works today. Card is a clearly marked seam:
// set PAYMENT_PROVIDER and fill in the two functions below for your gateway
// (Moyasar, Tap and Stripe all follow this "create hosted payment -> webhook" shape).
const config = require('./config');

const methods = () => [
  { id: 'cod', label: 'cash on delivery', hint: 'pay the courier when it arrives.', enabled: true },
  { id: 'card', label: 'card / apple pay / mada', hint: config.paymentProvider ? 'you will be taken to a secure payment page.' : 'coming soon.', enabled: Boolean(config.paymentProvider) },
];

// Called after a card order is saved with payment_status "pending".
// Must return a URL on the gateway's hosted page to redirect the customer to.
// Use order.number as the reference and `${config.siteUrl}/order/${order.token}` as the return URL.
async function createCardPayment(order) {
  throw new Error(`Payment provider "${config.paymentProvider}" is not wired up yet. See README, "Connecting a payment gateway".`);
}

// Called by POST /webhooks/payment. Verify the gateway's signature against the RAW body,
// then return { orderNumber, paid: true|false, ref }. Return null to ignore the event.
async function parseWebhook(headers, rawBody) {
  return null;
}

module.exports = { methods, createCardPayment, parseWebhook };
