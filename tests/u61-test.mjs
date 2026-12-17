// Update 61: private calendar links (booked jobs as an .ics feed for phone calendars).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "info@boomapests.com.au" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, redirect: "manual", headers: { ...(c ? { Cookie: c } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const feed = async (u) => { const p = new URL(u).pathname; const r = await call(null, p); return { status: r.status, type: r.headers.get("Content-Type"), text: await r.text() }; };
const events = (t) => t.split("BEGIN:VEVENT").slice(1).map((e) => e.split("END:VEVENT")[0].replace(/\r\n /g, ""));
const field = (ev, k) => ((ev.split("\r\n").find((l) => l.startsWith(k + ":") || l.startsWith(k + ";")) || "").split(":").slice(1).join(":"));

// A link before linking to HighLevel: works, but says it's not linked and is empty.
let a = await J(admin, "/api/calendar-link");
assert.equal(a.__status, 200); assert.equal(a.linked, false);
assert.match(a.own.url, /^https:\/\/t\/cal\/[a-f0-9]{48}\.ics$/); assert.match(a.own.webcal, /^webcal:\/\/t\/cal\//); assert.match(a.everyone.url, /-all\.ics$/);
let f = await feed(a.own.url);
assert.equal(f.status, 200); assert.match(f.type, /text\/calendar/); assert.equal(events(f.text).length, 0);
assert.ok(f.text.startsWith("BEGIN:VCALENDAR\r\n") && f.text.endsWith("END:VCALENDAR\r\n"));
assert.equal((await J(admin, "/api/calendar-link")).own.url, a.own.url, "same link every time");
console.log("✓ link made once, opens without signing in, empty until linked");

// Link the users to their HighLevel team members; customer c_jasmin has staff-only site notes and a site contact.
env.DB.raw.prepare("UPDATE users SET ghl_user_id = 'u_mj' WHERE id = 'u_admin'").run();
env.DB.raw.prepare("UPDATE users SET ghl_user_id = 'u_sam' WHERE id = 'u_tech'").run();
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
env.DB.raw.prepare("UPDATE customers SET site_notes = 'GATE CODE 4321 dog in yard' WHERE id = ?").run(cust.id);
env.DB.raw.prepare("INSERT INTO customer_sites (id, customer_id, name, address, notes, contact_name, contact_role, contact_phone, is_primary) VALUES ('site_t', ?, 'Main', '259 Brighton Road', 'ALARM 9911', 'Rita', 'Tenant', '0400 111 222', 1)").run(cust.id);
const site = { id: "site_t" };
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, site_id) VALUES ('e1', ?) ON CONFLICT(appointment_id) DO UPDATE SET site_id = excluded.site_id").run(site.id);
ghlState.events.find((e) => e.id === "e1").notes = "Customer asked for a call 30 minutes before arriving; side gate is on the left of the garage, park on the street please.";
await env.FILES.delete("calendar-cache/jobs.json");

