// Public app-suggestion mailbox: POST /api/suggest
// Visitors (portfolio Lab section and apps.guillembarta.com) send an idea; it lands in
// state/suggestions.json of the private factory repo, where the owner accepts or
// declines it from /lab. No email or other contact data is collected.
// Spam defences: honeypot field, minimum time on the form, length/link limits,
// a cap on pending suggestions.

const AUTHOR = { name: 'Guillem Barta', email: '97833203+Willy8m@users.noreply.github.com' };
const ORIGINS = ['https://guillembarta.com', 'https://www.guillembarta.com', 'https://apps.guillembarta.com'];
const MAX_PENDING = 100;

function cors(request) {
  const o = request.headers.get('origin');
  return ORIGINS.includes(o) ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' } : {};
}
const reply = (request, data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(request) },
});

function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.STATE_REPO || 'Willy8m/app-factory'}/contents/state/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json',
      'user-agent': 'suggest-mailbox', 'x-github-api-version': '2022-11-28', ...(init.headers || {}) },
  });
}
const decode = b64 => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), c => c.charCodeAt(0))));
const encode = obj => { const b = new TextEncoder().encode(JSON.stringify(obj, null, 2) + '\n'); let s = ''; b.forEach(x => s += String.fromCharCode(x)); return btoa(s); };
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export async function onRequestPost({ request, env }) {
  if (!env.GITHUB_TOKEN) return reply(request, { error: 'mailbox closed' }, 503);
  if (!ORIGINS.includes(request.headers.get('origin'))) return reply(request, { error: 'forbidden' }, 403);
  const body = await request.json().catch(() => null);
  if (!body) return reply(request, { error: 'bad request' }, 400);
  // Bots fill every field and submit instantly; pretend success so they don't adapt.
  if (body.website || !(Number(body.t) >= 3000)) return reply(request, { ok: true });

  const title = clean(body.title, 120), details = clean(body.details, 2000), name = clean(body.name, 60);
  if (title.length < 3) return reply(request, { error: 'Please give your idea a short title.' }, 400);
  if ((`${title} ${details} ${name}`.match(/https?:\/\//g) || []).length > 2) return reply(request, { error: 'Too many links.' }, 400);

  const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, details, name,
    status: 'pending', createdAt: new Date().toISOString(), from: request.headers.get('origin') || '' };
  for (let i = 0; i < 5; i++) {
    const r = await gh(env, 'suggestions.json?ref=main');
    let list = [], sha;
    if (r.ok) { const j = await r.json(); list = decode(j.content); sha = j.sha; }
    else if (r.status !== 404) return reply(request, { error: 'mailbox unavailable' }, 502);
    if (list.filter(s => s.status === 'pending').length >= MAX_PENDING) return reply(request, { error: 'The mailbox is full right now. Please try again in a few days.' }, 429);
    if (list.some(s => s.status === 'pending' && s.title.toLowerCase() === title.toLowerCase())) return reply(request, { ok: true });
    const w = await gh(env, 'suggestions.json', { method: 'PUT', body: JSON.stringify({
      message: `mailbox: suggestion "${title.slice(0, 60)}"`, content: encode([...list, entry]), sha, author: AUTHOR, committer: AUTHOR }) });
    if (w.ok) return reply(request, { ok: true });
    if (w.status !== 409 && w.status !== 422) return reply(request, { error: 'mailbox unavailable' }, 502);
  }
  return reply(request, { error: 'Busy, please try again.' }, 503);
}
