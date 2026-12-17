// Update 83: policies (signed like SOPs), training, toolbox talks, leave (and the schedule), reviews and warnings.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, makeMedia } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const HR = await import(ROOT + "/src/routes/hr.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_off','o@b.com','Olive Office','office',?,NULL), ('u_sam','t@b.com','Sam Nguyen','technician',?,'u_sam'), ('u_kim','k@b.com','Kim Lee','technician',?,NULL)").run(pw, pw, pw, pw);
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com"), K = await login("k@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const raw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);
  const ct = r.headers.get("Content-Type") || "";
  return { status: r.status, j: ct.includes("json") ? await r.json() : null, text: ct.includes("json") ? "" : await r.text() };
};
const day = (n) => new Date(Date.now() + 10 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const sig = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(600, 7)]).toString("base64");

// --- policies ---
let r = await call(A, "/api/sops");
const pols = r.j.sops.filter((s) => s.category === "policy"), sops = r.j.sops.filter((s) => s.category === "sop");
assert.equal(pols.length, 9); assert.equal(sops.length, 16);
assert.equal(pols[0].draft.ref, "POL 01"); assert.equal(pols.every((p) => !p.published), true, "policies load unpublished");
await call(A, "/api/sops/" + pols.find((p) => p.draft.ref === "POL 06").id + "/publish", "POST", { needsResign: true });
r = await call(T, "/api/sops"); assert.equal(r.j.toSign, 1); assert.equal(r.j.sops[0].category, "policy");
db.prepare("UPDATE sops SET archived_at = 'x' WHERE category = 'policy' AND ref = 'POL 09'").run();
await call(A, "/api/sops");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sops WHERE category = 'policy'").get().n, 9, "an archived starter policy isn't added back");
r = await call(A, "/api/sops", "POST", { title: "Uniform", body: "# Wear it", category: "policy" });
assert.equal(db.prepare("SELECT category FROM sops WHERE id = ?").get(r.j.id).category, "policy");
assert.match(db.prepare("SELECT draft_body FROM sops WHERE key = 'pol_respect'").get().draft_body, /1300 004 017/);
console.log("✓ 9 starter workplace policies load unpublished and are signed like SOPs; new policies can be added");

// --- leave ---
assert.equal((await call(T, "/api/leave", "POST", { kind: "holiday", startDate: day(10), endDate: day(12) })).status, 400);
assert.equal((await call(T, "/api/leave", "POST", { kind: "annual", startDate: day(12), endDate: day(10) })).status, 400);
assert.equal((await call(T, "/api/leave", "POST", { kind: "annual", startDate: day(10), endDate: day(11), partDay: "am" })).status, 400, "part days are single days");
r = await call(T, "/api/leave", "POST", { kind: "annual", startDate: day(10), endDate: day(12), note: "Family trip" }); assert.equal(r.j.status, "requested"); const lv = r.j.id;
assert.equal((await call(T, "/api/leave", "POST", { kind: "annual", startDate: day(12), endDate: day(14) })).status, 409, "overlap");
r = await call(T, "/api/leave", "POST", { kind: "fdv", startDate: day(20), endDate: day(20) }); const fdv = r.j.id;
assert.equal((await call(T, "/api/leave", "POST", { kind: "annual", startDate: day(30), endDate: day(30), userId: "u_kim" })).status, 403, "only admin records leave for others");
assert.equal((await call(A, "/api/home")).j.leaveToApprove, 2);
assert.equal((await call(T, `/api/leave/${lv}/decide`, "POST", { approve: true })).status, 403);
assert.equal((await call(A, `/api/leave/${fdv}/decide`, "POST", { approve: false })).status, 400, "a refusal needs a reason");
await call(A, `/api/leave/${lv}/decide`, "POST", { approve: true });
await call(A, `/api/leave/${fdv}/decide`, "POST", { approve: true });
assert.equal((await call(T, `/api/leave/${lv}/cancel`, "POST", {})).status, 409, "approved leave is cancelled by the owner");
r = await call(A, "/api/leave", "POST", { kind: "personal", startDate: day(-1), endDate: day(-1), userId: "u_kim" }); assert.equal(r.j.status, "approved", "admin records sick leave");
r = await call(A, "/api/leave");
assert.equal(r.j.toApprove.length, 0); assert.equal(r.j.upcoming.length, 2);
r = await call(T, "/api/leave"); assert.deepEqual(r.j.mine.map((l) => l.status), ["approved", "approved"]); assert.equal(r.j.toApprove, undefined);
r = await call(K, "/api/leave/calendar?from=" + day(0) + "&to=" + day(30));
assert.deepEqual(r.j.leave.map((l) => [l.name, l.start]), [["Sam Nguyen", day(10)], ["Sam Nguyen", day(20)]]);
assert.equal(JSON.stringify(r.j).includes("fdv") || JSON.stringify(r.j).includes("Family"), false, "the schedule never shows the kind of leave or the note");
r = await call(O, "/api/hr/subs-available?day=" + day(11)); assert.deepEqual(r.j.onLeave.map((x) => x.techId), ["u_sam"]);
const logs = db.prepare("SELECT detail FROM hr_log WHERE owner_id = 'u_sam'").all().map((x) => x.detail).join(" | ");
assert.equal(/domestic/i.test(logs), false, "family and domestic violence leave isn't named in the log");
console.log("✓ leave: asked for, approved or declined with a reason, recorded by admin; schedule shows 'On leave' without the kind");

