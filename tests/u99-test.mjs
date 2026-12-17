// Update 99: 24-hour draft alert (To do task once, closes itself) and the More tile numbers (/api/tiles).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { draftAlerts } = await import(ROOT + "/src/routes/alerts.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Kim Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_tech2", "tech2@b.com", "technician", "Other Tech"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com"), tech2 = await login("tech2@b.com");

const now = Date.now(), ago = (h) => new Date(now - h * 3600e3).toISOString();
const mk = async (c, client, hoursAgo) => {
  const r = await J(c, "/api/submissions", "POST", { templateKey: "pest-service-report" });
  assert.equal(r.__status, 201, JSON.stringify(r).slice(0, 200));
  env.DB.raw.prepare("UPDATE form_submissions SET created_at = ?, data = json_set(data, '$.clientName', ?) WHERE id = ?").run(ago(hoursAgo), client, r.submission.id);
  return r.submission.id;
};
const fresh = await mk(tech, "Fresh Customer", 3);
const late = await mk(tech, "Jasmin Spletter", 30);
const late2 = await mk(tech2, "Bob Brown", 50);
const ancient = await mk(tech, "Old Customer", 24 * 20);

// ---- the alert ----
let r = await draftAlerts(env, new Date(now));
assert.deepEqual(r, { made: 2, closed: 0 });
const tasks = env.DB.raw.prepare("SELECT * FROM tasks ORDER BY title").all();
assert.equal(tasks.length, 2);
assert.match(tasks[0].title, /^Report not finished: Pest Service Report – Bob Brown$/);
assert.match(tasks[1].title, /Jasmin Spletter/); assert.match(tasks[1].detail, /Sam Nguyen started it .* still a draft/); assert.match(tasks[1].detail, /closes itself/);
assert.ok(!tasks.some((t) => /Fresh|Old Customer/.test(t.title)), "not the 3-hour one, not the 20-day-old one");
console.log("✓ Drafts over 24 hours become To do tasks (named, with technician); fresh and very old drafts don't");

r = await draftAlerts(env, new Date(now + 3600e3));
assert.deepEqual(r, { made: 0, closed: 0 }, "only once per report");
console.log("✓ Only one task per report, however often it runs");

// ---- tiles ----
let t = await J(office, "/api/tiles");
assert.equal(t.reportsLate, 3, "office sees all late drafts (incl. the 20-day one)"); assert.equal(t.todo, 2); assert.equal(t.invoicesOverdue, 0); assert.equal(t.social, undefined);
t = await J(tech, "/api/tiles"); assert.equal(t.reportsLate, 2, "technician sees their own"); assert.equal(t.todo, undefined);
t = await J(tech2, "/api/tiles"); assert.equal(t.reportsLate, 1);
t = await J(admin, "/api/tiles"); assert.equal(t.social, 0); assert.equal(t.hr, 0); assert.ok("sopsToSign" in t && "hrToDo" in t);
console.log("✓ Tile numbers: office/admin see everyone's late drafts and To do; technicians their own; admin also Socials and HR");

// ---- finishing the report closes the task ----
env.DB.raw.prepare("UPDATE form_submissions SET status = 'submitted', submitted_at = ? WHERE id = ?").run(new Date().toISOString(), late);
env.DB.raw.prepare("UPDATE form_submissions SET archived_at = ? WHERE id = ?").run(new Date().toISOString(), late2);
r = await draftAlerts(env, new Date(now + 7200e3));
assert.deepEqual(r, { made: 0, closed: 2 });
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'open'").get().n, 0);
assert.equal(env.DB.raw.prepare("SELECT done_by FROM tasks LIMIT 1").get().done_by, "booma");
assert.equal((await J(office, "/api/tiles")).todo, 0);
console.log("✓ Submitting (or archiving) the report closes its task automatically");

// ---- the fresh draft later goes over 24h ----
r = await draftAlerts(env, new Date(now + 22 * 3600e3));
assert.equal(r.made, 1);
assert.match(env.DB.raw.prepare("SELECT title FROM tasks WHERE status = 'open'").get().title, /Fresh Customer/);
console.log("✓ A draft that passes 24 hours later gets its task then");
console.log("u99: all passed");
