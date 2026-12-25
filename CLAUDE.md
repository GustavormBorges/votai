# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Votaí: group voting rooms with secret ballots (pick a book/movie/etc. for a club). Live at https://gustavormborges.github.io/votai/. UI text, comments, README and commit messages are in Brazilian Portuguese — keep it that way.

## Running

No build, no linter, no root package.json (the only one is `tests/rules/package.json`, dev-only). Plain HTML/CSS/JS served as static files; `main` branch root is published by GitHub Pages, so **pushing to `main` deploys**.

- Local: serve the folder with any static server (e.g. `python -m http.server`) and open `http://localhost:PORT/?emu=1`. `?emu=1` (only on localhost/127.0.0.1) switches to the Firebase emulators (auth `127.0.0.1:9099`, Firestore `127.0.0.1:8080`, project `demo-votai`) and `&push=<url>` points at a local push worker.

## Tests

- `node --test "tests/*.test.mjs"`: plain Node, no install (syntax, themes in sync between app and worker, PIN/nick helpers, version consistency, worker helpers).
- `npm ci --prefix tests/rules` once, then `npm test --prefix tests/rules`: Firestore rules on the emulator (needs a recent Java and port 8080 free). Always project `demo-votai*`, never production. Each file gets its own project id, so files run in parallel.
- There are no browser tests in the repo; check UI changes by hand with `?emu=1`.
- Every rule change needs a test in `tests/rules/`.

## Release versioning

GitHub Pages caches files ~10 min, so assets are cache-busted by a version string. On each release run `node scripts/bump.mjs vN` (changes every spot) and `node scripts/bump.mjs --check` (fails if they differ). The spots:
- `sw.js` → `const VERSION = 'vN'` (also names the offline cache)
- `index.html` → `app.js?v=N`, `manifest.webmanifest?v=N`
- `app.js` → `import * as CFG from './config.js?v=N'`

The service worker fetches navigations with `cache: 'no-cache'` so a new `index.html` shows up immediately.

**Pushing publishes only the site.** `firestore.rules` is deployed by hand (Firebase console > Firestore > Rules) and `worker/votai-push.js` by hand (Cloudflare dashboard). Say so in the commit/report when a change needs it.

## Architecture

- `index.html`: markup **and all CSS**, including the 8 per-theme layouts (books = library card, movies/series = posters, games = pixel, music = vinyl, food = fast food, travel = postcard, free = list).
- `app.js` (~2250 lines, one ES module, Firebase SDK imported from gstatic CDN): sections marked `/* ===== name ===== */` — utilidades, temas, Firebase, estado, recentes, lixeira, rotas, tela de configuração, home, entrar na sala, sala ao vivo (rendering), ações (writes), eventos (delegated handlers), início. Global state lives in `S`; room data arrives via `onSnapshot` listeners stored in `S.unsub`. Routing is `?sala=CODE` + `history.pushState` → `route()`. Rendering is template strings into `#app`; always escape user text with `esc()`.
- `firestore.rules`: **the real security layer** — everything is client-side, so every privacy guarantee (who nominated what, ballots, PIN check, deadlines by server time, allowed cover URL hosts) is enforced here. Any new field or write path in `app.js` needs a matching rule change, and since rules are deployed by hand the app must keep working with the rules still live (see the `proofs`/`tries` fallback in `doJoin`). Room status only moves along `stepOk`. Data model is documented at the top of the file: `rooms/{code}` with subcollections `nicks`, `pins` (unreadable; rules compare the PIN), `tries` (PIN throttle, 1 attempt per 10 s per nick), `gone` (tombstone: a deleted code can't be recreated), `uids`, `items` (no owner), `secret` (owner-only until the host reveals at the end of the session), `ballots` (owner-only; the host can list them once voting closes: tally, result, done), `voted`, `reads`, `disq`, `shelf`, `rates`, `prog`, `proofs`.
- `worker/votai-push.js`: Cloudflare Worker + KV (free tier). `fetch` handles push subscriptions (`handleSub`), notification requests (`handleNotify`) and `/vapid`; `scheduled` (cron every 10 min) closes expired votes, sends reminders and meeting notices. It talks to Firestore via REST with an anonymous token and generates its own VAPID keys in KV. Deployed separately (Cloudflare dashboard), not by pushing.
- `sw.js`: notifications/push display, notification click, offline copy of the page.
- `config.js`: public Firebase config + `pushServer` URL (safe to be public; rules protect data).

## Design rules (from the owner)

- Everything straight (nothing rotated/tilted), rounded corners.
- Host controls go at the end of the page, never sticky/fixed on screen.
- Opened synopsis: wide card, cover beside it, background in the cover's colors — same in every theme.
- Respect `prefers-reduced-motion` (`reduceMotion()`): no animations, no vibration.
- Nominations hidden until voting are only blurred on screen (data is still readable) — don't present it as security.
- The host moves a room to a 7-day trash (`trashedAt`, restorable). "Apagar de vez" is irreversible (no backup on the free Firebase plan). There is no server purge: expired rooms are deleted when the host opens Home on the device that trashed them (`sweepTrash`).
