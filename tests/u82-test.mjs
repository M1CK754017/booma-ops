// Update 82: HR – staff files, documents to receive/sign, licences, checklists, subcontractors, daily reminders.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, makeMedia } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const HR = await import(ROOT + "/src/routes/hr.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_off','o@b.com','Olive Office','office',?,NULL), ('u_sam','t@b.com','Sam Nguyen','technician',?,'u_sam'), ('u_kim','k@b.com','Kim Lee','technician',?,NULL)").run(pw, pw, pw, pw);
db.prepare("INSERT INTO subcontractors (id, name, contact_name, mobile, pest_licence) VALUES ('sub1','Termite Pros Pty Ltd','Dave Smith','0400 111 222','PMT123')").run();
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const settle = async () => { await Promise.all(ctx.tasks); ctx.tasks = []; };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com"), K = await login("k@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const raw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);
  const ct = r.headers.get("Content-Type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json() : null, text: ct.includes("json") ? "" : await r.text(), ct };
};
const day = (n) => new Date(Date.now() + 10 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const pdf = Buffer.from("%PDF-1.4\n" + "x".repeat(2000));
const sig = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(600, 7)]).toString("base64");

// --- who can see what ---
assert.equal((await call(O, "/api/hr")).status, 403, "office can't see HR");
assert.equal((await call(T, "/api/hr")).status, 403);
assert.equal((await call(T, "/api/hr/staff/u_kim")).status, 403, "not someone else's file");
assert.equal((await call(O, "/api/hr/staff/u_sam")).status, 403);
let r = await call(T, "/api/hr/staff/u_sam");
assert.equal(r.status, 200); assert.equal(r.j.self, true); assert.equal("adminNotes" in r.j.profile, false); assert.equal(r.j.checklists, undefined); assert.equal(r.j.log, undefined);
console.log("✓ HR is admin only; each person sees their own file without admin notes, checklists or the log");

// --- details ---
r = await call(A, "/api/hr/staff/u_sam", "PUT", { legalName: "Samuel Nguyen", jobTitle: "Pest technician", employmentType: "casual", award: HR.DEFAULT_AWARD, classification: "Licensed Pest Control Technician", startDate: day(-360), probationEnd: day(10), adminNotes: "Great with customers" });
assert.equal(r.status, 200, JSON.stringify(r.j));
assert.equal((await call(A, "/api/hr/staff/u_sam", "PUT", { employmentType: "boss" })).status, 400);
assert.equal((await call(A, "/api/hr/staff/u_sam", "PUT", { startDate: "31/12/2026" })).status, 400);
assert.equal((await call(A, "/api/hr/staff/u_sam", "PUT", { endDate: day(-400) })).status, 400, "last day before start");
r = await call(T, "/api/hr/staff/u_sam", "PUT", { mobile: "0411 222 333", emergencyName: "Linh Nguyen", emergencyRelation: "Mum", emergencyPhone: "0422 333 444", jobTitle: "Manager", adminNotes: "hacked" });
assert.equal(r.status, 200); assert.deepEqual(r.j.changed.sort(), ["emergency_name", "emergency_phone", "emergency_relation", "mobile"], "staff can only change their own contact details");
assert.equal((await call(T, "/api/hr/staff/u_sam", "PUT", { personalEmail: "nope" })).status, 400);
r = await call(A, "/api/hr/staff/u_sam");
assert.deepEqual([r.j.profile.jobTitle, r.j.profile.employmentTypeLabel, r.j.profile.adminNotes, r.j.profile.emergencyName], ["Pest technician", "Casual", "Great with customers", "Linh Nguyen"]);
const logText = r.j.log.map((l) => l.detail).join(" | ");
assert.match(logText, /job title: "" → "Pest technician"/); assert.match(logText, /mobile/); assert.equal(logText.includes("0411"), false, "private details aren't copied into the log");
console.log("✓ admin sets job details; staff update their own contact and emergency details; every change is logged");

