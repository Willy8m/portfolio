// Private control-panel API for the app factory: /lab/api/*
// Access: a single owner password (no third-party login). A successful login sets a
// signed, HttpOnly session cookie valid for 30 days; changing the password logs everyone out.
// Env (Pages > Settings > Variables and Secrets):
//   GITHUB_TOKEN   secret: fine-grained PAT, Contents read/write on STATE_REPO only
//   LAB_PASSWORD   secret: the panel password (min 12 chars)
//   STATE_REPO     optional, default Willy8m/app-factory
//   METRICS        D1 binding with the app usage counts (see functions/api/hit.js)
//   STATS_TOKEN    secret: lets the factory read GET /lab/api/stats with "Authorization: Bearer <token>"

import { ensureSchema } from '../../api/hit.js';

const AUTHOR = { name: 'Guillem Barta', email: '97833203+Willy8m@users.noreply.github.com' };
const SETTINGS_KEYS = ['paused', 'weeklyRunLimit', 'monthlyRunLimit', 'improveEvery'];
const SESSION_DAYS = 30;

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});

// ---------- password + session ----------
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = s => crypto.subtle.digest('SHA-256', enc.encode(s));

function sameBytes(a, b) {
  a = new Uint8Array(a); b = new Uint8Array(b);
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

async function sign(env, msg) {
  const key = await crypto.subtle.importKey('raw', await sha256('lab-session|' + env.LAB_PASSWORD + '|' + env.GITHUB_TOKEN),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

async function makeSession(env) {
  const exp = Date.now() + SESSION_DAYS * 86400e3;
  return `${exp}.${await sign(env, String(exp))}`;
}

async function validSession(request, env) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)lab_session=(\d+)\.([0-9a-f]{64})/);
  if (!m || Number(m[1]) < Date.now()) return false;
  return sameBytes(enc.encode(await sign(env, m[1])), enc.encode(m[2]));
}

