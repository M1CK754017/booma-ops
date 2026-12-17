// Update 68: Settings › Integrations – keys saved encrypted in the app, used instead of the Cloudflare ones.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const I = await import(ROOT + "/src/lib/integrations.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_off", "office@b.com", "office", "Olive"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; j.__text = JSON.stringify(j); return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const g = (r, id) => r.integrations.find((x) => x.id === id), fld = (r, id, key) => g(r, id).fields.find((f) => f.key === key);

// ---------- what's there now (Cloudflare only) ----------
let r = await J(admin, "/api/settings/integrations");
assert.deepEqual(r.integrations.map((x) => x.id), ["highlevel", "xero", "stripe", "square", "routing"]);
assert.equal(g(r, "highlevel").status, "ready"); assert.equal(fld(r, "highlevel", "GHL_API_TOKEN").source, "cloudflare"); assert.equal(fld(r, "highlevel", "GHL_LOCATION_ID").shown, "l");
assert.equal(g(r, "stripe").status, "off"); assert.equal(g(r, "square").status, "off");
assert.deepEqual(g(r, "stripe").urls, [["Webhook endpoint", "https://app.boomapests.com/stripe/webhook"]]);
assert.equal(g(r, "xero").urls[0][1], "https://app.boomapests.com/xero/callback");
assert.equal((await J(office, "/api/settings/integrations")).__status, 403); assert.equal((await J(tech, "/api/settings/integrations")).__status, 403);
assert.equal((await J(office, "/api/settings/integrations/stripe", "PUT", { STRIPE_SECRET_KEY: ["rk", "live", "FAKE000000000000"].join("_") })).__status, 403);
assert.equal((await J(admin, "/api/settings/payments")).stripe.configured, false);
console.log("✓ screen shows each connection's state (HighLevel from Cloudflare, Stripe/Square not set), the addresses to paste in, and is admin-only");

// ---------- checks on save ----------
const bad = async (id, body, re) => { const x = await J(admin, "/api/settings/integrations/" + id, "PUT", body); assert.equal(x.__status, 400, JSON.stringify(body)); assert.match(x.error, re); };
await bad("stripe", { STRIPE_SECRET_KEY: "pk_live_123456789012345" }, /doesn't look like a restricted key/);
await bad("stripe", { STRIPE_WEBHOOK_SECRET: "whsec_ abc def ghi jkl" }, /shouldn't contain spaces/);
await bad("square", { SQUARE_APPLICATION_ID: "sq0csp-wrongwaywrongway" }, /application id/i);
await bad("xero", { XERO_CLIENT_ID: "nothex" }, /client id/i);
await bad("stripe", { STRIPE_SECRET_KEY: "" }, /Nothing to save/);
console.log("✓ refused: a publishable key instead of a restricted one, pasted spaces, swapped Square values, a bad Xero client ID, nothing typed");

// ---------- saving Stripe ----------
const KEY = ["rk", "live", "FAKE000000000000000000001a2b"].join("_"), HOOK = ["whsec", "FAKE0000000000000000"].join("_");
r = await J(admin, "/api/settings/integrations/stripe", "PUT", { STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: HOOK });
assert.equal(r.__status, 200); assert.equal(g(r, "stripe").status, "ready");
assert.equal(fld(r, "stripe", "STRIPE_SECRET_KEY").source, "app"); assert.equal(fld(r, "stripe", "STRIPE_SECRET_KEY").shown, "…1a2b");
assert.ok(!r.__text.includes(KEY) && !r.__text.includes(HOOK), "secrets never sent back");
const row = env.DB.raw.prepare("SELECT value FROM app_settings WHERE key = 'integrations'").get().value;
assert.ok(!row.includes(KEY) && !row.includes(HOOK) && !row.includes("AbCdEf"), "stored encrypted"); assert.match(row, /"box":"v1\./);
const p = await J(admin, "/api/settings/payments"); assert.equal(p.stripe.configured, true); assert.equal(p.stripe.webhook, true);
assert.ok(!(await J(admin, "/api/settings/integrations")).__text.includes(KEY));
// a blank secret keeps the saved one
r = await J(admin, "/api/settings/integrations/stripe", "PUT", { STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: ["whsec", "FAKE000000000000000001234"].join("_") });
assert.equal(fld(r, "stripe", "STRIPE_SECRET_KEY").shown, "…1a2b"); assert.equal(fld(r, "stripe", "STRIPE_WEBHOOK_SECRET").shown, "…1234");
console.log("✓ Stripe saved: encrypted in the database, never sent back (only …1a2b), used straight away (Payments shows Stripe connected); a blank box keeps the saved secret");

// ---------- HighLevel: the app's values win, and Check connection uses them ----------
r = await J(admin, "/api/settings/integrations/highlevel", "PUT", { GHL_API_TOKEN: "pit-1234abcd-5678-efgh-ijkl-9876mnop", GHL_LOCATION_ID: "Loc0123456789" });
assert.equal(fld(r, "highlevel", "GHL_API_TOKEN").source, "app"); assert.equal(fld(r, "highlevel", "GHL_LOCATION_ID").shown, "Loc0123456789");
outbound.length = 0;
let c = await J(admin, "/api/settings/integrations/highlevel/check", "POST", {});
assert.equal(c.__status, 200); assert.match(c.message, /Connected\. HighLevel returned 3 calendars/);
const call = outbound.find((o) => String(o.url).includes("/calendars/"));
assert.match(call.url, /locationId=Loc0123456789/); assert.equal(call.headers.Authorization, "Bearer pit-1234abcd-5678-efgh-ijkl-9876mnop");
assert.equal((await J(office, "/api/settings/integrations/highlevel/check", "POST", {})).__status, 403);
console.log("✓ HighLevel saved in the app replaces the Cloudflare token and location for every call; Check connection reports the calendars it found");

// ---------- remove: back to Cloudflare ----------
r = await J(admin, "/api/settings/integrations/highlevel", "DELETE");
assert.equal(fld(r, "highlevel", "GHL_API_TOKEN").source, "cloudflare"); assert.equal(fld(r, "highlevel", "GHL_LOCATION_ID").shown, "l");
outbound.length = 0; await J(admin, "/api/settings/integrations/highlevel/check", "POST", {});
assert.match(outbound.find((o) => String(o.url).includes("/calendars/")).url, /locationId=l$/);
console.log("✓ Remove what's saved here: the Cloudflare values apply again");

// ---------- the app's secret changes: saved secrets can't be read ----------
env.SESSION_SECRET = "z".repeat(40); I._internals.forget();
const admin2 = await login("admin@b.com");
r = await J(admin2, "/api/settings/integrations");
assert.equal(fld(r, "stripe", "STRIPE_SECRET_KEY").source, "unreadable"); assert.equal(g(r, "stripe").status, "off");
assert.equal((await J(admin2, "/api/settings/payments")).stripe.configured, false, "an unreadable key isn't used");
r = await J(admin2, "/api/settings/integrations/stripe", "PUT", { STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: HOOK });
assert.equal(g(r, "stripe").status, "ready", "entering them again fixes it");
console.log("✓ if SESSION_SECRET changes, saved secrets show as unreadable (and aren't used) until entered again");
console.log("\nAll update 68 checks passed.");