// --- statements and documents ---
assert.equal((await call(A, "/api/hr/staff/u_sam/statements", "POST", { kind: "nope" })).status, 400);
r = await call(A, "/api/hr/staff/u_sam/statements", "POST", { kind: "fwis" }); const fwis = r.j.id;
await call(A, "/api/hr/staff/u_sam/statements", "POST", { kind: "ceis" });
assert.equal((await call(A, "/api/hr/staff/u_sam/documents?kind=contract&ack=sign&title=Employment%20contract", "POST", pdf, { "Content-Type": "text/plain" })).status, 415);
assert.equal((await call(A, "/api/hr/staff/u_sam/documents?kind=contract&ack=sign&title=x", "POST", Buffer.from("PK.."), { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })).status, 400, "Word can't be signed on the phone");
assert.equal((await call(T, "/api/hr/staff/u_sam/documents?kind=contract", "POST", pdf, { "Content-Type": "application/pdf" })).status, 403, "only admin adds documents");
r = await call(A, "/api/hr/staff/u_sam/documents?kind=contract&ack=sign&title=Employment%20contract", "POST", pdf, { "Content-Type": "application/pdf" }); const contract = r.j.id;
const kimDoc = (await call(A, "/api/hr/staff/u_kim/documents?kind=policy&ack=receive&title=Kim%20doc", "POST", pdf, { "Content-Type": "application/pdf" })).j.id;
assert.equal((await call(T, "/api/me")).j.hrToDo, 3);
assert.equal((await call(T, "/api/home")).j.hrToDo, 3);
assert.equal((await call(T, `/api/hr/documents/${kimDoc}/file`)).status, 403, "not someone else's document");
r = await call(T, `/api/hr/documents/${contract}/file`); assert.equal(r.status, 200); assert.equal(r.ct, "application/pdf");
assert.equal((await call(T, `/api/hr/documents/${kimDoc}/ack`, "POST", { agree: true })).status, 404);
assert.equal((await call(T, `/api/hr/documents/${fwis}/ack`, "POST", {})).status, 400, "must tick");
r = await call(T, `/api/hr/documents/${fwis}/ack`, "POST", { agree: true }); assert.equal(r.j.toDo, 2);
assert.equal((await call(T, `/api/hr/documents/${contract}/ack`, "POST", { agree: true, typedName: "Sam" + "uel Nguyen" })).status, 400, "a contract needs a signature");
r = await call(T, `/api/hr/documents/${contract}/ack`, "POST", { agree: true, typedName: "Samuel Nguyen", signature: sig }); assert.equal(r.j.toDo, 1);
r = await call(T, "/api/hr/staff/u_sam"); const signedAck = r.j.documents.find((d) => d.id === contract).acks[0];
assert.equal(signedAck.typedName, "Samuel Nguyen");
let rec = await call(T, "/api/hr/acks/" + signedAck.id); assert.match(rec.text, /Matches – unchanged/); assert.match(rec.text, /Employment contract/);
assert.equal((await call(K, "/api/hr/acks/" + signedAck.id)).status, 403);
db.prepare("UPDATE hr_acks SET typed_name = 'Someone Else' WHERE id = ?").run(signedAck.id);
assert.match((await call(A, "/api/hr/acks/" + signedAck.id)).text, /DOES NOT MATCH/, "a changed record shows");
db.prepare("UPDATE hr_acks SET typed_name = 'Samuel Nguyen' WHERE id = ?").run(signedAck.id);
await call(A, `/api/hr/documents/${kimDoc}`, "DELETE");
assert.equal((await call(K, "/api/me")).j.hrToDo, 0, "an archived document isn't asked for");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM hr_documents").get().n, 4, "nothing is deleted");
console.log("✓ Fair Work statements are given as links and received; contracts are signed on the phone with a checkable record");

