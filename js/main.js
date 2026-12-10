// This file runs entirely in the visitor's browser. No server, no build step —
// just plain JavaScript that manipulates the HTML/CSS we already wrote.

// --------------------------------------------------------------------------
// 1. FOOTER YEAR
// Small but a nice habit: never hardcode a year you'll forget to update.
// --------------------------------------------------------------------------
document.getElementById('year').textContent = new Date().getFullYear();

// --------------------------------------------------------------------------
// 2. THEME TOGGLE
// Supports a light/dark switch with persistence across visits.
// --------------------------------------------------------------------------
const themeToggle = document.getElementById('themeToggle');
const themeLabel = themeToggle.querySelector('.theme-toggle__label');
const prefersLightScheme = window.matchMedia('(prefers-color-scheme: light)');
const storedTheme = localStorage.getItem('portfolio-theme');

function applyTheme(theme) {
  const isLight = theme === 'light';
  document.body.classList.toggle('light-theme', isLight);
  document.documentElement.style.colorScheme = isLight ? 'light' : 'dark';
  themeToggle.classList.toggle('is-active', isLight);
  themeToggle.setAttribute('aria-pressed', String(isLight));
  themeToggle.setAttribute('title', isLight ? 'Switch to dark mode' : 'Switch to light mode');
  themeLabel.textContent = isLight ? 'On' : 'Off';
  document.querySelector('meta[name="theme-color"]').setAttribute('content', isLight ? '#f7f4ee' : '#10151c');
}

if (storedTheme) {
  applyTheme(storedTheme);
} else {
  applyTheme(prefersLightScheme.matches ? 'light' : 'dark');
}

themeToggle.addEventListener('click', () => {
  const nextTheme = document.body.classList.contains('light-theme') ? 'dark' : 'light';
  localStorage.setItem('portfolio-theme', nextTheme);
  applyTheme(nextTheme);
});

// --------------------------------------------------------------------------
// 3. MOBILE NAV TOGGLE
// The hamburger button adds/removes a CSS class; the actual show/hide
// behaviour lives in style.css (.nav__links.is-open). JS just flips the switch.
// --------------------------------------------------------------------------
const navToggle = document.getElementById('navToggle');
const navLinks = document.getElementById('navLinks');

navToggle.addEventListener('click', () => {
  const isOpen = navLinks.classList.toggle('is-open');
  navToggle.setAttribute('aria-expanded', isOpen);
});

// Close the mobile menu automatically after tapping a link
navLinks.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    navLinks.classList.remove('is-open');
    navToggle.setAttribute('aria-expanded', false);
  });
});

// --------------------------------------------------------------------------
// 4. SCROLL PROGRESS BAR + RIDGE-LINE DRAWING
// Both driven by the same number: how far down the page you've scrolled,
// as a percentage (0 to 100).
// --------------------------------------------------------------------------
const scrollProgress = document.getElementById('scrollProgress');
const ridgePath = document.getElementById('ridgePath');
const ridgeHiker = document.getElementById('ridgeHiker');
const heroRidge = document.querySelector('.hero__ridge');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The ridge path has pathLength="1", so its dash offset runs from 1 (hidden) to
// 0 (fully drawn). A short intro draws the first stretch on load; scrolling
// through the hero draws the rest, with a glowing "hiker" dot at the tip.
const RIDGE_INTRO = 0.22;
const ridgeTotal = ridgePath.getTotalLength();
let ridgeIntroDone = reduceMotion;

function drawRidge(progress) {
  ridgePath.style.strokeDashoffset = String(1 - progress);
  const p = ridgePath.getPointAtLength(progress * ridgeTotal);
  ridgeHiker.setAttribute('cx', p.x);
  ridgeHiker.setAttribute('cy', p.y);
  ridgeHiker.classList.toggle('is-on', progress > 0.01 && progress < 0.995);
}

