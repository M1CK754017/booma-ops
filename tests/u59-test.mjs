import { need as __need } from "./need.mjs";
// Update 59: app emblem as the home-screen / browser icon; icons load without signing in.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
const sharp = __need("sharp");
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), SESSION_SECRET: "q".repeat(40) };
const ctx = { waitUntil() {} };
const get = (p) => worker.fetch(new Request("https://t" + p), env, ctx);
for (const [p, size] of [["/apple-touch-icon.png", 180], ["/apple-touch-icon-precomposed.png", 180], ["/icon-192.png", 192], ["/favicon-32.png", 32], ["/favicon.ico", 32]]) {
  const r = await get(p); assert.equal(r.status, 200, p); assert.match(r.headers.get("Content-Type"), /png/);
  const m = await sharp(Buffer.from(await r.arrayBuffer())).metadata(); assert.equal(m.width, size, p);
}
const man = await get("/forms/manifest.webmanifest"); assert.equal(man.status, 200); assert.match(man.headers.get("Content-Type"), /manifest/);
const mj = await man.json(); assert.equal(mj.short_name, "Booma"); assert.equal(mj.icons[0].src, "/icon-192.png");
const login = await (await get("/forms/")).text();
assert.match(login, /rel="apple-touch-icon" href="\/apple-touch-icon.png"/); assert.match(login, /<img class="mark" src="\/apple-touch-icon.png"/);
assert.match(await (await get("/forms/app.js")).text(), /Sign in/, "other files still need signing in");
console.log("✓ icons + manifest load signed out; sign-in page shows the emblem and links the icons");
console.log("\nAll update 59 checks passed.");