// --- licences ---
assert.equal((await call(T, "/api/hr/staff/u_sam/licences", "POST", { kind: "spaceship" })).status, 400);
assert.equal((await call(T, "/api/hr/staff/u_sam/licences", "POST", { kind: "other" })).status, 400);
r = await call(T, "/api/hr/staff/u_sam/licences", "POST", { kind: "pest", number: "PMT 4567", classes: "Pest control (timber pests)", expiresOn: day(20) }); const pest = r.j.id;
assert.equal((await call(T, "/api/hr/staff/u_kim/licences", "POST", { kind: "driver" })).status, 403);
r = await call(T, `/api/hr/licences/${pest}/photo`, "POST", Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), { "Content-Type": "image/jpeg" }); assert.equal(r.status, 200);
assert.equal((await call(K, `/api/hr/licences/${pest}/photo`)).status, 403);
await call(A, `/api/hr/licences/${pest}/checked`, "POST", {});
assert.equal((await call(T, `/api/hr/licences/${pest}`, "PUT", { number: "X" })).status, 403, "a checked licence is changed by the office");
await call(A, "/api/hr/staff/u_sam/licences", "POST", { kind: "first_aid", expiresOn: day(-5) });
await call(A, "/api/hr/staff/u_sam/licences", "POST", { kind: "white_card", number: "WC1" });
r = await call(A, "/api/hr/staff/u_sam");
assert.deepEqual(r.j.licences.map((l) => [l.kind, l.status]), [["first_aid", "expired"], ["pest", "soon"], ["white_card", "ok"]]);
assert.equal(r.j.licences.find((l) => l.kind === "pest").checked, true);
r = await call(A, "/api/home"); assert.deepEqual([r.j.licencesExpired, r.j.licencesSoon], [1, 1]);
await call(A, `/api/hr/licences/${pest}`, "PUT", { expiresOn: day(400) });
assert.equal(db.prepare("SELECT checked_at FROM hr_licences WHERE id = ?").get(pest).checked_at !== null, true, "admin changes keep the check");
await call(A, `/api/hr/licences/${pest}`, "PUT", { expiresOn: day(20) });
console.log("✓ licences: staff add their own with a photo; admin checks them; expired and expiring show on Home");

// --- checklists ---
r = await call(A, "/api/hr/staff/u_sam");
const st = Object.fromEntries(r.j.checklists.start.map((i) => [i.key, i.done]));
assert.deepEqual([st.details, st.job, st.fwis, st.ceis, st.contract, st.licences, "ftcis" in st], [true, true, true, false, true, false, false]);
assert.equal(st.ceis, false, "CEIS given but not yet received");
assert.equal((await call(A, "/api/hr/staff/u_sam/checklist/start/fwis", "PUT", { done: true })).status, 400, "automatic items can't be ticked");
assert.equal((await call(A, "/api/hr/staff/u_sam/checklist/start/ppe", "PUT", { done: true, note: "2 shirts, boots" })).status, 200);
assert.equal((await call(T, "/api/hr/staff/u_sam/checklist/start/ppe", "PUT", { done: true })).status, 403);
r = await call(A, "/api/hr/staff/u_sam"); const ppe = r.j.checklists.start.find((i) => i.key === "ppe");
assert.deepEqual([ppe.done, ppe.note], [true, "2 shirts, boots"]);
await call(A, "/api/hr/staff/u_sam/checklist/start/ppe", "PUT", { done: false });
assert.equal((await call(A, "/api/hr/staff/u_sam")).j.checklists.start.find((i) => i.key === "ppe").done, false);
console.log("✓ start and leaving checklists: Booma ticks what it can see; the rest are ticked by admin");

// --- subcontractors ---
assert.equal((await call(O, "/api/hr/sub/sub1")).status, 403);
r = await call(A, "/api/hr/sub/sub1/documents?kind=contract&title=Subcontract%20agreement%202026", "POST", pdf, { "Content-Type": "application/pdf" }); assert.equal(r.status, 200);
assert.equal((await call(A, "/api/hr/sub/sub1/documents?kind=contract&ack=sign", "POST", pdf, { "Content-Type": "application/pdf" })).status, 400, "subcontractors don't sign in Booma");
await call(A, "/api/hr/sub/sub1/licences", "POST", { kind: "public_liability", issuer: "QBE", classes: "$20 million", expiresOn: day(5) });
await call(A, "/api/hr/sub/sub1/licences", "POST", { kind: "pest", number: "PMT123", expiresOn: day(300) });
assert.equal((await call(A, "/api/hr/sub/sub1/availability", "PUT", { days: [{ day: "nope", status: "available" }] })).status, 400);
r = await call(A, "/api/hr/sub/sub1/availability", "PUT", { days: [{ day: day(3), status: "available", note: "mornings" }, { day: day(4), status: "unavailable" }, { day: day(5), status: "available" }] }); assert.equal(r.status, 200);
await call(A, "/api/hr/sub/sub1/availability", "PUT", { days: [{ day: day(5), status: null }] });
r = await call(A, "/api/hr/sub/sub1");
assert.deepEqual(r.j.days.map((d) => d.status), ["available", "unavailable"]); assert.equal(r.j.documents[0].title, "Subcontract agreement 2026");
assert.equal(r.j.licences[0].kind, "public_liability"); assert.equal(r.j.licences[0].status, "soon");
r = await call(O, "/api/hr/subs-available?day=" + day(3)); assert.deepEqual(r.j.subs, [{ id: "sub1", name: "Termite Pros Pty Ltd", note: "mornings" }]);
r = await call(A, "/api/hr");
const s1 = r.j.subs[0]; assert.deepEqual([s1.contract, s1.available, s1.licences.soon], [true, [day(3)], 1]);
assert.deepEqual(r.j.staff.find((x) => x.userId === "u_sam").licences, { count: 3, expired: 1, soon: 1, unchecked: 2 });
assert.equal(r.j.attention.length, 3);
console.log("✓ subcontractors: contract, licences and insurance with expiry, available dates (office can see who's free on a day)");