f = await feed(a.own.url);
let ev = events(f.text);
const titles = ev.map((e) => field(e, "SUMMARY"));
assert.equal(ev.length, 2, "Michael: e1 + e3 (e5 cancelled left out): " + titles.join(" | "));
assert.ok(titles.every((t) => /^BPC-J\d+ · /.test(t)), "job number first");
const e1 = ev.find((e) => field(e, "UID") === "e1@booma-operations");
assert.ok(e1, "uid from the appointment id");
assert.equal(field(e1, "LOCATION"), "259 Brighton Road\\, Sandgate QLD 4017");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const startZ = new Date(Date.parse(today + "T08:00:00+10:00")).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
assert.equal(field(e1, "DTSTART"), startZ, "8am Brisbane in UTC");
assert.equal(field(e1, "STATUS"), "CONFIRMED");
const d1 = field(e1, "DESCRIPTION");
assert.match(d1, /Customer: /); assert.match(d1, /Site contact: Rita\\, Tenant · 0400 111 222/); assert.match(d1, /Notes: Customer asked/);
assert.match(d1, /Open in Booma: https:\/\/t\/forms\/#\/schedule\/day\/\d{4}-\d{2}-\d{2}\?job=e1/);
assert.doesNotMatch(f.text, /GATE CODE|ALARM 9911/, "site notes never in the calendar");
assert.ok(f.text.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75), "lines folded at 75 bytes");
assert.match(f.text, /X-WR-CALNAME:Booma – Michael's jobs/);
console.log("✓ own feed: booked jobs only, job number, address, Brisbane times, site contact, no site notes, folded lines");

// Technician: own jobs only, no everyone link.
const t = await J(tech, "/api/calendar-link");
assert.equal(t.linked, true); assert.equal(t.everyone, null);
ev = events((await feed(t.own.url)).text);
assert.deepEqual(ev.map((e) => field(e, "UID")).sort(), ["e2@booma-operations", "e4@booma-operations", "e7@booma-operations"]);
assert.equal((await feed(t.own.url.replace(".ics", "-all.ics"))).status, 404, "technicians can't get everyone's jobs");
console.log("✓ technician sees only their own jobs; no everyone link");

// Everyone link: technician's first name first; unassigned + unconfirmed e6 shown as tentative.
ev = events((await feed(a.everyone.url)).text);
assert.equal(ev.length, 6, "e1 e2 e3 e4 e6 e7");
const e6 = ev.find((e) => field(e, "UID") === "e6@booma-operations");
assert.match(field(e6, "SUMMARY"), /^Unassigned · BPC-J\d+ · Termite inspection – R\. Singh \(not confirmed\)$/);
assert.equal(field(e6, "STATUS"), "TENTATIVE");
assert.match(field(ev.find((e) => field(e, "UID") === "e2@booma-operations"), "SUMMARY"), /^Sam · /);
console.log("✓ everyone feed: all technicians, names first, unconfirmed shown as tentative");

// Cached: HighLevel isn't asked again within 10 minutes; a moved job shows after the cache expires.
const before = outbound.filter((o) => o.url.includes("/calendars/events?")).length;
await feed(a.own.url); await feed(t.own.url);
assert.equal(outbound.filter((o) => o.url.includes("/calendars/events?")).length, before, "served from the cache");
ghlState.events.find((e) => e.id === "e7").appointmentStatus = "cancelled";
const readCache = async () => JSON.parse(new TextDecoder().decode(await (await env.FILES.get("calendar-cache/jobs.json")).arrayBuffer()));
const c = await readCache(); c.at -= 11 * 60 * 1000;
await env.FILES.put("calendar-cache/jobs.json", JSON.stringify(c));
ev = events((await feed(t.own.url)).text);
assert.ok(!ev.some((e) => field(e, "UID") === "e7@booma-operations"), "cancelled job drops off");
// HighLevel down: the last copy is used rather than an error.
const c2 = await readCache(); c2.at -= 11 * 60 * 1000;
await env.FILES.put("calendar-cache/jobs.json", JSON.stringify(c2));
const realFetch = globalThis.fetch; let tried = 0;
globalThis.fetch = async (input, init) => { const u = typeof input === "string" ? input : input.url; if (u.includes("/calendars/events?")) { tried++; throw new Error("network down"); } return realFetch(input, init); };
f = await feed(t.own.url);
globalThis.fetch = realFetch;
assert.ok(tried > 0, "it did try HighLevel"); assert.equal(f.status, 200); assert.equal(events(f.text).length, 2);
await env.FILES.delete("calendar-cache/jobs.json");
globalThis.fetch = async (input, init) => { const u = typeof input === "string" ? input : input.url; if (u.includes("/calendars/events?")) throw new Error("network down"); return realFetch(input, init); };
f = await feed(t.own.url);
globalThis.fetch = realFetch;
assert.equal(f.status, 503, "no copy yet: calendar apps try again later");
console.log("✓ cached for 10 minutes; cancelled jobs drop off; last copy used if HighLevel is down");

// Reset: the old link stops working. Turning the user off stops it too. Bad links are refused.
const old = a.own.url;
a = await J(admin, "/api/calendar-link/reset", "POST");
assert.notEqual(a.own.url, old);
assert.equal((await feed(old)).status, 404); assert.equal((await feed(a.own.url)).status, 200);
env.DB.raw.prepare("UPDATE users SET active = 0 WHERE id = 'u_tech'").run();
assert.equal((await feed(t.own.url)).status, 404);
assert.equal((await call(null, "/cal/abc.ics")).status, 404);
assert.equal((await call(null, "/cal/" + "0".repeat(48) + ".ics")).status, 404);
assert.equal((await call(null, "/api/calendar-link")).status, 401, "the link screen needs signing in");
console.log("✓ new link stops the old one; turned-off users' links stop; bad links refused");

// The More page has the entry and the screen exists.
const js = await (await call(admin, "/forms/app.js")).text();
assert.match(js, /#\/calendar-link/); assert.match(js, /Add to iPhone Calendar/);
console.log("\nAll update 61 checks passed.");
