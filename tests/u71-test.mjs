// Update 71: technicians see only invoices for today's jobs, and no totals of what's owing.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_admin','admin@b.com','Michael Johnson','admin',?)").run(pw);
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_tech','tech@b.com','Sam Nguyen','technician',?,'u_mj')").run(pw); // today's test jobs are booked to u_mj
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_t2','t2@b.com','Lee Park','technician',?,'u_other')").run(pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, extra = {}) => { const r = await worker.fetch(new Request("https://t" + path, { headers: { Cookie: c, ...extra } }), env, ctx); const j = await r.json(); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com"), t2 = await login("t2@b.com");
const inv = (id, extra) => env.DB.raw.prepare(`INSERT INTO invoices (id, status, invoice_number, contact_name, issued_on, due_date, total, amount_due, appointment_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
  .run(id, "awaiting_payment", "BPC-INV" + id, extra.name, "2026-12-01", "2026-12-04", 330, 330, extra.appt || null, extra.by || "u_admin", extra.at || new Date().toISOString());
inv("1", { name: "Jasmin Spletter", appt: "e1" });                                    // today's job of Sam's
inv("2", { name: "Old customer", appt: "zzz", at: "2026-10-01T00:00:00.000Z" });     // someone else's, months ago
inv("3", { name: "Walk-up job", by: "u_tech" });                                      // Sam made it today
inv("4", { name: "Yesterday's own", by: "u_tech", at: new Date(Date.now() - 2 * 864e5).toISOString() });
let r = await J(tech, "/api/invoices?status=all");
assert.equal(r.todayOnly, true); assert.equal(r.totals, null, "no totals of what's owing");
assert.deepEqual(r.invoices.map((i) => i.contact_name).sort(), ["Jasmin Spletter", "Walk-up job"]);
r = await J(tech, "/api/invoices?status=overdue"); assert.equal(r.invoices.length, 2, "the filter is ignored for technicians");
assert.equal((await J(tech, "/api/invoices/1")).__status, 200);
assert.equal((await J(tech, "/api/invoices/2")).__status, 403); assert.equal((await J(tech, "/api/invoices/4")).__status, 403);
assert.deepEqual((await J(t2, "/api/invoices")).invoices, [], "another technician sees none of these");
r = await J(admin, "/api/invoices?status=all"); assert.equal(r.invoices.length, 4); assert.equal(r.totals.owing, 1320, "admin unchanged");
r = await J(admin, "/api/invoices", { "X-View-As": "u_tech" }); assert.equal(r.todayOnly, true, "View as shows the technician's version");
console.log("✓ technicians: only invoices for today's jobs or made by them today, no owing totals, others can't be opened; admin unchanged");
console.log("\nAll update 71 checks passed.");
