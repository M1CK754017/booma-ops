import { need as __need } from "./need.mjs";
// Update 104: Activity Risk Management Plan form, Vehicle & Storage Check form + monthly task, subcontractor availability link.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI } from "./shims.mjs";
const sharp = __need("sharp");
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { monthlyChecks } = await import(ROOT + "/src/routes/checks.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, "PMT14286925");
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const raw = (c, path, method = "GET", body, headers = {}) => worker.fetch(new Request("https://t" + path, { method, headers: { ...(c ? { Cookie: c } : {}), ...headers }, body, redirect: "manual" }), env, ctx);
const J = async (c, path, method = "GET", body) => { const r = await raw(c, path, method, body ? JSON.stringify(body) : undefined, body ? { "Content-Type": "application/json" } : {}); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const img = await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
const sign = async (c, id, field) => (await (await raw(c, `/api/submissions/${id}/attachments?field=${field}`, "POST", img, { "Content-Type": "image/png" })).json()).attachment.id;

// ---- ARMP ----
const tpl = (await J(tech, "/api/forms/templates")).templates;
assert.ok(tpl.some((t) => t.key === "activity-risk-plan") && tpl.some((t) => t.key === "vehicle-storage-check"));
let r = await J(tech, "/api/submissions", "POST", { templateKey: "activity-risk-plan" });
assert.equal(r.__status, 201, JSON.stringify(r).slice(0, 200));
const armp = r.submission;
assert.equal(armp.data.technicianName, "Sam Nguyen"); assert.equal(armp.data.technicianLicence, "PMT14286925");
const prods = (await J(admin, "/api/settings/products")).products;
const base = { placeType: "Sensitive place", serviceDate: "2026-12-20", activityTime: "06:30", estimatedDuration: "2 hours", siteAddress: "1 School Rd, Sandgate QLD 4017",
  partOfPlace: "Kitchen and staff room only", pestsTargeted: ["Cockroaches"], reason: "German cockroaches reported in the kitchen", clientName: "Sandgate Kindy", customerContact: "07 3000 0000",
  accessProcedure: "Director meets us at the gate before children arrive", plannedProducts: [{ productId: prods[0].id, concentration: "Gel – ready to use", howUsed: "Crack and crevice gel in kitchen only" }],
  specialConsiderations: "Children from 7:30am – finish before they arrive", hazards: "Children touching bait", controls: "Gel placed out of reach; area checked before handover", roles: "Technician applies; director keeps children out until 7:30",
  statement: "Yes", technicianName: armp.data.technicianName, technicianLicence: armp.data.technicianLicence };
r = await J(tech, `/api/submissions/${armp.id}/submit`, "POST", { data: base });
assert.equal(r.__status, 422, "preparer signature required"); assert.match(JSON.stringify(r), /signature/i);
const sig = await sign(tech, armp.id, "preparerSignature");
r = await J(tech, `/api/submissions/${armp.id}/submit`, "POST", { data: { ...base, placeType: "Fumigation", preparerSignature: { id: sig } } });
assert.equal(r.__status, 422, "fumigation needs its extra answers"); assert.match(JSON.stringify(r), /Exposure area|ventilat|introduced/i);
r = await J(tech, `/api/submissions/${armp.id}/submit`, "POST", { data: { ...base, preparerSignature: { id: sig } } });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
assert.match(r.submission.report_number || r.submission.reportNumber, /^ARMP-0+1$/);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chemical_applications").get().n, 0, "planned products don't go in the chemical use register");
console.log("✓ ARMP: technician and licence filled in; preparer signature required; fumigation adds its own required answers; ARMP-000001; nothing in the chemical register");

// ---- vehicle check + monthly task ----
env.DB.raw.prepare("INSERT INTO vehicles (id, name, rego, ownership, active) VALUES ('veh1', 'Ute 1', '123ABC', 'company', 1), ('veh2', 'Ute 2', '456DEF', 'company', 1), ('veh3', 'Old ute', '999ZZZ', 'company', 0)").run();
r = await J(tech, "/api/submissions", "POST", { templateKey: "vehicle-storage-check" });
assert.equal(r.__status, 201);
const vsc = r.submission, vsig = await sign(tech, vsc.id, "signature");
const ok = Object.fromEntries(["lockedBox", "signage", "labels", "leaks", "separation", "quantities", "spillKit", "eyewash", "firstAid", "extinguisher", "ppe", "sds", "tyres", "equipment", "clean"].map((k) => [k, "OK"]));
r = await J(tech, `/api/submissions/${vsc.id}/submit`, "POST", { data: { serviceDate: "2026-12-01", vehicle: "123 ABC – Hilux", checkedBy: "Sam Nguyen", ...ok, spillKit: "Needs fixing", notes: "Spill kit absorbent used – reorder", signature: { id: vsig } } });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300)); assert.match(r.submission.report_number || r.submission.reportNumber, /^VSC-/);
const first = new Date("2027-01-01T00:30:00Z"); // 10:30am Brisbane on the 1st
let m = await monthlyChecks(env, new Date("2027-01-02T00:30:00Z")); assert.equal(m.ran, false, "only on the 1st");
env.DB.raw.prepare("UPDATE form_submissions SET submitted_at = ? WHERE id = ?").run(new Date(first.getTime() - 5 * 864e5).toISOString(), vsc.id);
m = await monthlyChecks(env, first);
assert.deepEqual(m, { ran: true, made: 1 });
const t = env.DB.raw.prepare("SELECT title FROM tasks").all();
assert.equal(t.length, 1); assert.match(t[0].title, /Ute 2 \(456DEF\)/, "Ute 1 was checked (123 ABC matches 123ABC); old ute inactive");
assert.equal((await monthlyChecks(env, new Date(first.getTime() + 3600e3))).made, 0, "once a month");
console.log("✓ Vehicle & Storage Check (VSC-…); on the 1st a task for each active vehicle not checked in 30 days, once");

