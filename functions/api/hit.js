// Cookie-free usage counter for the factory apps: POST /api/hit
// Sent by https://apps.guillembarta.com/_f/metrics.js with navigator.sendBeacon.
// Stores only daily totals per app and event (and, for page views, the referring site's
// host name) in Cloudflare D1. No IP address, user agent, cookie or visitor id is kept.
//
// Binding (Pages > Settings > Bindings): D1 database, variable name METRICS.
// Without the binding the endpoint accepts hits and drops them.

const ORIGIN = 'https://apps.guillembarta.com';
const EVENTS = new Set(['view', 'new', 'return', 'core']);
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|httpclient|scrapy/i;

export const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, slug TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, slug, event))',
  'CREATE TABLE IF NOT EXISTS refs (day TEXT NOT NULL, slug TEXT NOT NULL, host TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, slug, host))',
];
let schemaReady = null;
export function ensureSchema(db) {
  schemaReady ??= db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { schemaReady = null; throw e; });
  return schemaReady;
}

const done = () => new Response(null, { status: 204, headers: { 'access-control-allow-origin': ORIGIN, 'cache-control': 'no-store' } });

// Returns null for anything that should not be counted.
export function parseHit(text, { origin, userAgent }) {
  if (origin !== ORIGIN || !userAgent || BOT.test(userAgent) || text.length > 400) return null;
  let b; try { b = JSON.parse(text); } catch { return null; }
  const slug = String(b?.s ?? ''), event = String(b?.e ?? '');
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug) || !EVENTS.has(event)) return null;
  let host = String(b?.r ?? '').toLowerCase().replace(/^www\./, '');
  if (!/^[a-z0-9.-]{3,100}$/.test(host) || host === 'apps.guillembarta.com') host = '';
  return { slug, event, host };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: { 'access-control-allow-origin': ORIGIN, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' } });
}

export async function onRequestPost({ request, env }) {
  const db = env.METRICS;
  if (!db) return done();
  const hit = parseHit(await request.text(), { origin: request.headers.get('origin'), userAgent: request.headers.get('user-agent') });
  if (!hit) return done();
  const day = new Date().toISOString().slice(0, 10);
  const stmts = [db.prepare('INSERT INTO daily (day, slug, event, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT (day, slug, event) DO UPDATE SET n = n + 1')
    .bind(day, hit.slug, hit.event)];
  if (hit.event === 'view' && hit.host) stmts.push(db.prepare('INSERT INTO refs (day, slug, host, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT (day, slug, host) DO UPDATE SET n = n + 1')
    .bind(day, hit.slug, hit.host));
  try { await ensureSchema(db); await db.batch(stmts); } catch { /* counting must never break an app */ }
  return done();
}
