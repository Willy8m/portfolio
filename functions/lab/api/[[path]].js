// Private control-panel API for the app factory: /lab/api/*
// Protected twice: Cloudflare Access in front of /lab, and here we verify the
// Access JWT ourselves (fails closed, e.g. on *.pages.dev preview URLs).
// Env (Pages > Settings > Variables and Secrets):
//   GITHUB_TOKEN        secret: fine-grained PAT, Contents read/write on STATE_REPO only
//   ACCESS_TEAM_DOMAIN  e.g. yourteam.cloudflareaccess.com
//   ACCESS_AUD          Access application AUD tag
//   ALLOWED_EMAIL       optional: only this email may use the API
//   STATE_REPO          optional, default Willy8m/app-factory

const AUTHOR = { name: 'Guillem Barta', email: '97833203+Willy8m@users.noreply.github.com' };
const SETTINGS_KEYS = ['paused', 'runNow', 'model', 'runHours', 'blockedHours', 'maxBudgetUsdPerRun', 'monthlyBudgetUsd', 'maxMinutesPerRun', 'improveEvery'];

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

// ---------- Access JWT ----------
const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
let certCache = { at: 0, keys: [] };

async function verifyAccess(request, env) {
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const [h, p, s] = token.split('.');
  const header = JSON.parse(new TextDecoder().decode(b64url(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64url(p)));
  if (Date.now() - certCache.at > 3600e3) {
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    certCache = { at: Date.now(), keys: (await r.json()).keys };
  }
  const jwk = certCache.keys.find(k => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
  const aud = [].concat(payload.aud);
  if (!ok || !aud.includes(env.ACCESS_AUD) || payload.exp * 1000 < Date.now()) return null;
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  if (env.ALLOWED_EMAIL && payload.email?.toLowerCase() !== env.ALLOWED_EMAIL.toLowerCase()) return null;
  return payload.email || 'unknown';
}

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
export async function onRequest({ request, env, params }) {
  const email = await verifyAccess(request, env).catch(() => null);
  if (!email) return json({ error: 'unauthorized' }, 401);
  if (!env.GITHUB_TOKEN) return json({ error: 'GITHUB_TOKEN not configured' }, 500);

  const route = (params.path || []).join('/');
  const method = request.method;
  if (method !== 'GET' && request.headers.get('x-lab') !== '1') return json({ error: 'bad request' }, 400);
  const body = method === 'POST' ? await request.json().catch(() => ({})) : {};

  try {
    if (method === 'GET' && route === 'state') {
      const [apps, ideas, runs, settings] = await Promise.all(['apps', 'ideas', 'runs', 'settings'].map(n => read(env, n).then(r => r.data)));
      return json({ me: email, apps, ideas, runs: runs.slice(-200), settings });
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
    if (method === 'POST' && route === 'settings') {
      const patch = Object.fromEntries(Object.entries(body).filter(([k]) => SETTINGS_KEYS.includes(k)));
      const settings = await update(env, 'settings', s => ({ ...s, ...patch }), `settings ${Object.keys(patch).join(',')}`);
      return json({ ok: true, settings });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
}