const cookie = (value, maxAge) => `lab_session=${value}; Path=/lab; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

// ---------- GitHub state ----------
function ghFetch(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.STATE_REPO || 'Willy8m/app-factory'}/contents/state/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json',
      'user-agent': 'lab-panel', 'x-github-api-version': '2022-11-28', ...(init.headers || {}),
    },
  });
}
const decode = b64 => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), c => c.charCodeAt(0))));
const encode = obj => { const bytes = new TextEncoder().encode(JSON.stringify(obj, null, 2) + '\n'); let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s); };

async function read(env, name) {
  const r = await ghFetch(env, `${name}.json?ref=main`);
  if (!r.ok) throw new Error(`read ${name}: ${r.status}`);
  const j = await r.json();
  return { data: decode(j.content), sha: j.sha };
}

async function update(env, name, mutate, message) {
  for (let i = 0; i < 5; i++) {
    const { data, sha } = await read(env, name);
    const next = mutate(data) ?? data;
    const r = await ghFetch(env, `${name}.json`, {
      method: 'PUT',
      body: JSON.stringify({ message: `panel: ${message}`, content: encode(next), sha, author: AUTHOR, committer: AUTHOR }),
    });
    if (r.ok) return next;
    if (r.status !== 409 && r.status !== 422) throw new Error(`write ${name}: ${r.status} ${await r.text()}`);
  }
  throw new Error(`write ${name}: conflict`);
}

const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const str = (v, max) => String(v ?? '').trim().slice(0, max);

// ---------- routes ----------
// ---------- photo gallery (lives in the portfolio repo itself) ----------
// One git commit per change (images + gallery.json together) via the Git Data API,
// so each upload triggers a single Cloudflare deploy.
const GALLERY = 'assets/gallery';
function repoApi(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.PORTFOLIO_REPO || 'Willy8m/portfolio'}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json',
      'user-agent': 'lab-panel', 'x-github-api-version': '2022-11-28', ...(init.headers || {}) },
  });
}
async function repoJson(env, path, init) {
  const r = await repoApi(env, path, init);
  if (!r.ok) throw new Error(`github ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function readGallery(env, ref = 'main') {
  const r = await repoApi(env, `contents/${GALLERY}/gallery.json?ref=${ref}`);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`read gallery: ${r.status}`);
  return decode((await r.json()).content);
}
// files: [{ path, base64 }] to add, removePaths: [path] to delete; mutate(gallery) -> gallery
async function commitGallery(env, { files = [], removePaths = [], mutate, message }) {
  const blobs = await Promise.all(files.map(f => repoJson(env, 'git/blobs', { method: 'POST', body: JSON.stringify({ content: f.base64, encoding: 'base64' }) })
    .then(b => ({ path: f.path, sha: b.sha }))));
  for (let i = 0; i < 4; i++) {
    const head = (await repoJson(env, 'git/ref/heads/main')).object.sha;
    const baseTree = (await repoJson(env, `git/commits/${head}`)).tree.sha;
    const gallery = mutate(await readGallery(env, head));
    const tree = [
      ...blobs.map(b => ({ path: b.path, mode: '100644', type: 'blob', sha: b.sha })),
      ...removePaths.map(p => ({ path: p, mode: '100644', type: 'blob', sha: null })),
      { path: `${GALLERY}/gallery.json`, mode: '100644', type: 'blob', content: JSON.stringify(gallery, null, 2) + '\n' },
    ];
    const t = await repoJson(env, 'git/trees', { method: 'POST', body: JSON.stringify({ base_tree: baseTree, tree }) });
    const c = await repoJson(env, 'git/commits', { method: 'POST', body: JSON.stringify({ message, tree: t.sha, parents: [head], author: AUTHOR, committer: AUTHOR }) });
    const r = await repoApi(env, 'git/refs/heads/main', { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) });
    if (r.ok) return gallery;
    if (r.status !== 422) throw new Error(`update ref: ${r.status}`);
  }
  throw new Error('gallery: conflict, try again');
}
// ---------- growth: usage stats (D1) + launch queue + settings ----------
export const GROWTH_DEFAULTS = { analytics: false, launchKit: true, validateIdeas: true, focusOnWinners: true, digestEveryDays: 7,
  reviewAfterDays: 14, minWeeklyVisits: 20, promisingWeeklyVisits: 100, minReturnRate: 0.1 };
