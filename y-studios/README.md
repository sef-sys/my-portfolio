# y-studios store

The y-studios shop: storefront, lock/waitlist mode, bag, checkout, order emails and an admin.
Plain JavaScript with **no runtime dependencies**. Runs on Cloudflare's free plan or on any Node server.

## Run it

```
cd y-studios
npm start          # needs Node 22.13+
```

Shop: http://localhost:3000 · Admin: http://localhost:3000/admin (password `admin` until you set `ADMIN_PASSWORD`).
The shop starts **closed**. The default shop password is `delusional`.

`npm test` runs the end-to-end checks (lock, waitlist, bag, checkout, stock, emails, admin).

## What is in it

| | |
|---|---|
| Lock mode | One button in `/admin` closes or opens the shop instantly. Closed = visitors only see the waitlist page; product pages, photos, bag and checkout are blocked on the server, not just hidden. |
| Gallery mode | A second button in `/admin` turns the shop into a gallery: pieces are on display with no bag and no checkout (blocked on the server), prices hidden unless you tick the box. Works together with the lock. |
| Archive | Pieces marked "archive" get their own `/archive` page that exists only in gallery mode and can never be bought. Add pieces under products → "add a piece". |
| Waitlist | Email signup on the lock screen, the footer and sold-out sizes. Welcome email, unsubscribe link, CSV export. |
| Early access | "Send password to the list" emails the current password plus a one-tap entry link. Nobody is emailed twice. Changing the password locks out everyone who had the old one. |
| Drop date | Optional opening date and time on the lock screen with a countdown. |
| Shop | Home, product pages (sizes, size guide, low-stock and sold-out states), bag drawer, checkout, order status page, policy pages. |
| Orders | Cash on delivery works now. Stock is taken in the same atomic database write as the order, so the last piece cannot be sold twice. |
| Emails | Customer: thank-you + summary, shipped, cancelled. You: new-order alert with address and phone. All are stored in `/admin/emails` and can be re-sent. |
| Admin | Orders (status, tracking, CSV), waitlist, products (price, copy, stock, photos), shipping fees, announcement bar. |

## Before you go live

1. **Replace the placeholders** in `/admin/products`: prices (249 / 149 / 119 SAR), stock (20 each), descriptions, the shirt's size guide (currently dashes) and photos.
2. **Read the policy pages** (shipping, returns, privacy, terms). They are sensible defaults written in `src/views/shop.js` (`PAGES`), not legal advice. The 7-day return window and delivery times are assumptions: change them to what you will actually do.
3. **Set `ADMIN_PASSWORD`** and change the shop password in `/admin`.
4. **Turn on email**: create a free [Resend](https://resend.com) account, verify your domain, set `RESEND_API_KEY` and `EMAIL_FROM`. Until then emails are stored in `/admin/emails` but not delivered. Resend's free plan has a daily sending cap, so check it before emailing a large waitlist.
5. Add your email in `/admin/settings` so new-order alerts reach you.

## Hosting

The shop runs in two places from the same code (`src/app.js`):

**Cloudflare (free, recommended).** `worker.js` + `wrangler.jsonc`. Orders live in a D1 database, photos in Workers KV, and nothing sleeps or gets wiped. Free-plan limits that matter: 100,000 requests a day, and the waitlist mailing goes out 500 people per button press.

```
npx wrangler deploy                      # first run creates the database and photo store
npx wrangler secret put ADMIN_PASSWORD   # your /admin login. the shop refuses to start without it
npx wrangler secret put RESEND_API_KEY   # when you are ready to send email
```

Other settings (`OWNER_EMAIL`, `EMAIL_FROM`, `SITE_URL`, `INSTAGRAM_URL`) can be added the same way or in the Cloudflare dashboard under the worker's Settings → Variables. Back up orders any time with `npx wrangler d1 export y-studios --remote --output backup.sql`, or the CSV export in `/admin/orders`.

**Any server with a disk.** `npm start` (or the `Dockerfile`). Data is a SQLite file plus a photo folder under `DATA_DIR`, which must be on a persistent volume. Free tiers that wipe the disk or sleep (Render free, for example) are not suitable: you would lose orders.

## Connecting a payment gateway

Checkout already has a disabled "card / apple pay / mada" option. To turn it on, set `PAYMENT_PROVIDER` and fill in the two functions in `src/payments.js`:

- `createCardPayment(order)` creates a hosted payment at your gateway (Moyasar, Tap, Stripe...) and returns its URL.
- `parseWebhook(headers, rawBody)` verifies the gateway's signature and says which order was paid.

Everything around them is done: the order is saved as "pending", the customer is redirected, `POST /webhooks/payment` marks it paid and only then sends the confirmation emails. These two functions are not written because they cannot be tested without your gateway account.

## The typeface

Delusional only existed as a specimen image, so `tools/build_font.py` traces `brand/typeface-specimen.jpg` into `public/fonts/delusional.woff2`. It covers a–z, A–Z, 0–9 and basic punctuation. If you have the original font file, replace the `.woff2` with it.

## Layout

```
src/app.js         every route, the lock, security checks
server.js          Node entry point (SQLite file, photos on disk)
worker.js          Cloudflare entry point (D1, KV)
src/db.js          tables, settings, the three seeded products
src/orders.js      bag, checkout validation, orders, stock, waitlist
src/email.js       sending + log     src/emails.js   the email designs
src/payments.js    cash on delivery + the gateway seam
src/views/         pages (shop.js) and admin (admin.js)
public/            css, js, font, logo
test/              end-to-end tests
```
