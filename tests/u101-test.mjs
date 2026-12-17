// Update 101: incident and near-miss reports – which notices are needed, deadlines, To do tasks, recording notices, closing, photos, record.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { nextBusinessDay, noticesFor } = await import(ROOT + "/src/routes/incidents.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Kim Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_tech2", "tech2@b.com", "technician", "Other Tech"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const raw = (c, path, method = "GET", body, type) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(type ? { "Content-Type": type } : {}) }, body }), env, ctx);
const J = async (c, path, method = "GET", body) => { const r = await raw(c, path, method, body ? JSON.stringify(body) : undefined, body ? "application/json" : undefined); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com"), tech2 = await login("tech2@b.com");
const openTasks = () => env.DB.raw.prepare("SELECT title, due_date FROM tasks WHERE status = 'open' ORDER BY title").all();

// ---- rules ----
assert.equal(nextBusinessDay("2026-12-11"), "2026-12-14", "Friday → Monday");
assert.equal(nextBusinessDay("2026-12-12"), "2026-12-14", "Saturday → Monday");
assert.equal(nextBusinessDay("2026-12-14"), "2026-12-15");
assert.deepEqual(noticesFor({ treatment: "first_aid", chemical: 1 }), { whsq: false, qh: false });
assert.deepEqual(noticesFor({ treatment: "first_aid", chemical: 1, likelyMedical: true }), { whsq: false, qh: true });
assert.deepEqual(noticesFor({ treatment: "doctor", chemical: 1 }), { whsq: true, qh: true }, "medical treatment after exposure to a substance is notifiable");
assert.deepEqual(noticesFor({ treatment: "doctor", chemical: 0 }), { whsq: false, qh: false });
assert.deepEqual(noticesFor({ treatment: "hospital", chemical: 0 }), { whsq: true, qh: false });
assert.deepEqual(noticesFor({ treatment: "none", dangerous: 1 }), { whsq: true, qh: false });
console.log("✓ Rules: next business day skips weekends; WorkSafe for hospital/death/medical after exposure/dangerous; Queensland Health for pesticide exposure likely to need medical treatment");

// ---- a near miss: nothing to notify ----
let r = await J(tech, "/api/incidents", "POST", { kind: "near_miss", occurredAt: "2026-12-10T01:00:00Z", description: "Ladder slipped on wet tiles, caught it.", location: "Sandgate" });
assert.equal(r.__status, 201, JSON.stringify(r)); assert.equal(r.incident.number, "INC-0001"); assert.deepEqual(r.incident.outstanding, []);
assert.equal(openTasks().length, 0);
console.log("✓ A technician reports a near miss (INC-0001) – no notices, no tasks");

// ---- validation ----
assert.equal((await J(tech, "/api/incidents", "POST", { kind: "x", occurredAt: "2026-12-10T01:00:00Z", description: "something happened here" })).__status, 400);
assert.equal((await J(tech, "/api/incidents", "POST", { kind: "injury", occurredAt: "2099-01-01T00:00:00Z", description: "something happened here" })).__status, 400);
assert.equal((await J(tech, "/api/incidents", "POST", { kind: "injury", occurredAt: "2026-12-10T01:00:00Z", description: "short" })).__status, 400);
console.log("✓ Needs a kind, a time not in the future, and a description");

// ---- a splash to the eye, saw a doctor: both notices (Friday 11 Dec 2026, 2pm Brisbane) ----
r = await J(tech, "/api/incidents", "POST", { kind: "exposure", occurredAt: "2026-12-11T04:00:00Z", description: "Bifenthrin mix splashed into left eye while mixing.", injury: "Stinging left eye", treatment: "doctor",
  products: [{ name: "Biflex Aqua Max" }], actions: "Flushed with water 15 minutes, drove to GP." });
const inc = r.incident;
assert.equal(inc.number, "INC-0002"); assert.equal(inc.chemical, true, "exposure means a chemical was involved");
assert.equal(inc.whsq_needed, true); assert.equal(inc.qh_needed, true); assert.equal(inc.qh_due, "2026-12-14"); assert.equal(inc.qh_written_due, "2026-12-18");
assert.deepEqual(inc.outstanding, ["whsq", "qh"]);
let t = openTasks();
assert.equal(t.length, 2); assert.ok(t.some((x) => /^Notify Queensland Health by 2026-12-14 – INC-0002/.test(x.title))); assert.ok(t.some((x) => /^NOW: notify WorkSafe Queensland – INC-0002/.test(x.title)));
assert.equal((await J(office, "/api/tiles")).incidents, 1);
console.log("✓ Eye splash needing a doctor: WorkSafe NOW + Queensland Health by Mon 14 Dec (1 business day after Friday); two To do tasks; tile shows 1");

// ---- who can see ----
assert.equal((await J(tech2, `/api/incidents/${inc.id}`)).__status, 403);
assert.equal((await J(tech2, "/api/incidents")).incidents.length, 0);
assert.equal((await J(office, "/api/incidents")).incidents.length, 2);
assert.equal((await J(tech, `/api/incidents/${inc.id}/notified`, "POST", { to: "whsq" })).__status, 403, "technicians can't record notices");
console.log("✓ Technicians see only their own; the office sees all and records notices");

// ---- record notices ----
r = await J(office, `/api/incidents/${inc.id}/notified`, "POST", { to: "whsq", ref: "WHS-123456" });
assert.equal(r.__status, 200); assert.deepEqual(r.incident.outstanding, ["qh"]);
assert.equal(openTasks().length, 1, "WorkSafe task closed");
assert.equal((await J(office, `/api/incidents/${inc.id}/notified`, "POST", { to: "qh" })).__status, 400, "how they were told is needed");
r = await J(office, `/api/incidents/${inc.id}/notified`, "POST", { to: "qh", method: "phone", ref: "PHU Metro North" });
assert.deepEqual(r.incident.outstanding, ["qh_written"]);
t = openTasks(); assert.equal(t.length, 1); assert.match(t[0].title, /Send Queensland Health the written notice by 2026-12-18 – INC-0002/);
console.log("✓ Recording WorkSafe closes its task; Queensland Health by phone → written notice task due 18 Dec");

// ---- can't close until done and prevention written ----
let c = await J(office, `/api/incidents/${inc.id}/close`, "POST", {});
assert.equal(c.__status, 400); assert.match(c.error || c.message || "", /written notice/);
r = await J(office, `/api/incidents/${inc.id}/notified`, "POST", { to: "qh_written" });
assert.deepEqual(r.incident.outstanding, []); assert.equal(openTasks().length, 0);
c = await J(office, `/api/incidents/${inc.id}/close`, "POST", {}); assert.equal(c.__status, 400); assert.match(c.error || c.message || "", /stop it happening again/);
await J(office, `/api/incidents/${inc.id}`, "PUT", { prevention: "Face shield when mixing; eyewash bottle in every ute.", cause: "No eye protection while mixing." });
assert.equal((await J(office, `/api/incidents/${inc.id}/close`, "POST", {})).__status, 200);
assert.equal((await J(office, "/api/tiles")).incidents, 0);
assert.equal((await J(tech, `/api/incidents/${inc.id}`, "PUT", { description: "changing a closed one is not allowed" })).__status, 403);
console.log("✓ Can't close until every notice is recorded and prevention is written; then closes; reporter can't change it after");

// ---- office changes facts later: a near miss turns out to be a hospital visit ----
const nm = (await J(office, "/api/incidents")).incidents.find((x) => x.number === "INC-0001");
r = await J(tech, `/api/incidents/${nm.id}`, "PUT", { kind: "injury", treatment: "hospital", injury: "Fell from ladder after all – fractured wrist" });
assert.equal(r.incident.whsq_needed, true); assert.ok(openTasks().some((x) => /WorkSafe.*INC-0001/.test(x.title)));
r = await J(office, `/api/incidents/${nm.id}`, "PUT", { whsqNeeded: false });
assert.equal(r.incident.whsq_needed, false); assert.equal(openTasks().length, 0, "office decided it's not needed – task closed");
console.log("✓ New facts add a notice (and its task); the office can decide one isn't needed (logged)");

// ---- photos and the record ----
assert.equal((await raw(tech, `/api/incidents/${inc.id}/photos`, "POST", new Uint8Array([0xff, 0xd8, 0xff, 9]), "image/jpeg")).status, 201);
const d = await J(tech, `/api/incidents/${inc.id}`);
assert.equal(d.photos.length, 1); assert.ok(d.history.some((h) => /WorkSafe Queensland notified/.test(h.action)));
assert.equal((await raw(tech, `/api/incidents/${inc.id}/photos/${d.photos[0].id}`)).status, 200);
const html = await (await raw(office, `/api/incidents/${inc.id}/record.html`)).text();
assert.match(html, /Incident record INC-0002/); assert.match(html, /Notified .*ref WHS-123456/); assert.match(html, /written notice/); assert.match(html, /Face shield/); assert.match(html, /5 years/);
console.log("✓ Photos, history and a printable record (with notices and references)");
console.log("u101: all passed");
