// Run: node tests/metrics.test.mjs   (uses node:sqlite as a stand-in for Cloudflare D1)
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequestPost, parseHit } from '../functions/api/hit.js';
import { onRequest, usageStats, verdict, cleanGrowth, GROWTH_DEFAULTS } from '../functions/lab/api/[[path]].js';

function d1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({ sql, args, bind: (...a) => stmt(sql, a),
    _run() { const p = db.prepare(sql); return /^\s*select/i.test(sql) ? { results: p.all(...args) } : (p.run(...args), { results: [] }); } });
  return { raw: db, prepare: sql => stmt(sql), batch: async list => list.map(s => s._run()) };
}
const UA = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0';
const O = 'https://apps.guillembarta.com';
const hit = (env, body, { origin = O, ua = UA } = {}) => onRequestPost({ env, request: new Request('https://guillembarta.com/api/hit', {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { origin, 'user-agent': ua, 'content-type': 'text/plain' } }) });

// parsing
assert.equal(parseHit('{"s":"nutri-basket","e":"view"}', { origin: 'https://evil.example', userAgent: UA }), null);
assert.equal(parseHit('{"s":"nutri-basket","e":"view"}', { origin: O, userAgent: 'Googlebot/2.1' }), null);
assert.equal(parseHit('{"s":"../x","e":"view"}', { origin: O, userAgent: UA }), null);
assert.equal(parseHit('{"s":"ok-app","e":"click"}', { origin: O, userAgent: UA }), null);
assert.equal(parseHit('nope', { origin: O, userAgent: UA }), null);
assert.deepEqual(parseHit('{"s":"ok-app","e":"view","r":"www.Reddit.com"}', { origin: O, userAgent: UA }), { slug: 'ok-app', event: 'view', host: 'reddit.com' });
assert.equal(parseHit('{"s":"ok-app","e":"view","r":"apps.guillembarta.com"}', { origin: O, userAgent: UA }).host, '');

// no binding: accepted and dropped
assert.equal((await hit({}, { s: 'a1', e: 'view' })).status, 204);

const db = d1(); const env = { METRICS: db };
for (let i = 0; i < 5; i++) await hit(env, { s: 'nutri-basket', e: 'view', r: i < 3 ? 'reddit.com' : '' });
await hit(env, { s: 'nutri-basket', e: 'new' }); await hit(env, { s: 'nutri-basket', e: 'new' });
await hit(env, { s: 'nutri-basket', e: 'return' }); await hit(env, { s: 'nutri-basket', e: 'core' });
await hit(env, { s: 'nutri-basket', e: 'view' }, { origin: 'https://evil.example' });
const r = await hit(env, { s: 'tally-tide', e: 'view' });
assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), O);
// a row from 9 days ago counts as "previous week"
const old = new Date(Date.now() - 9 * 864e5).toISOString().slice(0, 10);
db.raw.prepare("INSERT INTO daily VALUES (?, 'nutri-basket', 'view', 4)").run(old);
const cols = db.raw.prepare('SELECT * FROM daily LIMIT 1').all()[0];
assert.deepEqual(Object.keys(cols).sort(), ['day', 'event', 'n', 'slug'], 'no personal data columns');

const st = await usageStats(db, 7);
const nb = st.apps['nutri-basket'];
assert.deepEqual([nb.view, nb.new, nb.return, nb.core, nb.prevView], [5, 2, 1, 1, 4]);
assert.deepEqual(nb.refs, [{ host: 'reddit.com', n: 3 }]);
assert.equal(nb.series[27], 5); assert.equal(nb.series[27 - 9], 4); assert.equal(nb.series.length, 28);
assert.equal(st.apps['tally-tide'].view, 1);

// verdicts + settings
const g = cleanGrowth({ minWeeklyVisits: 3, promisingWeeklyVisits: 1000, analytics: 1, junk: 5, minReturnRate: 7 });
assert.equal(g.analytics, true); assert.equal(g.minReturnRate, 1); assert.ok(!('junk' in g));
assert.deepEqual(cleanGrowth({}), GROWTH_DEFAULTS);
const oldApp = { createdAt: '2026-01-01T00:00:00Z' };
assert.equal(verdict({ createdAt: new Date().toISOString() }, nb, g), 'new');
assert.equal(verdict(oldApp, nb, { ...g, minReturnRate: 0.25 }), 'promising'); // 50% return >= 2 x 25%
assert.equal(verdict(oldApp, nb, { ...g, minReturnRate: 0.4 }), 'steady');
assert.equal(verdict(oldApp, st.apps['tally-tide'], g), 'cold');
assert.equal(verdict(oldApp, undefined, g), 'no-data');

// /lab/api/stats: bearer token
const base = { LAB_PASSWORD: 'x'.repeat(12), GITHUB_TOKEN: 'gh', STATS_TOKEN: 's'.repeat(32), METRICS: db };
const call = (headers = {}) => onRequest({ env: base, params: { path: ['stats'] }, request: new Request('https://guillembarta.com/lab/api/stats?days=7', { headers }) });
assert.equal((await call()).status, 401);
assert.equal((await call({ authorization: 'Bearer wrong' })).status, 401);
const ok = await call({ authorization: 'Bearer ' + 's'.repeat(32) });
assert.equal(ok.status, 200); assert.equal((await ok.json()).apps['nutri-basket'].view, 5);
// other routes still need the session cookie
assert.equal((await onRequest({ env: base, params: { path: ['growth'] }, request: new Request('https://guillembarta.com/lab/api/growth') })).status, 401);
console.log('metrics tests passed');
