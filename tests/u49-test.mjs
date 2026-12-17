// Update 49: technician colours, unassigned jobs, "to be allocated" tray, booking from the tray, dashboard weather.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { sprayCheck } = await import(ROOT + "/src/routes/dashboard.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_off", "office@b.com", "office", "Kate Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const q = (sql, ...a) => env.DB.raw.prepare(sql).all(...a).map((r) => ({ ...r }));

// ---- spray check
assert.equal(sprayCheck({ rainChance: 10, rainMm: 0, windMax: 12 }).level, "good");
assert.equal(sprayCheck({ rainChance: 45, rainMm: 1, windMax: 12 }).level, "check");
assert.equal(sprayCheck({ rainChance: 10, rainMm: 0, windMax: 22 }).level, "check");
assert.equal(sprayCheck({ rainChance: 85, rainMm: 12, windMax: 32 }).level, "poor");
console.log("✓ good-to-spray check");

// ---- dashboard weather (Deagon by default), cached
let w = await J(admin, "/api/home/weather");
assert.equal(w.__status, 200, JSON.stringify(w));
assert.ok(w.now && w.today && w.tomorrow); assert.equal(w.today.spray.level, "good"); assert.equal(w.tomorrow.spray.level, "check");
w = await J(tech, "/api/home/weather?suburb=Sandgate"); assert.equal(w.__status, 200);
w = await J(tech, "/api/home/weather?suburb=Sandgate"); assert.equal(w.cached, true);
assert.equal(q("SELECT value FROM app_settings WHERE key = 'office_suburb'")[0].value, "Deagon");
console.log("✓ dashboard weather");

// ---- technician colours: fixed per technician, nobody grey "?"
let s = await J(admin, `/api/schedule?from=${today}&to=${plus(6)}`);
assert.equal(s.__status, 200);
const mj = s.technicians.find((t) => t.id === "u_mj"), sam = s.technicians.find((t) => t.id === "u_sam");
assert.ok(mj && sam, JSON.stringify(s.technicians));
assert.match(mj.color, /^#[0-9a-f]{6}$/i); assert.notEqual(mj.color, sam.color);
assert.equal(mj.initials, "MJ"); assert.equal(sam.initials, "SN");
const singh = s.jobs.find((j) => /Singh/.test(j.title));
assert.equal(singh.unassigned, true, "job with no technician is flagged");
assert.ok(!s.jobs.find((j) => /Patel/.test(j.title)).unassigned);
const s2 = await J(admin, `/api/schedule?from=${today}&to=${plus(6)}`);
assert.equal(s2.technicians.find((t) => t.id === "u_mj").color, mj.color, "colour stays the same");
let tc = await J(admin, "/api/settings/tech-colors");
assert.equal(tc.palette.length, 12); assert.ok(tc.technicians.some((t) => t.id === "u_mj"));
assert.equal((await J(office, "/api/settings/tech-colors", "PUT", { colors: { u_mj: "#dc2626" } })).__status, 403);
assert.equal((await J(admin, "/api/settings/tech-colors", "PUT", { colors: { u_mj: "not a colour" } })).__status, 400);
assert.equal((await J(admin, "/api/settings/tech-colors", "PUT", { colors: { u_mj: "#dc2626" } })).__status, 200);
s = await J(admin, `/api/schedule?from=${today}&to=${plus(6)}`);
assert.equal(s.technicians.find((t) => t.id === "u_mj").color, "#dc2626");
console.log("✓ technician colours and unassigned flags");

// ---- the tray
assert.equal((await J(tech, "/api/allocate")).__status, 403, "technicians don't see the tray");
assert.equal((await J(office, "/api/allocate", "POST", { title: "No customer" })).__status, 400);
assert.equal((await J(office, "/api/allocate", "POST", { contactId: "c_jasmin", title: "x", durationMin: 5 })).__status, 400);
const add = await J(office, "/api/allocate", "POST", { contactId: "c_jasmin", title: "Spider treatment – Spletter", durationMin: 90, neededBy: plus(10), notes: "Shed" });
assert.equal(add.__status, 201, JSON.stringify(add));
let t = await J(office, "/api/allocate");
assert.equal(t.__status, 200);
const kinds = t.items.map((i) => i.kind);
assert.ok(kinds.includes("job"), kinds.join()); assert.ok(kinds.includes("nobody"), kinds.join());
const jobItem = t.items.find((i) => i.kind === "job"), nobody = t.items.find((i) => i.kind === "nobody");
assert.equal(jobItem.durationMin, 90); assert.match(jobItem.address || "", /Brighton/i, "address defaults to the customer's");
assert.match(nobody.title, /Singh/);
console.log("✓ tray: jobs to allocate + booked with no technician");

// book the tray job onto the schedule: it leaves the tray
const d = plus(2);
const bk = await J(office, "/api/schedule", "POST", { contactId: "c_jasmin", title: jobItem.title, date: d, start: "09:00", end: "10:30", technicianId: "u_sam", calendarId: "cal_a", address: jobItem.address, allocateId: jobItem.id });
assert.equal(bk.__status, 201, JSON.stringify(bk));
const row = q("SELECT status, appointment_id FROM jobs_to_allocate WHERE id = ?", jobItem.id)[0];
assert.equal(row.status, "booked"); assert.equal(row.appointment_id, bk.id);
t = await J(office, "/api/allocate");
assert.ok(!t.items.some((i) => i.kind === "job" && i.id === jobItem.id));
assert.equal(ghlState.events.find((e) => e.id === bk.id)?.assignedUserId, "u_sam");

// assign the booked job with no technician
const put = await J(office, "/api/schedule/" + nobody.id, "PUT", { contactId: "c6", title: nobody.title, date: nobody.date, start: nobody.start, end: "13:00", technicianId: "u_mj", calendarId: nobody.calendarId });
assert.ok([200, 201].includes(put.__status), JSON.stringify(put));
t = await J(office, "/api/allocate");
assert.ok(!t.items.some((i) => i.kind === "nobody" && i.id === nobody.id), "assigned job leaves the tray");

// remove
const add2 = await J(office, "/api/allocate", "POST", { contactId: "c2", title: "Possum check – Patel" }); assert.equal(add2.__status, 201, JSON.stringify(add2));
assert.equal((await J(office, "/api/allocate/" + add2.id, "DELETE")).__status, 200);
t = await J(office, "/api/allocate");
assert.ok(!t.items.some((i) => i.id === add2.id));
console.log("✓ tray: book, assign, remove");

console.log("\nAll update 49 checks passed.");
