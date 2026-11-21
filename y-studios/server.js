'use strict';
// Node entry point: local development, tests, or any server with a disk.
// (On Cloudflare the entry point is worker.js; the shop itself is src/app.js.)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { DatabaseSync } = require('node:sqlite');

// minimal .env loader (no dependency); real environment variables win
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(?:#.*)?$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
const env = process.env;
const port = Number(env.PORT) || 3000;
const dataDir = path.resolve(env.DATA_DIR || path.join(__dirname, 'data'));
const mediaDir = path.join(dataDir, 'media');
const publicDir = path.join(__dirname, 'public');
fs.mkdirSync(mediaDir, { recursive: true });

if (env.NODE_ENV === 'production' && !env.ADMIN_PASSWORD) { console.error('ADMIN_PASSWORD must be set in production. Refusing to start.'); process.exit(1); }

// cookie-signing secret: from env, or generated once and kept next to the database
let secret = env.SESSION_SECRET;
if (!secret) {
  const f = path.join(dataDir, '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  secret = fs.readFileSync(f, 'utf8').trim();
}
const config = require('./src/config');
config.configure(env, { secret, siteUrl: `http://localhost:${port}` });

// ---------- adapters: SQLite file + photos on disk ----------
const sqlite = new DatabaseSync(path.join(dataDir, 'store.db'));
sqlite.exec('PRAGMA journal_mode = WAL;');
const meta = (r) => ({ changes: Number(r.changes), lastId: Number(r.lastInsertRowid) });
const db = {
  all: async (sql, p = []) => sqlite.prepare(sql).all(...p),
  get: async (sql, p = []) => sqlite.prepare(sql).get(...p) || null,
  run: async (sql, p = []) => meta(sqlite.prepare(sql).run(...p)),
  batch: async (stmts) => { // all or nothing
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = stmts.map(([sql, p]) => meta(sqlite.prepare(sql).run(...p))); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  },
};
const mediaPath = (key) => { const f = path.normalize(path.join(mediaDir, key)); return f.startsWith(mediaDir + path.sep) ? f : null; };
const media = {
  put: async (key, bytes) => { const f = mediaPath(key); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); },
  get: async (key) => { const f = mediaPath(key); return f && fs.existsSync(f) ? new Uint8Array(fs.readFileSync(f)) : null; },
  delete: async (key) => { const f = mediaPath(key); if (f) fs.rmSync(f, { force: true }); },
};
require('./src/db').init(db, media);
const app = require('./src/app');

// ---------- static files ----------
const MIME = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
function serveStatic(req, res, pathname, versioned) {
  const file = path.normalize(path.join(publicDir, pathname));
  if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' });
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
  return true;
}

const trustProxy = env.TRUST_PROXY === '1' || env.NODE_ENV === 'production';
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if ((req.method === 'GET' || req.method === 'HEAD') && /^\/(css|js|fonts|img)\//.test(url.pathname)) {
      if (serveStatic(req, res, decodeURIComponent(url.pathname), url.searchParams.has('v'))) return;
      res.writeHead(404); return res.end('not found');
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const request = new Request(url, { method: req.method, headers: req.headers, body: hasBody ? Readable.toWeb(req) : undefined, duplex: hasBody ? 'half' : undefined });
    const xf = trustProxy && req.headers['x-forwarded-for'];
    const response = await app.handle(request, { ip: (xf ? String(xf).split(',')[0].trim() : req.socket.remoteAddress) || 'unknown' });
    const headers = {};
    for (const [k, v] of response.headers) if (k !== 'set-cookie') headers[k] = v;
    const cookies = response.headers.getSetCookie();
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(response.status, headers);
    res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); }
});

if (require.main === module) {
  server.listen(port, () => {
    console.log(`y-studios running at ${config.siteUrl}  (admin: ${config.siteUrl}/admin)`);
    if (config.usingDefaultAdminPassword) console.log('  dev mode: admin password is "admin". set ADMIN_PASSWORD before going live.');
    if (!config.resendKey) console.log('  no RESEND_API_KEY: emails are stored in /admin/emails but not delivered.');
  });
}
module.exports = server;
module.exports.sqlite = sqlite; // for tests