// --- training ---
r = await call(T, "/api/hr/staff/u_sam/training", "POST", { course: "Heat stress awareness", provider: "WHSQ", completedOn: day(-30) }); assert.equal(r.status, 200);
assert.equal((await call(T, "/api/hr/staff/u_kim/training", "POST", { course: "x" })).status, 403);
r = await call(A, "/api/hr/staff/u_sam/training", "POST", { course: "Provide first aid HLTAID011", completedOn: day(-1000), expiresOn: day(15) }); const fa = r.j.id;
assert.equal((await call(T, `/api/hr/training/${fa}/file`, "POST", Buffer.from([0xff, 0xd8, 1, 2]), { "Content-Type": "image/jpeg" })).status, 200);
await call(A, `/api/hr/training/${fa}/checked`, "POST", {});
assert.equal((await call(T, `/api/hr/training/${fa}`, "PUT", { course: "x" })).status, 403, "checked records are changed by admin");
r = await call(T, "/api/hr/staff/u_sam/training"); assert.deepEqual(r.j.training.map((t) => t.status), ["ok", "soon"]);
assert.equal((await call(K, "/api/hr/staff/u_sam/training")).status, 403);
console.log("✓ training records with certificates and expiry");

// --- toolbox talks ---
assert.equal((await call(T, "/api/toolbox", "POST", { heldOn: day(0), topic: "x", attendees: ["u_sam"] })).status, 403);
assert.equal((await call(O, "/api/toolbox", "POST", { heldOn: day(0), topic: "Heat", attendees: [] })).status, 400);
r = await call(O, "/api/toolbox", "POST", { heldOn: day(0), topic: "Working in roof spaces in summer", notes: "Heat, solar cables, isolate power", hazards: "No shade at the Deagon job", actions: "Buy a cooling vest", attendees: ["u_sam", "u_kim"] }); const talk = r.j.id;
assert.equal((await call(T, "/api/me")).j.hrToDo, 1);
r = await call(K, "/api/toolbox"); assert.equal(r.j.talks.length, 1); assert.equal(r.j.talks[0].mine.signed_at, null);
assert.equal((await call(T, `/api/toolbox/${talk}/sign`, "POST", { typedName: "Sam Nguyen" })).status, 400);
await call(T, `/api/toolbox/${talk}/sign`, "POST", { typedName: "Sam Nguyen", signature: sig });
await call(O, `/api/toolbox/${talk}/mark/u_kim`, "POST", {});
assert.equal((await call(T, "/api/me")).j.hrToDo, 0); assert.equal((await call(K, "/api/me")).j.hrToDo, 0);
r = await call(O, "/api/toolbox"); assert.deepEqual(r.j.talks[0].attendees.map((a) => [a.name, Boolean(a.signedAt), a.marked]), [["Kim Lee", false, true], ["Sam Nguyen", true, false]]);
console.log("✓ toolbox talks: recorded by admin/office, signed on the phone (or ticked as there)");