// ---- subcontractor link ----
env.DB.raw.prepare("INSERT INTO subcontractors (id, name, contact_name, active) VALUES ('sub1', 'Bayside Termite Co', 'Dave Smith', 1)").run();
assert.equal((await J(tech, "/api/hr/sub/sub1/availability-link", "POST", {})).__status, 403);
r = await J(admin, "/api/hr/sub/sub1/availability-link", "POST", {});
assert.match(r.url, /^https:\/\/app\.example\.com\/sa\/[a-z2-7]{26}$/);
const path = new URL(r.url).pathname;
assert.equal(env.DB.raw.prepare("SELECT avail_token_hash FROM subcontractors").get().avail_token_hash.length, 64, "only the hash is stored");
let pg = await raw(null, path); const h = await pg.text();
assert.equal(pg.status, 200); assert.match(h, /Hi Dave/); assert.equal((h.match(/name="d_/g) || []).length, 56, "8 weeks of days");
const day1 = /name="d_(\d{4}-\d{2}-\d{2})"/.exec(h)[1], day2 = new Date(Date.parse(day1) + 864e5).toISOString().slice(0, 10);
pg = await raw(null, path, "POST", new URLSearchParams({ ["d_" + day1]: "available", ["d_" + day2]: "unavailable", "d_2020-01-01": "available" }).toString(), { "Content-Type": "application/x-www-form-urlencoded" });
assert.equal(pg.status, 303);
const rows = env.DB.raw.prepare("SELECT day, status, set_by FROM sub_availability ORDER BY day").all();
assert.deepEqual(rows.map((x) => [x.day, x.status, x.set_by]), [[day1, "available", "sub-link"], [day2, "unavailable", "sub-link"]], "only days in the next 8 weeks are saved");
assert.match(await (await raw(null, path + "?m=saved")).text(), /Saved – thank you/);
r = await J(admin, "/api/hr/sub/sub1/availability-link", "POST", {});
assert.equal((await raw(null, path)).status, 404, "a new link stops the old one");
await J(admin, "/api/hr/sub/sub1/availability-link", "DELETE");
assert.equal((await raw(null, new URL(r.url).pathname)).status, 404, "turned off");
assert.equal((await raw(null, "/sa/notarealtoken")).status, 404);
console.log("✓ Subcontractor link: private /sa/ link (hash stored), 8 weeks of days, saves only those days, new link or Turn off stops the old one");
console.log("u104: all passed");
