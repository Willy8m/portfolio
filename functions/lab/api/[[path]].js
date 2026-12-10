// Private control-panel API for the app factory: /lab/api/*
// Access: a single owner password (no third-party login). A successful login sets a
// signed, HttpOnly session cookie valid for 30 days; changing the password logs everyone out.
// Env (Pages > Settings > Variables and Secrets):
//   GITHUB_TOKEN   secret: fine-grained PAT, Contents read/write on STATE_REPO only
//   LAB_PASSWORD   secret: the panel password (min 12 chars)
//   STATE_REPO     optional, default Willy8m/app-factory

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
  if (method === 'POST' && route === 'logout') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  if (!(await validSession(request, env))) return json({ error: 'unauthorized' }, 401);

  try {
    if (method === 'GET' && route === 'state') {
      const [apps, ideas, runs, settings, briefs] = await Promise.all(['apps', 'ideas', 'runs', 'settings', 'briefs']
        .map(n => read(env, n).then(r => r.data, e => n === 'briefs' ? { activeId: null, versions: [] } : Promise.reject(e))));
      return json({ briefs, apps, ideas, runs: runs.slice(-200), settings });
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