// --- reviews and warnings ---
assert.equal((await call(T, "/api/hr/staff/u_sam/reviews", "POST", { kind: "annual", heldOn: day(0) })).status, 403);
r = await call(A, "/api/hr/staff/u_sam/reviews", "POST", { kind: "probation", heldOn: day(0), summary: "Settling in well", strengths: "Customers love him", improve: "Reports same day", outcome: "passed" }); const rev = r.j.id;
r = await call(T, "/api/hr/staff/u_sam/reviews"); assert.equal(r.j.reviews.length, 0, "drafts aren't shown to them");
await call(A, `/api/hr/reviews/${rev}/share`, "POST", {});
assert.equal((await call(A, `/api/hr/reviews/${rev}`, "PUT", { summary: "changed" })).status, 409, "shared records can't be changed");
assert.equal((await call(A, `/api/hr/reviews/${rev}`, "DELETE")).status, 409);
r = await call(A, "/api/hr/staff/u_sam/reviews", "POST", { kind: "warning_first", heldOn: day(0), happened: "Two reports sent 3 days late" }); const warn = r.j.id;
assert.equal((await call(A, `/api/hr/reviews/${warn}/share`, "POST", {})).status, 400, "a warning needs what must change");
await call(A, `/api/hr/reviews/${warn}`, "PUT", { expected: "Reports sent the same day", byWhen: "From now", consequence: "A final warning", supportOffered: true });
assert.match((await call(A, `/api/hr/reviews/${warn}/share`, "POST", {})).j.error, /chance to respond/);
await call(A, `/api/hr/reviews/${warn}`, "PUT", { reasonExplained: true, theirResponse: "Van broke down twice" });
await call(A, `/api/hr/reviews/${warn}/share`, "POST", {});
assert.equal((await call(T, "/api/me")).j.hrToDo, 2);
assert.equal((await call(K, `/api/hr/reviews/${warn}/ack`, "POST", { agree: true, typedName: "Kim Lee", signature: sig })).status, 404);
assert.equal((await call(T, `/api/hr/reviews/${warn}/ack`, "POST", { typedName: "Sam Nguyen", signature: sig })).status, 400);
await call(T, `/api/hr/reviews/${warn}/ack`, "POST", { agree: true, typedName: "Sam Nguyen", signature: sig, comment: "I don't agree – the van was in the shop." });
const rec = await call(T, `/api/hr/reviews/${warn}/record`);
assert.match(rec.text, /Matches – unchanged/); assert.match(rec.text, /van was in the shop/); assert.match(rec.text, /does not mean I agree/);
db.prepare("UPDATE hr_reviews SET happened = 'Something worse' WHERE id = ?").run(warn);
assert.match((await call(A, `/api/hr/reviews/${warn}/record`)).text, /DOES NOT MATCH/);
assert.equal((await call(K, `/api/hr/reviews/${warn}/record`)).status, 404);
r = await call(A, "/api/hr/staff/u_sam/reviews", "POST", { kind: "checkin", heldOn: day(0) });
assert.equal((await call(A, `/api/hr/reviews/${r.j.id}`, "DELETE")).status, 200, "a draft can be deleted");
console.log("✓ reviews and warnings: drafts, Fair Dismissal Code checks before sharing a warning, acknowledged (not agreed) with a comment, tamper check");

// --- daily reminder for training ---
const at = new Date(day(0) + "T08:00:00+10:00");
await HR.hrDaily(env, at);
assert.ok(db.prepare("SELECT title FROM tasks").all().some((t) => /Sam Nguyen's Provide first aid HLTAID011 expires/.test(t.title)));
console.log("✓ training expiring adds a To do task");
console.log("\nAll update 83 tests passed.");