const GROWTH_NUM = { digestEveryDays: [1, 60], reviewAfterDays: [1, 365], minWeeklyVisits: [0, 1e6], promisingWeeklyVisits: [0, 1e6], minReturnRate: [0, 1] };
export function cleanGrowth(b, prev = {}) {
  const g = { ...GROWTH_DEFAULTS, ...prev };
  for (const k of ['analytics', 'launchKit', 'validateIdeas', 'focusOnWinners']) if (k in b) g[k] = !!b[k];
  for (const [k, [lo, hi]] of Object.entries(GROWTH_NUM)) if (k in b && Number.isFinite(+b[k])) g[k] = Math.min(hi, Math.max(lo, +b[k]));
  return Object.fromEntries(Object.keys(GROWTH_DEFAULTS).map(k => [k, g[k]]));
}
// Same rules as the factory (app-factory/cloud/growth.mjs verdictFor).
export function verdict(app, m, g, now = Date.now()) {
  if ((now - new Date(app.createdAt)) / 864e5 < g.reviewAfterDays) return 'new';
  if (!m) return 'no-data';
  const rr = m.new > 0 ? m.return / m.new : 0;
  if (m.view < g.minWeeklyVisits) return 'cold';
  if (m.view >= g.promisingWeeklyVisits || rr >= g.minReturnRate * 2) return 'promising';
  return rr >= g.minReturnRate || m.core > 0 ? 'steady' : 'cold';
}
// Totals for the last `days` days, the `days` before that, a 28-day view series and top referrers.
export async function usageStats(db, days = 7, now = new Date()) {
  await ensureSchema(db);
  const d = n => new Date(now - n * 864e5).toISOString().slice(0, 10);
  const from = d(days - 1), prevFrom = d(2 * days - 1), seriesFrom = d(27);
  const [cur, prev, series, refs] = (await db.batch([
    db.prepare('SELECT slug, event, SUM(n) AS n FROM daily WHERE day >= ?1 GROUP BY slug, event').bind(from),
    db.prepare("SELECT slug, SUM(n) AS n FROM daily WHERE event = 'view' AND day >= ?1 AND day < ?2 GROUP BY slug").bind(prevFrom, from),
    db.prepare("SELECT day, slug, n FROM daily WHERE event = 'view' AND day >= ?1").bind(seriesFrom),
    db.prepare('SELECT slug, host, SUM(n) AS n FROM refs WHERE day >= ?1 GROUP BY slug, host ORDER BY n DESC').bind(from),
  ])).map(r => r.results || []);
  const apps = {};
  const get = slug => (apps[slug] ??= { view: 0, new: 0, return: 0, core: 0, prevView: 0, refs: [], series: Array(28).fill(0) });
  for (const r of cur) get(r.slug)[r.event] = Number(r.n);
  for (const r of prev) get(r.slug).prevView = Number(r.n);
  for (const r of series) { const i = 27 - Math.round((new Date(d(0)) - new Date(r.day)) / 864e5); if (i >= 0 && i < 28) get(r.slug).series[i] += Number(r.n); }
  for (const r of refs) { const a = get(r.slug); if (a.refs.length < 5) a.refs.push({ host: r.host, n: Number(r.n) }); }
  return { from, to: d(0), days, apps };
}
async function readOr(env, name, fallback) { try { return (await read(env, name)).data; } catch { return fallback; } }

const isB64Jpeg = s => typeof s === 'string' && s.startsWith('/9j/') && s.length < 12e6;

