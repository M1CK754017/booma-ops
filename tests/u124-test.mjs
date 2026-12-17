// Update 124: the demo copy – pretend services, made-up data, Start the demo again, Demo outbox, nothing leaves.
import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets } from "./shims.mjs";

const leaks = [];
globalThis.fetch = async (input) => { leaks.push(String(input?.url || input)); return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }); };
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const seed = await import(new URL("../src/demo/seed.js", import.meta.url).pathname);
const SEED = (await import(new URL("../src/demo/seed-data.js", import.meta.url).pathname)).default;
assert.ok(SEED && SEED.tables, "the made-up data has been built (node scripts/demo/build-seed.mjs)");

// ---------- 1. date moving and links ----------
{
  assert.equal(seed.shiftValue("Job on 2026-12-17T09:00:00+10:00, due 2027-01-02", 7), "Job on 2026-12-24T09:00:00+10:00, due 2027-01-09");
  assert.equal(seed.shiftValue("expires 2999-01-01", 30), "expires 2999-01-01", "far-off dates aren't touched");
  assert.equal(seed.shiftValue('{"t":1765000000000}', 1, { epochs: true }), '{"t":1765086400000}');
  assert.equal(seed.shiftValue("PSR-000012 0491570156", 5), "PSR-000012 0491570156", "numbers that aren't dates stay");
  const later = seed.restoreStatements(SEED, { today: "2030-06-01", origin: "https://demo.example.com" }).join("\n");
  assert.ok(!later.includes("demo.invalid"), "build address replaced");
  assert.ok(later.includes("https://demo.example.com/p/"), "pay links use the demo's address");
  assert.ok(!later.includes(SEED.baseDate.slice(0, 7) + "-"), "dates moved");
  console.log("✓ dates move to today (and links to the demo's address)");
}

// ---------- 1b. the setup script's pieces: the SQL file wrangler runs on a brand-new demo database ----------
{
  const L = await import(new URL("../scripts/new-copy-lib.mjs", import.meta.url).pathname);
  const t = L.demoToml(L.buildToml('name = "x"\nmain = "src/index.js"\n[vars]\nBUSINESS_NAME = "Booma"\nPUBLIC_BASE_URL = "https://app.x"\n[triggers]\ncrons = ["0 * * * *"]\n', { worker: "pest-ops-demo", db: "pest-ops-demo", dbId: "id", bucket: "b" }));
  assert.match(t, /\[vars\]\nDEMO_MODE = "1"/); assert.doesNotMatch(t, /BUSINESS_NAME|PUBLIC_BASE_URL/);
  assert.match(L.demoToml('name = "x"\n'), /\[vars\]\nDEMO_MODE = "1"/, "adds [vars] when missing");
  const fresh = makeD1();
  fresh.raw.exec(L.seedSql({ business: "Booma Pest Control (Demo)", shortName: "Booma Demo", prefix: "BPC", adminId: "usr_m", adminEmail: "m@demo.test", adminName: "M", passwordHash: "x", demo: true }));
  const stmts = seed.restoreStatements(SEED, { origin: "https://pest-ops-demo.x.workers.dev" });
  assert.ok(stmts.every((x) => Buffer.byteLength(x) < 100000), "every statement under D1's 100 KB limit");
  fresh.raw.exec(["PRAGMA defer_foreign_keys = ON;", ...stmts.map((x) => x + ";")].join("\n")); // as `wrangler d1 execute --file` runs it
  assert.equal(fresh.raw.prepare("SELECT COUNT(*) AS n FROM customers").get().n, 42);
  assert.equal(fresh.raw.prepare("SELECT role FROM users WHERE id = 'usr_m'").get().role, "admin", "the first admin kept");
  assert.equal(JSON.parse(fresh.raw.prepare("SELECT value FROM app_settings WHERE key = 'setup'").get().value).pack, "booma", "Booma's look, no setup steps");
  assert.equal(JSON.parse(fresh.raw.prepare("SELECT value FROM app_settings WHERE key = 'business'").get().value).name, "Booma Pest Control (Demo)");
  assert.equal(fresh.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE id LIKE 'demo_u_%' AND password_hash LIKE 'x$%'").get().n, 4, "made-up staff can't sign in");
  console.log("✓ setup script: demo wrangler.toml, and the data file loads on a brand-new database (" + stmts.length + " statements)");
}

// ---------- 2. a fresh demo database, like scripts/new-copy.mjs --demo makes it ----------
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), SESSION_SECRET: "d".repeat(40), DEMO_MODE: "1" };
const pw = await hashPassword("password-123");
env.DB.raw.prepare("INSERT INTO users (id, email, name, role, password_hash) VALUES ('usr_michael', 'michael@demo.test', 'Michael', 'admin', ?)").run(pw);
const today = seed.brisbaneToday();
const sql = seed.restoreStatements(SEED, { today, origin: "https://t" });
await env.DB.batch(["PRAGMA defer_foreign_keys = ON", ...sql].map((s) => env.DB.prepare(s)));
const pending = []; const ctx = { waitUntil: (p) => pending.push(p) };
async function login(email) {
  const r = await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx);
  const c = r.headers.get("Set-Cookie"); assert.ok(c, "signed in as " + email + " without a 6-digit code (demo)"); return c.split(";")[0];
}
async function J(cookie, path, method = "GET", body) {
  const h = cookie ? { Cookie: cookie } : {}; if (body) h["Content-Type"] = "application/json";
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: "manual" }), env, ctx);
  await Promise.all(pending.splice(0));
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; }
  return Object.assign(j, { __status: r.status, __location: r.headers.get("Location") });
}
const admin = await login("michael@demo.test");
let r = await J(admin, "/api/me");
assert.equal(r.demo, true); console.log("✓ the app knows it's the demo (banner)");

