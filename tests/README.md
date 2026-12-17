# Booma Operations – automated tests

These check every update without touching anything live: HighLevel, Xero, Stripe, Square, mailboxes and
Cloudflare are replaced by stand-ins (`shims.mjs`, `fake-imap.mjs`, `fake-sockets.mjs`, `fake-puppeteer.mjs`).

- `npm test` runs every API test (`*-test.mjs`) and lists any that fail. `npm test -- u12` runs only matching files.
- Needs Node 22.5 or newer (they use the built-in `node:sqlite`).
- A few tests need extra packages that aren't installed by `npm install`: `npm i --no-save sharp pdf-lib`.
- Browser tests (`ui-*.mjs`): start `node --no-warnings tests/server.mjs` (http://localhost:8787, sign in as
  michael@boomapests.com.au / correct-horse-battery – a test-only account), then run one, e.g. `node tests/ui-u123.mjs`.
  They need Playwright (`npm i --no-save playwright` and `npx playwright install chromium`). Screenshots go to `tests/out/`.
- Demo copy (update 124): `BOOMA_DEMO=1 node --no-warnings tests/server.mjs` runs the local server as the demo (pretend services,
  made-up data), then `node tests/ui-u124.mjs`. `u124-test` needs `src/demo/seed-data.js` (made by `node scripts/demo/build-seed.mjs`).
- `u69-test` reads `wrangler.toml`, so it fails until that file is in the project.