// --- daily reminders ---
const at = (hourBne) => { const d = new Date(day(0) + "T00:00:00Z"); return new Date(d.getTime() + (hourBne - 10) * 3600e3); };
assert.deepEqual(await HR.hrDaily(env, at(6)), { ran: false }, "not before 7am");
let res = await HR.hrDaily(env, at(7));
const titles = db.prepare("SELECT title FROM tasks ORDER BY title").all().map((t) => t.title);
assert.equal(res.ran, true);
assert.ok(titles.some((t) => /^Expired: Sam Nguyen's first aid certificate/.test(t)), titles.join("\n"));
assert.ok(titles.some((t) => /Sam Nguyen's pest management licence expires/.test(t)));
assert.ok(titles.some((t) => /Termite Pros Pty Ltd's public liability insurance expires/.test(t)));
assert.ok(titles.some((t) => /Sam Nguyen's probation ends/.test(t)));
assert.ok(titles.some((t) => /Give Sam Nguyen the Casual Employment Information Statement again/.test(t)));
assert.deepEqual(await HR.hrDaily(env, at(9)), { ran: false }, "once a day");
const n = db.prepare("SELECT COUNT(*) AS n FROM tasks").get().n;
db.prepare("UPDATE app_settings SET value = '2000-01-01' WHERE key = 'hr_daily_last'").run();
await HR.hrDaily(env, at(8));
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks").get().n, n, "each reminder only once");
db.prepare("UPDATE hr_licences SET expires_on = ? WHERE id = ?").run(day(6), pest);
db.prepare("UPDATE app_settings SET value = '2000-01-01' WHERE key = 'hr_daily_last'").run();
await HR.hrDaily(env, at(8));
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks").get().n, n + 1, "again at 7 days");
db.prepare("UPDATE staff_profiles SET end_date = ?, end_reason = 'Resigned' WHERE user_id = 'u_sam'").run(day(-1));
db.prepare("UPDATE hr_licences SET expires_on = ?, reminded_for = NULL WHERE id = ?").run(day(2), pest);
db.prepare("UPDATE app_settings SET value = '2000-01-01' WHERE key = 'hr_daily_last'").run();
await HR.hrDaily(env, at(8));
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks").get().n, n + 1, "no reminders for someone who has left");
r = await call(A, "/api/hr/staff/u_sam"); const lv = Object.fromEntries(r.j.checklists.leave.map((i) => [i.key, i.done]));
assert.deepEqual([lv.end, lv.login, lv.records], [true, false, true]);
// the hourly cron runs it
db.prepare("UPDATE app_settings SET value = '2000-01-01' WHERE key = 'hr_daily_last'").run();
await worker.scheduled({ scheduledTime: at(7).getTime() + 60e3 }, env, ctx); await settle();
assert.equal(db.prepare("SELECT value FROM app_settings WHERE key = 'hr_daily_last'").get().value, day(0));
console.log("✓ 7am reminders as To do tasks: licences at 60/30/7 days and expired, probation, casual statement at 12 months – once each");
console.log("\nAll update 82 tests passed.");
