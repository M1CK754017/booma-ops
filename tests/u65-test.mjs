// Update 65: Settings › Business & branding (the shell's business details, app name, colours, logo, icon, number prefix).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { jobNumber } = await import(ROOT + "/src/lib/jobnumbers.js");
const B = await import(ROOT + "/src/lib/brand.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_ABN: "98 288 297 436", BUSINESS_EMAIL: "admin@boomapests.com.au", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_off", "office@b.com", "office", "Olive Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const get = (c, path, init = {}) => worker.fetch(new Request("https://t" + path, { ...init, headers: { ...(c ? { Cookie: c } : {}), ...(init.headers || {}) } }), env, ctx);
const J = async (c, path, method = "GET", body, type) => { const r = await get(c, path, { method, headers: body ? { "Content-Type": type || "application/json" } : {}, body: body ? (type ? body : JSON.stringify(body)) : undefined }); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const file = (p) => readFileSync(ROOT + "/public" + p, "utf8");
const png = (w, h, extra = 0) => { const u = new Uint8Array(33 + extra); u.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); const v = new DataView(u.buffer); v.setUint32(16, w); v.setUint32(20, h); return u; };

// ---------- Booma's copy is unchanged ----------
let r = await J(admin, "/api/settings/brand");
assert.equal(r.business.name, "Booma Pest Control"); assert.equal(r.business.prefix, "BPC"); assert.equal(r.business.phone, "1300 004 017");
assert.equal(r.branding.appName, "Booma Operations"); assert.equal(r.branding.shortName, "Booma"); assert.equal(r.branding.colour, "#159447"); assert.equal(r.branding.hasOwnLogo, false);
assert.equal((await J(office, "/api/settings/brand")).__status, 200, "office can read");
assert.equal((await J(tech, "/api/settings/brand")).__status, 403);
for (const p of ["/forms/app.js", "/forms/app.css", "/forms/index.html"]) assert.equal(await (await get(admin, p)).text(), file(p), p + " served exactly as the file");
let m = JSON.parse(await (await get(null, "/forms/manifest.webmanifest")).text());
assert.equal(m.name, "Booma Operations"); assert.equal(m.short_name, "Booma"); assert.equal(m.theme_color, "#159447");
assert.equal(jobNumber(26001), "BPC-J26001");
assert.equal((await J(admin, "/api/settings/quotes")).settings.prefix, "BPC-Q"); assert.equal((await J(admin, "/api/settings/invoicing")).settings.invoicePrefix, "BPC-INV");
console.log("✓ Booma's copy: same names, colour, prefix and files as before; office can read the settings, technicians can't");

// ---------- checks on save ----------
const good = { business: { name: "Coastal Termite Co", abn: "51 824 753 556", address: "1 Beach Rd, Redcliffe QLD 4020", phone: "07 3000 0000", email: "hello@coastal.example", website: "coastal.example", prefix: "ctc" },
  branding: { appName: "Coastal Ops", shortName: "Coastal", colour: "#1D4ED8", accent: "#f59e0b" } };
const bad = async (patch, re) => { const b = JSON.parse(JSON.stringify(good)); for (const [k, v] of Object.entries(patch)) b[k] = { ...b[k], ...v }; const x = await J(admin, "/api/settings/brand", "PUT", b); assert.equal(x.__status, 400, JSON.stringify(patch)); assert.match(x.error, re); };
await bad({ business: { name: 'Bob "the" Pest' } }, /quote marks/);
await bad({ business: { name: "" } }, /business name is needed/);
await bad({ business: { prefix: "C-T" } }, /letters and numbers only/);
await bad({ business: { abn: "123" } }, /11 digits/);
await bad({ business: { email: "nope" } }, /email/);
await bad({ branding: { colour: "#ffff00" } }, /too light/);
await bad({ branding: { colour: "blue" } }, /brand colour/);
await bad({ branding: { shortName: "A very long short name" } }, /too long/);
assert.equal((await J(office, "/api/settings/brand", "PUT", good)).__status, 403, "only an admin saves");
console.log("✓ refused: quote marks, empty name, odd prefix, short ABN, bad email, a colour too light for white writing, long short name; office can't save");

// ---------- another business ----------
r = await J(admin, "/api/settings/brand", "PUT", good);
assert.equal(r.__status, 200); assert.equal(r.business.prefix, "CTC"); assert.equal(r.branding.colour, "#1d4ed8");
const js = await (await get(admin, "/forms/app.js")).text(), css = await (await get(admin, "/forms/app.css")).text(), page = await (await get(admin, "/forms/")).text();
assert.doesNotMatch(js, /\bBooma\b/); assert.match(js, /Coastal Termite Co/); assert.match(js, /\.\.\. *|Coastal/);
assert.match(css, /--green: #1d4ed8; --green-dark: #[0-9a-f]{6}; --green-soft: #[0-9a-f]{6};/); assert.doesNotMatch(css, /#159447/);
assert.match(page, /<title>Coastal – Reports<\/title>/); assert.match(page, /class="title">Coastal Ops</); assert.match(page, /theme-color" content="#1d4ed8"/);
m = JSON.parse(await (await get(null, "/forms/manifest.webmanifest")).text());
assert.equal(m.name, "Coastal Ops"); assert.equal(m.short_name, "Coastal"); assert.equal(m.theme_color, "#1d4ed8");
const loginPage = await (await get(null, "/login")).text();
assert.match(loginPage, /<h1>Coastal Termite Co<\/h1>/); assert.doesNotMatch(loginPage, /Booma|#159447/);
assert.equal(jobNumber(26001), "CTC-J26001");
assert.equal((await J(admin, "/api/settings/quotes")).settings.prefix, "CTC-Q"); assert.equal((await J(admin, "/api/settings/invoicing")).settings.invoicePrefix, "CTC-INV");
const prev = await J(admin, "/api/message-templates/report.ready/preview", "POST", {});
assert.match(JSON.stringify(prev), /Coastal Termite Co/); assert.match(JSON.stringify(prev), /background:#1d4ed8/); assert.doesNotMatch(JSON.stringify(prev), /Booma/);
const gone = await (await get(null, "/r/AAAAAAAA")).text();
assert.doesNotMatch(gone, /Booma Pest Control/); assert.match(gone, /contact Coastal Termite Co for a new copy/);
assert.match(B.brandColours('<a style="background:#159447">'), /#1d4ed8/);
console.log("✓ saved as Coastal Termite Co: app script, page, stylesheet, manifest, sign-in page, job/quote/invoice numbers (CTC-…), message previews and button colour all follow");

// ---------- logo and icon ----------
const assetLogo = new Uint8Array(await (await get(admin, "/brand/logo.png")).arrayBuffer());
assert.deepEqual(assetLogo, new Uint8Array(readFileSync(ROOT + "/public/brand/logo.png")), "built-in logo until one is uploaded");
const logo = png(300, 100, 20);
r = await J(admin, "/api/settings/brand/logo", "POST", logo, "image/png"); assert.equal(r.__status, 200); assert.equal(r.branding.hasOwnLogo, true);
assert.deepEqual(new Uint8Array(await (await get(admin, "/brand/logo.png")).arrayBuffer()), logo);
assert.deepEqual(new Uint8Array(await (await get(null, "/e/logo.png")).arrayBuffer()), logo, "email signature logo too");
assert.equal((await J(admin, "/api/settings/brand/logo", "POST", new Uint8Array([1, 2, 3]), "image/gif")).__status, 415);
assert.equal((await J(office, "/api/settings/brand/logo", "POST", logo, "image/png")).__status, 403);
let x = await J(admin, "/api/settings/brand/icon", "POST", png(600, 400), "image/png"); assert.equal(x.__status, 400); assert.match(x.error, /square/);
x = await J(admin, "/api/settings/brand/icon", "POST", png(256, 256), "image/png"); assert.equal(x.__status, 400); assert.match(x.error, /512/);
x = await J(admin, "/api/settings/brand/icon", "POST", new Uint8Array(40), "image/jpeg"); assert.equal(x.__status, 415);
const icon = png(1024, 1024, 10);
r = await J(admin, "/api/settings/brand/icon", "POST", icon, "image/png"); assert.equal(r.__status, 200); assert.equal(r.branding.hasOwnIcon, true);
for (const p of ["/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.ico"]) assert.deepEqual(new Uint8Array(await (await get(null, p)).arrayBuffer()), icon, p);
r = await J(admin, "/api/settings/brand/icon", "DELETE"); assert.equal(r.branding.hasOwnIcon, false);
assert.deepEqual(new Uint8Array(await (await get(null, "/icon-192.png")).arrayBuffer()), new Uint8Array(readFileSync(ROOT + "/public/icon-192.png")));
r = await J(admin, "/api/settings/brand/logo", "DELETE"); assert.equal(r.branding.hasOwnLogo, false);
assert.deepEqual(new Uint8Array(await (await get(admin, "/brand/logo.png")).arrayBuffer()), assetLogo);
console.log("✓ logo upload (app, reports, email signature) and app icon (square PNG ≥ 512, served for every icon address); both can go back to the originals");

// ---------- back to Booma ----------
await J(admin, "/api/settings/brand", "PUT", { business: { name: "Booma Pest Control", abn: "98 288 297 436", address: "", phone: "1300 004 017", email: "admin@boomapests.com.au", website: "", prefix: "BPC" },
  branding: { appName: "Booma Operations", shortName: "Booma", colour: "#159447", accent: "#f2b300" } });
for (const p of ["/forms/app.js", "/forms/app.css", "/forms/index.html"]) assert.equal(await (await get(admin, p)).text(), file(p), p + " exact again");
assert.equal(jobNumber(26001), "BPC-J26001");
console.log("✓ saving Booma's own values gives exactly the original files back");
console.log("\nAll update 65 checks passed.");