// customers, calendar, invoices, quotes, inbox all come from the made-up data
r = await J(admin, "/api/customers/search?q=a");
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 200));
const custCount = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM customers").get().n;
assert.equal(custCount, 42);
const evs = (await import(new URL("../src/demo/fakes.js", import.meta.url).pathname));
const calState = await evs.loadState(env.DB, "ghl.calendar", evs.GHL_CAL_EMPTY);
const todays = calState.events.filter((e) => e.startTime.startsWith(today));
const ahead = calState.events.filter((e) => e.startTime.slice(0, 10) > today);
assert.ok(ahead.length > 20, "3 weeks of booked jobs ahead");
assert.ok(calState.events.filter((e) => e.startTime.slice(0, 10) < today).length > 80, "2 months of past jobs");
const sched = await J(admin, `/api/schedule?from=${today}&to=${today}`);
assert.equal(sched.__status, 200, JSON.stringify(sched).slice(0, 300));
console.log(`✓ made-up data in place: ${custCount} customers, ${calState.events.length} appointments (${todays.length} today, ${ahead.length} ahead)`);

const invs = env.DB.raw.prepare("SELECT status, COUNT(*) AS n FROM invoices GROUP BY status").all();
assert.ok(invs.find((x) => x.status === "paid")?.n > 50 && invs.find((x) => x.status === "awaiting_payment")?.n > 3, JSON.stringify(invs));
const overdue = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM invoices WHERE status = 'awaiting_payment' AND due_date < ?").get(today).n;
assert.ok(overdue >= 1, "some invoices overdue");
console.log("✓ invoices paid, owing and overdue:", JSON.stringify(invs), "overdue", overdue);

r = await J(admin, "/api/inbox?view=needs");
assert.equal(r.__status, 200); r.messages = r.rows; assert.ok(r.messages.length >= 4, "emails needing a reply");
const lead = r.messages.find((m) => m.category === "lead");
assert.ok(lead, "a lead in the Inbox");
console.log("✓ Inbox has", r.messages.length, "emails needing a reply (incl. leads)");

// ---------- 3. pretend services: replies, texts, emails and payments go to the Demo outbox ----------
const before = (await J(admin, "/api/demo/outbox")).total;
assert.ok(before > 50, "the made-up history has sent messages");
r = await J(admin, `/api/inbox/messages/${lead.id}/reply`, "POST", { from: "contact@demopestco.example", to: "hannah.price@example.com", text: "Hi Hannah, yes we can do Thursday 9am. Michael" });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
assert.match(r.note || "", /Demo outbox/);
let ob = await J(admin, "/api/demo/outbox?channel=email");
assert.equal(ob.messages[0].to_address, "hannah.price@example.com"); assert.match(ob.messages[0].via, /Mailbox/);
console.log("✓ an Inbox reply goes to the Demo outbox, not a mail server");

const test = await J(admin, "/api/inbox/test", "POST", { address: "admin@demopestco.example" });
assert.equal(test.ok ?? test.result?.ok, true, JSON.stringify(test)); console.log("✓ mailbox Test works without a real login");