function updateScrollEffects() {
  const scrollTop = window.scrollY;
  const docHeight = document.documentElement.scrollHeight - window.innerHeight;
  const scrollPercent = docHeight > 0 ? scrollTop / docHeight : 0;

  // Update the top progress bar's width
  scrollProgress.style.width = `${scrollPercent * 100}%`;

  if (reduceMotion) return;
  // Gentle parallax while the hero is on screen: far ranges lag behind.
  if (scrollTop < window.innerHeight * 1.5) heroRidge.style.setProperty('--ridge-shift', `${scrollTop * 0.35}px`);
  // Fully drawn by the time you've scrolled ~70% of a screen.
  if (ridgeIntroDone) drawRidge(RIDGE_INTRO + (1 - RIDGE_INTRO) * Math.min(scrollTop / (window.innerHeight * 0.7), 1));
}

window.addEventListener('scroll', updateScrollEffects, { passive: true });

if (reduceMotion) {
  drawRidge(1);
} else {
  // Intro: animate from hidden to the first stretch, then hand over to scrolling.
  ridgePath.classList.add('is-intro');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const target = RIDGE_INTRO + (1 - RIDGE_INTRO) * Math.min(window.scrollY / (window.innerHeight * 0.7), 1);
    ridgePath.style.strokeDashoffset = String(1 - target);
    const start = performance.now();
    (function followTip(now) {   // keep the hiker on the animated tip during the intro
      const len = 1 - parseFloat(getComputedStyle(ridgePath).strokeDashoffset);
      const p = ridgePath.getPointAtLength(Math.max(0, len) * ridgeTotal);
      ridgeHiker.setAttribute('cx', p.x); ridgeHiker.setAttribute('cy', p.y);
      ridgeHiker.classList.toggle('is-on', len > 0.01 && len < 0.995);
      if (now - start < 1500) requestAnimationFrame(followTip);
      else { ridgePath.classList.remove('is-intro'); ridgeIntroDone = true; updateScrollEffects(); }
    })(start);
  }));
}
updateScrollEffects(); // run once immediately, in case the page loads pre-scrolled

// --------------------------------------------------------------------------
// 5. FADE-IN-ON-SCROLL (IntersectionObserver)
// Rather than checking scroll position manually for every element (slow,
// fiddly math), IntersectionObserver lets the browser tell us efficiently
// when an element enters the viewport.
// --------------------------------------------------------------------------
const revealTargets = document.querySelectorAll(
  '.about__grid, .skills__grid, .work__grid, .trail__timeline, .contact__inner'
);
revealTargets.forEach((el) => el.classList.add('reveal'));

const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target); // only animate once
      }
    });
  },
  { threshold: 0.15 } // fire when 15% of the element is visible
);

revealTargets.forEach((el) => observer.observe(el));

// --------------------------------------------------------------------------
// 6. LAB: apps published by the autonomous app factory
// The list lives at apps.guillembarta.com/apps.json and grows on its own;
// we show the newest few here, so this section never needs a redeploy.
// --------------------------------------------------------------------------
(function loadLab() {
  const grid = document.getElementById('labGrid');
  const all = document.getElementById('labAll');
  if (!grid) return;
  const SHOW = 6;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const month = (iso) => iso ? new Date(iso).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';

  fetch('https://apps.guillembarta.com/apps.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((apps) => {
      if (!apps.length) { grid.innerHTML = '<p class="section__intro">The first app is on its way.</p>'; return; }
      grid.innerHTML = apps.slice(0, SHOW).map((a) => `
        <article class="work-card">
          ${a.thumb ? `<a class="work-card__thumb" href="https://apps.guillembarta.com/${encodeURIComponent(a.slug)}/" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><img src="https://apps.guillembarta.com/${esc(a.thumb)}" alt="" loading="lazy" onerror="this.parentNode.remove()"></a>` : ''}
          <div class="work-card__meta">Built autonomously · ${esc(month(a.createdAt))}</div>
          <h3>${esc(a.name)}</h3>
          <p>${esc(a.description)}</p>
          <ul class="tag-list tag-list--small">${(a.tags || []).slice(0, 3).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          <a href="https://apps.guillembarta.com/${encodeURIComponent(a.slug)}/" class="work-card__link" target="_blank" rel="noopener">Open the app →</a>
        </article>`).join('');
      if (all) all.textContent = apps.length > SHOW ? `See all ${apps.length} apps →` : 'Open the app gallery →';
    })
    .catch(() => {
      grid.innerHTML = '<p class="section__intro">The app list could not load right now.</p>';
    });
})();

