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
