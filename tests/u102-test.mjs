// Update 102: customer nurture – review requests (HighLevel or Booma), lapsed customers and win-back texts, bulk caps.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI } from "./shims.mjs";
stubFetch();
const sent = []; const realFetch = globalThis.fetch;
globalThis.fetch = async (u, init) => { if (String(u).includes("/conversations/messages")) sent.push(JSON.parse(init.body)); return realFetch(u, init); };
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { reviewCron } = await import(ROOT + "/src/routes/nurture.js");
const { saveBusinessSignature, loadBusinessSignature } = await import(ROOT + "/src/lib/signature.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Kim Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");

const day = (n) => new Date(Date.now() + 10 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
const iso = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const cust = (id, name, phone) => env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone) VALUES (?, ?, ?, ?)").run(id, "ghl_" + id, name, phone);
const job = (appt, id, daysAgo, opts = {}) => env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, service_type, review_tagged, kind) VALUES (?, ?, ?, ?, ?, ?, 'job')")
  .run(appt, "ghl_" + id, opts.at || iso(daysAgo * 24), day(daysAgo), opts.type || "General pest", opts.tagged ? 1 : 0);
cust("c1", "Jasmin Spletter", "0400000001"); cust("c2", "Bob Brown", "0400000002"); cust("c3", "No Phone", null); cust("c4", "Old Mate", "0400000004"); cust("c5", "Ancient Customer", "0400000005"); cust("c6", "Recent Rita", "0400000006");
job("a1", "c1", 3); job("a2", "c2", 10); job("a3", "c3", 5);
job("a4", "c4", 400, { type: "Termite inspection" }); job("a5", "c5", 1200); job("a6", "c6", 200);

// ---- settings ----
let r = await J(office, "/api/settings/nurture");
assert.equal(r.settings.reviewsBy, "highlevel"); assert.equal(r.reviewUrl, "");
assert.equal((await J(office, "/api/settings/nurture", "PUT", { reviewsBy: "booma" })).__status, 403, "admin only");
r = await J(admin, "/api/settings/nurture", "PUT", { reviewsBy: "booma" });
assert.equal(r.__status, 400); assert.match(r.error || r.message, /Google review link/);
await saveBusinessSignature(env, { ...(await loadBusinessSignature(env)), reviewUrl: "https://g.page/r/booma/review" });
console.log("✓ Starts on HighLevel; switching to Booma needs the Google review link first (admin only)");

// ---- reviews list and manual ask ----
r = await J(office, "/api/nurture/reviews?days=30");
assert.deepEqual(r.reviews.map((x) => x.name), ["Jasmin Spletter", "No Phone", "Bob Brown"]);
assert.equal(r.reviews.find((x) => x.name === "No Phone").canAsk, false);
assert.equal((await J(tech, "/api/nurture/reviews")).__status, 403);
r = await J(office, "/api/nurture/reviews/send", "POST", { items: [{ customerId: "c1", appointmentId: "a1" }, { customerId: "c3" }] });
assert.equal(r.sent, 1); assert.equal(r.results[1].ok, false); assert.match(r.results[1].error, /mobile/);
assert.equal(sent.length, 1); assert.equal(sent[0].type, "SMS"); assert.match(sent[0].message, /^Hi Jasmin, thanks for choosing Booma Pest Control\..*https:\/\/g\.page\/r\/booma\/review$/);
r = await J(office, "/api/nurture/reviews?days=30");
assert.equal(r.reviews.find((x) => x.name === "Jasmin Spletter").canAsk, false, "asked → not again for a year");
const many = Array.from({ length: 51 }, () => ({ customerId: "c2" }));
assert.equal((await J(office, "/api/nurture/reviews/send", "POST", { items: many })).__status, 400, "more than 50 refused");
console.log("✓ Reviews: last 30 days, latest per customer; Ask texts the Google link; no mobile reported; asked once a year; 50 cap");

// ---- automatic (Booma) ----
assert.equal((await J(admin, "/api/settings/nurture", "PUT", { reviewsBy: "booma", reviewDelayHours: 2 })).__status, 200);
cust("c7", "Fresh Fran", "0400000007"); cust("c8", "Too Soon Tom", "0400000008");
job("a7", "c7", 0, { at: iso(3), tagged: true }); job("a8", "c8", 0, { at: iso(1), tagged: true });
job("a9", "c1", 0, { at: iso(4), tagged: true }); // Jasmin was asked today already
sent.length = 0;
let c = await reviewCron(env, new Date(Date.now()));
const hourBne = new Date(Date.now() + 10 * 3600e3).getUTCHours();
if (hourBne >= 9 && hourBne < 19) {
  assert.equal(c.sent, 1, JSON.stringify(c)); assert.match(sent[0].message, /Hi Fresh/);
  assert.equal(env.DB.raw.prepare("SELECT review_sent_at FROM job_records WHERE appointment_id = 'a8'").get().review_sent_at, null, "1 hour after – not yet");
  c = await reviewCron(env, new Date(Date.now()));
  assert.equal(c.sent, 0, "not sent twice");
  console.log("✓ Booma mode: texts ~2 h after completion (Fran yes; Tom only 1 h ago – not yet; Jasmin already asked this year – skipped), once");
} else console.log("• (outside 9am–7pm Brisbane – automatic send check skipped; night check below)");
const night = new Date(Date.parse(new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10) + "T22:00:00+10:00"));
assert.equal((await reviewCron(env, night)).ran, false, "never at night");
await J(admin, "/api/settings/nurture", "PUT", { reviewsBy: "highlevel" });
assert.equal((await reviewCron(env, new Date())).ran, false, "off in HighLevel mode");
console.log("✓ Never sends at night or when HighLevel sends review requests");

// ---- lapsed ----
r = await J(office, "/api/nurture/lapsed");
assert.deepEqual(r.lapsed.map((x) => x.name), ["Old Mate"], "12–36 months: Old Mate only (Rita 7 months, Ancient 3+ years)");
assert.equal(r.lapsed[0].months, 13); assert.equal(r.lapsed[0].serviceType, "Termite inspection");
sent.length = 0;
r = await J(office, "/api/nurture/winback/send", "POST", { customerIds: ["c4"] });
assert.equal(r.sent, 1); assert.match(sent[0].message, /Hi Old, it's been about 13 months since your last pest service with Booma Pest Control/);
assert.equal((await J(office, "/api/nurture/lapsed")).lapsed[0].canSend, false, "not again within 6 months");
assert.equal((await J(office, "/api/nurture/winback/send", "POST", { customerIds: Array(51).fill("c4") })).__status, 400);
console.log("✓ Lapsed: last service 12–36 months ago, nothing booked; win-back text says how long; not again for 6 months; 50 cap");

// ---- templates are editable like the others ----
const t = await J(admin, "/api/message-templates");
const keys = (t.templates || t.messages || []).map((x) => x.key);
assert.ok(keys.includes("review.request") && keys.includes("customer.winback"), keys.join(","));
console.log("✓ Both messages are in Settings › Message templates");
console.log("u102: all passed");
