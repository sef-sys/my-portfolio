// Cloudflare entry point. Data lives in D1 (SQLite), photos in Workers KV, and the
// files in public/ are served by Cloudflare directly. The shop itself is src/app.js.
import config from './src/config.js';
import store from './src/db.js';
import app from './src/app.js';

let wired = null;
function wire(env, origin) {
  if (wired === env) return;
  if (!env.ADMIN_PASSWORD) throw new Error('ADMIN_PASSWORD secret is not set');
  // cookies are signed with SESSION_SECRET, or failing that a key derived from the admin password
  config.configure(env, { production: true, secret: `ys:${env.ADMIN_PASSWORD}`, siteUrl: origin });
  const meta = (r) => ({ changes: r.meta.changes, lastId: r.meta.last_row_id });
  const prep = (sql, p = []) => env.DB.prepare(sql).bind(...p.map((v) => (v === undefined ? null : v)));
  store.init({
    all: async (sql, p) => (await prep(sql, p).all()).results,
    get: async (sql, p) => (await prep(sql, p).first()) || null,
    run: async (sql, p) => meta(await prep(sql, p).run()),
    batch: async (stmts) => (await env.DB.batch(stmts.map(([sql, p]) => prep(sql, p)))).map(meta), // atomic in D1
  }, {
    put: (key, bytes) => env.MEDIA.put(key, bytes),
    get: (key) => env.MEDIA.get(key, 'stream'),
    delete: (key) => env.MEDIA.delete(key),
  });
  wired = env;
}

export default {
  async fetch(request, env) {
    try { wire(env, new URL(request.url).origin); } catch (e) {
      return new Response(`y-studios is not configured yet: ${e.message}.`, { status: 503 });
    }
    return app.handle(request, { ip: request.headers.get('cf-connecting-ip') || 'unknown' });
  },
};
