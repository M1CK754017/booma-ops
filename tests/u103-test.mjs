// Update 103: best order for the day – optimiser (fixed slots kept), plan API with time slots swapped, apply moves jobs in HighLevel.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, ghlState } from "./shims.mjs";
stubFetch();
const puts = []; const realFetch = globalThis.fetch;
globalThis.fetch = async (u, init) => { if (/\/calendars\/events\/appointments\/[^/]+$/.test(String(u)) && init?.method === "PUT") puts.push({ id: String(u).split("/").pop(), body: JSON.parse(init.body) }); return realFetch(u, init); };
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { bestOrder, pathCost } = await import(ROOT + "/src/routes/routeplan.js");

// ---- the optimiser ----
// start 0; stops 1..4 on a line at 0,10,20,30 from the start except the order is scrambled
const pos = [0, 30, 10, 20, 40]; const m = pos.map((a) => pos.map((b) => Math.abs(a - b)));
assert.deepEqual(bestOrder(4, m, {}), [2, 3, 1, 4], "visits in line order");
assert.equal(pathCost([2, 3, 1, 4], m), 40); assert.equal(pathCost([1, 2, 3, 4], m), 30 + 20 + 10 + 20);
const kept = bestOrder(4, m, { 0: 1 }); assert.equal(kept[0], 1, "a kept stop stays in its position");
// many stops use the heuristic and still beat the given order
const P = Array.from({ length: 13 }, (_, i) => (i * 37) % 13), M = [0, ...P].map((a) => [0, ...P].map((b) => Math.abs(a - b)));
const h = bestOrder(13, M, {}); assert.equal(new Set(h).size, 13); assert.ok(pathCost(h, M) < pathCost([...Array(13).keys()].map((i) => i + 1), M));
console.log("✓ Optimiser: shortest order, kept jobs stay put, 13 stops handled by the quicker method");

// ---- API ----
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_ADDRESS: "12 Board Street, Deagon QLD 4017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const D = "2026-12-15", t = (hm) => `${D}T${hm}:00+10:00`;
ghlState.events.length = 0;
// Sam's day: Chermside (far south) first, then Sandgate, then Bracken Ridge (west), then Shorncliffe – zig-zag
for (const [id, start, end, addr, status] of [["e1", "08:00", "09:00", "5 Gympie Road, Chermside QLD 4032", "new"], ["e2", "09:30", "10:30", "10 Seymour Street, Sandgate QLD 4017", "new"],
  ["e3", "11:00", "12:00", "3 Barrett Street, Bracken Ridge QLD 4017", "confirmed"], ["e4", "13:00", "14:00", "7 Park Parade, Shorncliffe QLD 4017", "new"]])
  ghlState.events.push({ id, calendarId: "cal_a", title: "Job " + id, startTime: t(start), endTime: t(end), appointmentStatus: status, assignedUserId: "u_sam", contactId: "c_" + id, address: addr });
assert.equal((await J(tech, "/api/geo/best-order", "POST", { date: D, technicianId: "u_sam" })).__status, 403);
let r = await J(admin, "/api/geo/best-order", "POST", { date: D, technicianId: "u_sam" });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
assert.equal(r.source, "straight"); assert.equal(r.fromOffice, true);
assert.ok(r.saving.minutes > 0, JSON.stringify(r.saving));
const order = r.best.order;
assert.deepEqual(order.map((o) => o.start), ["08:00", "09:30", "11:00", "13:00"], "same time slots");
assert.equal(order[2].id, "e3", "the confirmed job keeps its 11:00 slot"); assert.equal(order[2].kept, true);
assert.equal(order[order.length - 1].id === "e1" || order[0].id !== "e1", true, "Chermside isn't first any more");
console.log(`✓ Plan: from the Deagon office, saves ${r.saving.minutes} min / ${r.saving.km} km; confirmed job keeps its slot; slots unchanged`);

// keep everything → nothing to gain
r = await J(admin, "/api/geo/best-order", "POST", { date: D, technicianId: "u_sam", keep: ["e1", "e2", "e3", "e4"] });
assert.equal(r.saving.minutes, 0); assert.ok(r.best.order.every((o) => !o.moved));
console.log("✓ All kept → no changes suggested");

// apply
r = await J(admin, "/api/geo/best-order", "POST", { date: D, technicianId: "u_sam" });
const moves = r.best.order.filter((o) => o.moved).map((o) => ({ id: o.id, start: o.start, end: o.end }));
assert.ok(moves.length >= 2);
let a = await J(admin, "/api/geo/best-order/apply", "POST", { date: D, technicianId: "u_sam", moves: [...moves, { id: "e_other", start: "08:00", end: "09:00" }] });
assert.equal(a.moved, moves.length); assert.equal(a.results.at(-1).ok, false, "someone else's / unknown job refused");
assert.equal(puts.length, moves.length); assert.equal(puts[0].body.toNotify, false); assert.match(puts[0].body.startTime, /^2026-12-15T\d\d:\d\d:00\+10:00$/);
console.log(`✓ Apply moves ${moves.length} jobs in HighLevel (customers not notified); jobs that aren't that technician's are refused`);

// too few / missing address
ghlState.events.length = 0; ghlState.events.push({ id: "x1", calendarId: "cal_a", title: "Only", startTime: t("08:00"), endTime: t("09:00"), assignedUserId: "u_sam", address: "10 Seymour Street, Sandgate QLD 4017" });
assert.equal((await J(admin, "/api/geo/best-order", "POST", { date: D, technicianId: "u_sam" })).tooFew, true);
ghlState.events.push({ id: "x2", calendarId: "cal_a", title: "Lost", startTime: t("10:00"), endTime: t("11:00"), assignedUserId: "u_sam", address: "1 Nowhere Street, Atlantis QLD 9999" });
r = await J(admin, "/api/geo/best-order", "POST", { date: D, technicianId: "u_sam" });
assert.deepEqual(r.approximate, ["Lost"], "an address only found by suburb is named");
console.log("✓ One job → nothing to sort; a job placed only by its suburb is named");
console.log("u103: all passed");
