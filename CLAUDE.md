# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Votaí: group voting rooms with secret ballots (pick a book/movie/etc. for a club). Live at https://gustavormborges.github.io/votai/. UI text, comments, README and commit messages are in Brazilian Portuguese — keep it that way.

## Running

No build, no package.json, no linter. Plain HTML/CSS/JS served as static files; `main` branch root is published by GitHub Pages, so **pushing to `main` deploys**.

- Local: serve the folder with any static server (e.g. `python -m http.server`) and open `http://localhost:PORT/?emu=1`. `?emu=1` (only on localhost/127.0.0.1) switches to the Firebase emulators (auth `127.0.0.1:9099`, Firestore `127.0.0.1:8080`, project `demo-votai`) and `&push=<url>` points at a local push worker.
- Tests (199 rules, 160 browser, 36 push) are **not in this repo**; there is no test command here.

## Release versioning

GitHub Pages caches files ~10 min, so assets are cache-busted by a version string that must be bumped together on each release:
- `sw.js` → `const VERSION = 'vN'` (also names the offline cache)
- `index.html` → `app.js?v=N`, `manifest.webmanifest?v=N`
- `app.js` → `import * as CFG from './config.js?v=N'`

The service worker fetches navigations with `cache: 'no-cache'` so a new `index.html` shows up immediately.

## Architecture

- `index.html`: markup **and all CSS**, including the 8 per-theme layouts (books = library card, movies/series = posters, games = pixel, music = vinyl, food = fast food, travel = postcard, free = list).
- `app.js` (~2200 lines, one ES module, Firebase SDK imported from gstatic CDN): sections marked `/* ===== name ===== */` — utilidades, temas, Firebase, estado, recentes, rotas, home, entrar na sala, sala ao vivo (rendering), ações (writes), eventos (delegated handlers), início. Global state lives in `S`; room data arrives via `onSnapshot` listeners stored in `S.unsub`. Routing is `?sala=CODE` + `history.pushState` → `route()`. Rendering is template strings into `#app`; always escape user text with `esc()`.
- `firestore.rules`: **the real security layer** — everything is client-side, so every privacy guarantee (who nominated what, ballots, PIN check, deadlines by server time, allowed cover URL hosts) is enforced here. Any new field or write path in `app.js` needs a matching rule change. Data model is documented at the top of the file: `rooms/{code}` with subcollections `nicks`, `pins` (unreadable; rules compare the PIN), `uids`, `items` (no owner), `secret` (owner-only), `ballots` (owner-only; host reads only during tally), `voted`, `reads`, `disq`, `shelf`, `rates`, `prog`, `proofs`.
- `worker/votai-push.js`: Cloudflare Worker + KV (free tier). `fetch` handles push subscriptions (`handleSub`), notification requests (`handleNotify`) and `/vapid`; `scheduled` (cron every 10 min) closes expired votes, sends reminders and meeting notices. It talks to Firestore via REST with an anonymous token and generates its own VAPID keys in KV. Deployed separately (Cloudflare dashboard), not by pushing.
- `sw.js`: notifications/push display, notification click, offline copy of the page.
- `config.js`: public Firebase config + `pushServer` URL (safe to be public; rules protect data).

## Design rules (from the owner)

- Everything straight (nothing rotated/tilted), rounded corners.
- Host controls go at the end of the page, never sticky/fixed on screen.
- Opened synopsis: wide card, cover beside it, background in the cover's colors — same in every theme.
- Respect `prefers-reduced-motion` (`reduceMotion()`): no animations, no vibration.
- Nominations hidden until voting are only blurred on screen (data is still readable) — don't present it as security.
- Deleting a room is irreversible (no backup on the free Firebase plan).