export async function onRequest({ request, env, params }) {
  if (!env.LAB_PASSWORD || env.LAB_PASSWORD.length < 12 || !env.GITHUB_TOKEN) return json({ error: 'panel not configured' }, 503);
  const route = (params.path || []).join('/');
  const method = request.method;
  if (method !== 'GET' && request.headers.get('x-lab') !== '1') return json({ error: 'bad request' }, 400);
  const body = method === 'POST' ? await request.json().catch(() => ({})) : {};

  if (method === 'POST' && route === 'login') {
    const ok = sameBytes(await sha256(String(body.password ?? '')), await sha256(env.LAB_PASSWORD));
    if (!ok) { await new Promise(r => setTimeout(r, 1500)); return json({ error: 'wrong password' }, 401); }
    return json({ ok: true }, 200, { 'set-cookie': cookie(await makeSession(env), SESSION_DAYS * 86400) });
  }
  // Machine access for the factory's digest: aggregated counts only, behind a bearer token.
  if (method === 'GET' && route === 'stats') {
    const tok = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!env.STATS_TOKEN || env.STATS_TOKEN.length < 20 || !sameBytes(await sha256(tok), await sha256(env.STATS_TOKEN))) return json({ error: 'unauthorized' }, 401);
    if (!env.METRICS) return json({ error: 'metrics database not bound' }, 503);
    const days = Math.min(90, Math.max(1, parseInt(new URL(request.url).searchParams.get('days'), 10) || 7));
    try { return json(await usageStats(env.METRICS, days)); } catch (e) { return json({ error: String(e.message || e) }, 502); }
  }
  if (method === 'POST' && route === 'logout') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  if (!(await validSession(request, env))) return json({ error: 'unauthorized' }, 401);

  try {
    if (method === 'GET' && route === 'state') {
      const [apps, ideas, runs, settings, briefs, suggestions] = await Promise.all(['apps', 'ideas', 'runs', 'settings', 'briefs', 'suggestions']
        .map(n => read(env, n).then(r => r.data, e => n === 'briefs' ? { activeId: null, versions: [] } : n === 'suggestions' ? [] : Promise.reject(e))));
      return json({ suggestions: suggestions.slice(-300), briefs, apps, ideas, runs: runs.slice(-200), settings });
    }
    if (method === 'POST' && route === 'check') {
      await update(env, 'apps', l => l.map(a => a.slug === body.slug ? { ...a, status: 'checked', checkedAt: new Date().toISOString() } : a), `checked ${body.slug}`);
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'ideas') {
      const title = str(body.title, 200);
      if (!title) return json({ error: 'title required' }, 400);
      const idea = { id: id(), title, instructions: str(body.instructions, 8000), status: 'queued', createdAt: new Date().toISOString() };
      await update(env, 'ideas', l => [...l, idea], `idea "${title}"`);
      return json({ ok: true, idea });
    }
    if (method === 'POST' && route === 'ideas/retry') {
      await update(env, 'ideas', l => l.map(i => i.id === body.id && i.status === 'failed' ? { ...i, status: 'queued', error: undefined } : i), `retry idea ${body.id}`);
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'ideas/delete') {
      await update(env, 'ideas', l => l.filter(i => !(i.id === body.id && ['queued', 'failed'].includes(i.status))), `delete idea ${body.id}`);
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'change') {
      const text = str(body.text, 8000);
      if (!text) return json({ error: 'text required' }, 400);
      const cr = { id: id(), text, status: 'queued', createdAt: new Date().toISOString() };
      await update(env, 'apps', l => l.map(a => a.slug === body.slug ? { ...a, changeRequests: [...(a.changeRequests || []), cr] } : a), `change request for ${body.slug}`);
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'briefs') {
      const text = str(body.text, 20000), title = str(body.title, 120) || 'Untitled';
      if (!text) return json({ error: 'text required' }, 400);
      const b = await update(env, 'briefs', d => {
        const n = Math.max(0, ...d.versions.map(v => parseInt(v.id.slice(1), 10) || 0)) + 1;
        return { activeId: 'b' + n, versions: [...d.versions, { id: 'b' + n, title, text, note: str(body.note, 300), createdAt: new Date().toISOString() }] };
      }, `brief "${title}"`);
      return json({ ok: true, activeId: b.activeId });
    }
    if (method === 'POST' && route === 'briefs/activate') {
      await update(env, 'briefs', d => ({ ...d, activeId: d.versions.some(v => v.id === body.id) ? body.id : d.activeId }), `activate brief ${body.id}`);
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'suggestions/accept') {
      let picked;
      await update(env, 'suggestions', l => l.map(x => x.id === body.id && x.status === 'pending' ? (picked = { ...x, status: 'accepted', decidedAt: new Date().toISOString() }) : x), `accept suggestion ${body.id}`);
      if (!picked) return json({ error: 'not pending' }, 409);
      const note = str(body.note, 2000);
      const instructions = [picked.details, note && `Owner's notes: ${note}`,
        picked.name ? `Suggested by a visitor, ${picked.name}: credit them in README.md ("Idea suggested by ${picked.name}").` : 'Suggested by an anonymous visitor: mention "Idea suggested by a visitor" in README.md.']
        .filter(Boolean).join('\n\n');
      const idea = { id: id(), title: picked.title, instructions, status: 'queued', createdAt: new Date().toISOString(), suggestionId: picked.id };
      await update(env, 'ideas', l => [...l, idea], `idea from suggestion "${picked.title}"`);
      return json({ ok: true, idea });
    }
    if (method === 'POST' && route === 'suggestions/decline') {
      await update(env, 'suggestions', l => l.map(x => x.id === body.id && x.status === 'pending' ? { ...x, status: 'declined', decidedAt: new Date().toISOString() } : x), `decline suggestion ${body.id}`);
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'settings') {
      const patch = Object.fromEntries(Object.entries(body).filter(([k]) => SETTINGS_KEYS.includes(k)));
      const settings = await update(env, 'settings', s => ({ ...s, ...patch }), `settings ${Object.keys(patch).join(',')}`);
      return json({ ok: true, settings });
    }
    if (method === 'GET' && route === 'growth') {
      const [settings, apps, launch, digest] = await Promise.all([read(env, 'settings').then(r => r.data), read(env, 'apps').then(r => r.data),
        readOr(env, 'launch', []), readOr(env, 'digest', { latest: null })]);
      const g = cleanGrowth(settings.growth || {});
      let usage = null, usageError = env.METRICS ? null : 'The METRICS D1 database is not bound to this Pages project yet.';
      if (env.METRICS) try { usage = await usageStats(env.METRICS, 7); } catch (e) { usageError = String(e.message || e); }
      const verdicts = Object.fromEntries(apps.map(a => [a.slug, verdict(a, usage?.apps[a.slug], g)]));
      return json({ growth: g, usage, usageError, verdicts, launch: launch.slice(0, 60), digest: digest.latest || null });
    }
    if (method === 'POST' && route === 'growth/settings') {
      const settings = await update(env, 'settings', s => ({ ...s, growth: cleanGrowth(body, s.growth || {}) }), 'growth settings');
      return json({ ok: true, growth: settings.growth });
    }
    if (method === 'POST' && route === 'launch/update') {
      const status = ['posted', 'rejected', 'draft'].includes(body.status) ? body.status : null;
      if (!status) return json({ error: 'bad status' }, 400);
      const url = str(body.postedUrl, 500);
      let found = false;
      await update(env, 'launch', l => l.map(k => k.id !== body.kitId ? k : { ...k, posts: k.posts.map(p => p.id !== body.postId ? p
        : (found = true, { ...p, status, decidedAt: new Date().toISOString(), ...(url && /^https?:\/\//.test(url) ? { postedUrl: url } : {}) })) }),
        `launch ${status} ${String(body.kitId).slice(0, 40)}`);
      return found ? json({ ok: true }) : json({ error: 'post not found' }, 404);
    }
    if (method === 'GET' && route === 'photos') return json({ photos: await readGallery(env) });
    if (method === 'POST' && route === 'photos/upload') {
      if (!isB64Jpeg(body.full) || !isB64Jpeg(body.small)) return json({ error: 'expected two JPEG images' }, 400);
      const pid = new Date().toISOString().slice(0, 10) + '-' + id();
      const photo = { id: pid, src: `${GALLERY}/${pid}.jpg`, thumb: `${GALLERY}/${pid}-s.jpg`,
        w: Math.round(+body.w) || 0, h: Math.round(+body.h) || 0, album: str(body.album, 40) || 'Off the clock',
        caption: str(body.caption, 300), date: str(body.date, 30) || new Date().toISOString() };
      await commitGallery(env, { files: [{ path: photo.src, base64: body.full }, { path: photo.thumb, base64: body.small }],
        mutate: g => [photo, ...g], message: `Gallery: add photo to ${photo.album}` });
      return json({ ok: true, photo });
    }
    if (method === 'POST' && route === 'photos/update') {
      await commitGallery(env, { mutate: g => g.map(p => p.id === body.id ? { ...p,
        ...(body.album !== undefined ? { album: str(body.album, 40) || p.album } : {}),
        ...(body.caption !== undefined ? { caption: str(body.caption, 300) } : {}) } : p), message: 'Gallery: edit photo' });
      return json({ ok: true });
    }
    if (method === 'POST' && route === 'photos/delete') {
      const g = await readGallery(env); const p = g.find(x => x.id === body.id);
      if (!p) return json({ error: 'not found' }, 404);
      await commitGallery(env, { removePaths: [p.src, p.thumb], mutate: list => list.filter(x => x.id !== body.id), message: 'Gallery: remove photo' });
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
}