// --------------------------------------------------------------------------
// 7. OFF THE CLOCK: photo tunnel
// Photos (uploaded from the private /lab panel) are listed in
// assets/gallery/gallery.json. Each photo sits on one of four arms (up, right,
// down, left) at some depth; scrolling through the section moves the "camera"
// forward, so photos grow and slide outward from the vanishing point.
// --------------------------------------------------------------------------
(function photoTunnel() {
  const tunnel = document.getElementById('tunnel');
  const stage = document.getElementById('tunnelStage');
  const tabs = document.getElementById('trailTabs');
  if (!tunnel) return;
  const header = document.querySelector('.site-header');
  const syncHeader = () => tunnel.style.setProperty('--header-h', `${header ? header.offsetHeight : 0}px`);
  syncHeader(); window.addEventListener('resize', syncHeader);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let photos = [], current = [], items = [], album = null, drift = 0, last = performance.now(), visible = false, hover = false;

  fetch('assets/gallery/gallery.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      photos = list.filter((p) => p.thumb && p.src);
      if (!photos.length) return;                 // no photos yet: keep the plain activity tags
      const albums = [...new Set(photos.map((p) => p.album))];
      tabs.innerHTML = ['All', ...albums].map((a) => {
        const n = a === 'All' ? photos.length : photos.filter((p) => p.album === a).length;
        return `<button class="trail__tab" role="tab" data-album="${esc(a)}">${esc(a)}<small>${n}</small></button>`;
      }).join('');
      tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-album]'); if (b) show(b.dataset.album); });
      tunnel.hidden = false;
      if (still) tunnel.classList.add('is-static');
      show('All');
      new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(tunnel);
      requestAnimationFrame(frame);
    })
    .catch(() => {});

  function show(name) {
    album = name;
    tabs.querySelectorAll('[data-album]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.album === name)));
    current = name === 'All' ? photos : photos.filter((p) => p.album === name);
    document.getElementById('tunnelAlbum').textContent = name === 'All' ? 'Off the clock' : name;
    document.getElementById('tunnelCount').textContent = `${current.length} photo${current.length === 1 ? '' : 's'}`;
    stage.querySelectorAll('.tunnel__photo').forEach((el) => el.remove());
    // Repeat small albums so the tunnel never looks empty (at least 16 slots).
    const slots = Math.max(current.length, still ? current.length : 16);
    items = Array.from({ length: slots }, (_, i) => {
      const p = current[i % current.length];
      const el = document.createElement('button');
      el.className = 'tunnel__photo';
      el.setAttribute('aria-label', p.caption ? `Open photo: ${p.caption}` : `Open photo ${(i % current.length) + 1}`);
      if (i >= current.length) el.tabIndex = -1;  // repeats are decoration for keyboard users
      el.innerHTML = `<img src="${esc(p.thumb)}" alt="${esc(p.caption)}" decoding="async">`;
      el.addEventListener('click', () => openLightbox(i % current.length));
      el.addEventListener('mouseenter', () => { hover = true; });
      el.addEventListener('mouseleave', () => { hover = false; });
      stage.appendChild(el);
      const ratio = p.w && p.h ? p.w / p.h : 1.5;
      return { el, arm: i % 4, slot: Math.floor(i / 4) + (i % 4) * 0.25, ratio };
    });
    drift = 0;
    layout();
  }

  function layout() {
    if (still || !items.length) return;
    const W = stage.clientWidth, H = stage.clientHeight, cx = W / 2, cy = H / 2;
    const base = Math.min(Math.max(Math.min(W, H) * 0.34, 150), 340);   // photo size when nearest
    const R = Math.min(W, H) * 0.08;                                   // inner edge distance when nearest... scaled below
    const reach = Math.min(W / 2, H / 2) * 0.62;                       // how far out the nearest photos sit
    const depthStep = 1, rows = Math.ceil(items.length / 4), L = rows * depthStep;
    const rect = tunnel.getBoundingClientRect();
    const track = tunnel.offsetHeight - H;
    const p = track > 0 ? Math.min(Math.max(-rect.top / track, 0), 1) : 0;
    const travel = p * L * 1.5 + drift;
    const F = 1.1;                                                      // focal length in depth units
    for (const it of items) {
      let z = (it.slot - travel) % L; if (z < 0) z += L;                // 0 = nearest, L = farthest
      const s = F / (F + z * 1.6);
      const h0 = it.ratio >= 1 ? base / it.ratio : Math.min(base / it.ratio, base * 1.3);
      const w0 = h0 * it.ratio;
      const w = w0 * s, hgt = h0 * s, r = R + reach * s;
      let x, y;
      if (it.arm === 0) { x = cx - w / 2; y = cy - r - hgt; }
      else if (it.arm === 1) { x = cx + r; y = cy - hgt / 2; }
      else if (it.arm === 2) { x = cx - w / 2; y = cy + r; }
      else { x = cx - r - w; y = cy - hgt / 2; }
      const fadeIn = Math.min(1, (L - z) / (depthStep * 1.2));          // appear softly in the distance
      const fadeOut = Math.min(1, z / 0.35);                              // dissolve just before passing the camera
      it.el.style.width = `${w0}px`; it.el.style.height = `${h0}px`;
      it.el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s})`;
      it.el.style.opacity = String(Math.max(0, Math.min(fadeIn, fadeOut)));
      it.el.style.zIndex = String(1000 - Math.round(z * 100));
      it.el.style.pointerEvents = fadeOut < 0.3 || fadeIn < 0.3 ? 'none' : 'auto';
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (visible && !hover && !lightbox.open) drift += dt * 0.12;          // slow idle drift keeps it alive
    if (visible) layout();
    requestAnimationFrame(frame);
  }
  window.addEventListener('resize', layout);

  // ----- lightbox -----
  const lightbox = document.getElementById('lightbox');
  const lbImg = document.getElementById('lbImg');
  let idx = 0;
  function openLightbox(i) { idx = i; paint(); if (!lightbox.open) lightbox.showModal(); }
  function paint() {
    const p = current[idx];
    lbImg.src = p.src; lbImg.alt = p.caption || '';
    document.getElementById('lbCaption').textContent = p.caption || '';
    const d = p.date ? new Date(p.date).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';
    document.getElementById('lbMeta').textContent = [p.album, d, `${idx + 1} / ${current.length}`].filter(Boolean).join(' · ');
  }
  const step = (d) => { idx = (idx + d + current.length) % current.length; paint(); };
  document.getElementById('lbPrev').onclick = () => step(-1);
  document.getElementById('lbNext').onclick = () => step(1);
  document.getElementById('lbClose').onclick = () => lightbox.close();
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) lightbox.close(); });
  lightbox.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
  let x0 = null;
  lightbox.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  lightbox.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1); x0 = null; });
})();

// --------------------------------------------------------------------------
// 8. SUGGEST AN APP (mailbox): posts to /api/suggest (Cloudflare Pages Function)
// --------------------------------------------------------------------------
(function suggestBox() {
  const dlg = document.getElementById('suggestDlg');
  if (!dlg) return;
  const form = document.getElementById('suggestForm'), msg = document.getElementById('sgMsg'), send = document.getElementById('sgSend');
  let openedAt = 0;
  const say = (text, error) => { msg.textContent = text; msg.classList.toggle('is-error', !!error); };
  document.getElementById('suggestOpen').addEventListener('click', () => { form.reset(); say(''); send.disabled = false; openedAt = Date.now(); dlg.showModal(); });
  document.getElementById('sgCancel').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('sgTitle').value.trim();
    if (title.length < 3) { say('Please give your idea a short title.', true); return; }
    send.disabled = true; say('Sending…');
    try {
      const r = await fetch('/api/suggest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        title, details: document.getElementById('sgDetails').value, name: document.getElementById('sgName').value,
        website: document.getElementById('sgWebsite').value, t: Date.now() - openedAt }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong.');
      say('Thanks! Your idea is in the mailbox.');
      setTimeout(() => dlg.close(), 1800);
    } catch (err) { say(err.message, true); send.disabled = false; }
  });
})();