const owing = env.DB.raw.prepare("SELECT id FROM invoices WHERE status = 'awaiting_payment' ORDER BY created_at DESC").get();
r = await J(admin, `/api/invoices/${owing.id}/pay-link`, "POST", { send: "sms" });
assert.ok(r.__status < 300, JSON.stringify(r).slice(0, 300));
ob = await J(admin, "/api/demo/outbox?channel=sms");
assert.match(ob.messages[0].body, /https:\/\/t\/p\//, "the text has the pay link");
const code = env.DB.raw.prepare("SELECT code FROM pay_links WHERE invoice_id = ? ORDER BY rowid DESC").get(owing.id).code;
r = await J(null, `/p/${code}/checkout`, "POST");
assert.equal(r.__status, 303); assert.match(r.__location, /\/demo\/pay\/cs_demo_/);
const sid = r.__location.split("/demo/pay/")[1];
r = await J(null, "/demo/pay/" + sid);
assert.match(r.text, /Pretend it was paid/);
r = await J(null, "/demo/pay/" + sid, "POST");
assert.equal(r.__status, 303);
assert.equal(env.DB.raw.prepare("SELECT status FROM invoices WHERE id = ?").get(owing.id).status, "paid");
r = await J(null, "/demo/pay/" + sid);
assert.match(r.text, /Already paid/);
console.log("✓ Pay now → the pretend card page → 'Pretend it was paid' → invoice paid (and in the pretend Xero)");

// a new customer and booking go into the pretend HighLevel
r = await J(admin, "/api/customers/new", "POST", { firstName: "Demo", lastName: "Visitor", phone: "0755500999", address: { street: "1 Test St", suburb: "Sandgate", state: "QLD", postcode: "4017" }, ignoreDuplicates: true });
assert.equal(r.__status, 201, JSON.stringify(r).slice(0, 300));
const contactId = r.customer.ghl_contact_id;
r = await J(admin, "/api/schedule", "POST", { contactId, title: "General pest – Demo Visitor", date: ahead[0].startTime.slice(0, 10), start: "16:00", end: "17:00", technicianId: "gu_jake", calendarId: "cal_pest" });
assert.ok(r.__status < 300, JSON.stringify(r).slice(0, 300));
const cal2 = await evs.loadState(env.DB, "ghl.calendar", evs.GHL_CAL_EMPTY);
assert.ok(cal2.events.some((e) => e.contactId === contactId), "booked into the pretend calendar");
console.log("✓ new customer + booking kept by the pretend HighLevel");

// nothing ever left
const direct = await globalThis.fetch("https://api.squareup.com/v2/payments");
assert.equal(direct.status, 503, "Square refused");
assert.equal((await globalThis.fetch("https://example.org/steal")).status, 503, "unknown sites refused");
assert.deepEqual(leaks.filter((u) => !/open-meteo|qld\.gov\.au|suggestqueries|fairwork/.test(u)), [], "no request reached a real service");
console.log("✓ nothing leaves the demo (Square and unknown sites refused; only public look-ups pass)");

// ---------- 4. Start the demo again ----------
const tech = env.DB.raw.prepare("SELECT id FROM users WHERE role = 'technician' AND id LIKE 'demo_u_%'").get();
env.DB.raw.prepare("INSERT INTO users (id, email, name, role, password_hash) VALUES ('usr_guest', 'guest@demo.test', 'Guest', 'technician', ?)").run(pw);
const guest = await login("guest@demo.test");
assert.equal((await J(guest, "/api/demo/reset", "POST")).__status, 403, "only an admin can start again");
await env.FILES.put("submissions/x/photo.jpg", new Uint8Array([1, 2, 3])); await env.FILES.put("branding/logo.png", new Uint8Array([1]));
r = await J(admin, "/api/demo/reset", "POST");
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
assert.equal((await J(admin, "/api/me")).user.id, "usr_michael", "still signed in after starting again");
assert.equal((await J(guest, "/api/me")).user.id, "usr_guest", "everyone's logins kept");
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM customers").get().n, 42, "the extra customer is gone");
assert.equal((await J(admin, "/api/demo/outbox")).total, before, "outbox back to the made-up history");
assert.equal(env.DB.raw.prepare("SELECT status FROM invoices WHERE id = ?").get(owing.id).status, "awaiting_payment", "the paid invoice is owing again");
assert.ok(!(await evs.loadState(env.DB, "ghl.calendar", evs.GHL_CAL_EMPTY)).events.some((e) => e.contactId === contactId), "the booking is gone");
assert.equal(await env.FILES.get("submissions/x/photo.jpg"), null, "photos taken in the demo removed");
assert.ok(await env.FILES.get("branding/logo.png"), "the logo stays");
assert.ok(tech, "made-up technicians are back");
console.log("✓ Start the demo again: data back to the start, logins and logo kept, photos removed");

// ---------- 5. the real app is untouched ----------
const real = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), SESSION_SECRET: "r".repeat(40), TWO_FACTOR_OFF: "1", GHL_API_TOKEN: "t" };
real.DB.raw.prepare("INSERT INTO users (id, email, name, role, password_hash) VALUES ('u1', 'a@b.test', 'A', 'admin', ?)").run(pw);
const rl = await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "a@b.test", password: "password-123" }), redirect: "manual" }), real, ctx);
const rc = rl.headers.get("Set-Cookie").split(";")[0];
const rr = async (p, m = "GET") => worker.fetch(new Request("https://t" + p, { method: m, headers: { Cookie: rc } }), real, ctx);
assert.equal((await (await rr("/api/me")).json()).demo, false);
assert.equal((await rr("/api/demo/outbox")).status, 404);
assert.equal((await rr("/api/demo/reset", "POST")).status, 404);
assert.equal((await worker.fetch(new Request("https://t/demo/pay/cs_demo_x"), real, ctx)).status, 404);
console.log("✓ the real app: no demo screens, no demo routes");
console.log("\nupdate 124 API checks passed");
