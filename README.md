# Guillem Barta González — Portfolio

A lightweight personal portfolio built with plain HTML, CSS, and JavaScript.

## Web status
- Live site: https://guillembarta.com/
- Status: Online
- Hosting: Cloudflare Pages
- Uptime: monitored and maintained for continuous availability

## What’s included
- Responsive single-page portfolio
- Light/dark theme toggle
- Downloadable CV PDF
- Clean, minimal design with subtle motion and scroll effects

## Project structure
```text
portfolio/
├── index.html
├── css/style.css
├── js/main.js
└── assets/
    ├── icon.svg
    └── CV.pdf
```

## Local preview
Open index.html directly in a browser, or serve the folder locally with:

```bash
python3 -m http.server 8000
```

Then visit http://localhost:8000/

## App usage counter (factory apps)
`functions/api/hit.js` receives cookie-free beacons from the apps on apps.guillembarta.com. It stores only daily totals per app and event, plus the referring site's host for page views, in a Cloudflare D1 database. No IPs, user agents, cookies or visitor ids are stored, and nothing is written to git. The panel at `/lab` shows the stats (`GET /lab/api/growth`). The app factory reads aggregates from `GET /lab/api/stats` with a bearer token.

Setup (Cloudflare dashboard):
1. Storage & Databases → D1 → Create database (any name). The free plan is enough and needs no card.
2. This Pages project → Settings → Bindings → Add → D1 database, variable name `METRICS`.
3. Settings → Variables and Secrets → add the secret `STATS_TOKEN` (20+ random characters). Put the same value in the Claude cloud environment as `FACTORY_STATS_TOKEN`.
4. Redeploy. The tables are created on the first hit.

Tests: `node tests/metrics.test.mjs` (node:sqlite stands in for D1).
