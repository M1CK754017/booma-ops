// Update 88: service map – addresses on the map (Queensland address service, cached), routes (OpenRouteService or straight lines), "Who's nearby".
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, makeAI, makeMedia, geoState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_WEBSITE: "www.boomapests.com.au" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_off','o@b.com','Olive','office',?,NULL), ('u_tech','t@b.com','Sam Nguyen','technician',?,'u_sam')").run(pw, pw, pw);
db.prepare("INSERT INTO customers (id, name, phone, address, ghl_contact_id) VALUES ('cu_j','Jasmin Spletter','0447 895 616','259 Brighton Road, Sandgate QLD 4017','c_jasmin')").run();
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at, appointment_id) VALUES ('s1','pest-service-report',1,'BPC-GPR-1','cu_j','u_tech','submitted',?, ?, 'e1')").run(JSON.stringify({ targetPests: ["German cockroaches"], serviceType: ["Internal"] }), new Date().toISOString());
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const raw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);
  const ct = r.headers.get("Content-Type") || ""; let j;
  if (ct.includes("json")) j = await r.json(); else j = new Uint8Array(await r.arrayBuffer());
  return { status: r.status, j, headers: r.headers };
};
const G = await import(ROOT + "/src/routes/geo.js");

// --- reading addresses ---
const pa = (a) => { const p = G.parseAddress(a); return [p.number, p.street, p.locality, p.postcode].join("|"); };
assert.equal(pa("259 Brighton Road, Sandgate QLD 4017"), "259|BRIGHTON ROAD|SANDGATE|4017");
assert.equal(pa("12 Board St, Deagon QLD 4017"), "12|BOARD STREET|DEAGON|4017");
assert.equal(pa("U2/45 Lascelles St Brighton Qld 4017 Australia"), "45|LASCELLES STREET|BRIGHTON|4017");
assert.equal(pa("1 Pier Ave, Shorncliffe"), "1|PIER AVENUE|SHORNCLIFFE|");
assert.equal(pa("3 Bald Hills Rd Bracken Ridge"), "3|BALD HILLS ROAD|BRACKEN RIDGE|");
assert.equal(G.addrKey(" 12 Board St,  Deagon "), "12 BOARD ST DEAGON");
console.log("✓ addresses are read into number, street, suburb (units, abbreviations, no commas)");

// --- access ---
assert.equal((await call(T, "/api/geo/nearby?address=" + encodeURIComponent("7 Rainbow St, Sandgate")) ).status, 403, "technicians can't use Who's nearby (they can map their own day since update 91)");
assert.equal((await call(O, "/api/geo/status")).j.roads, false);

// --- points: exact, street, suburb, not found; cached ---
let r = await call(O, "/api/geo/points", "POST", { addresses: ["259 Brighton Road, Sandgate QLD 4017", "12 Board St, Deagon QLD 4017", "5 Nowhere Street, Sandgate", "Somewhere odd", "", "259 Brighton Road, Sandgate QLD 4017"] });
assert.equal(r.status, 200, JSON.stringify(r.j));
const P = r.j.points;
assert.equal(P["259 Brighton Road, Sandgate QLD 4017"].quality, "exact");
assert.ok(Math.abs(P["259 Brighton Road, Sandgate QLD 4017"].lat + 27.32) < 0.02);
assert.equal(P["12 Board St, Deagon QLD 4017"].quality, "exact");
assert.equal(P["5 Nowhere Street, Sandgate"].quality, "suburb", "street not found → middle of the suburb");
assert.equal(P["Somewhere odd"].quality, "none");
assert.equal(r.j.pending, 0);
const n1 = geoState.queries.length;
r = await call(O, "/api/geo/points", "POST", { addresses: ["259 Brighton Road, Sandgate QLD 4017", "12 Board St, Deagon QLD 4017", "Somewhere odd"] });
assert.equal(geoState.queries.length, n1, "second time comes from the cache – no look-ups");
// many new ones: 20 at a time
const many = Array.from({ length: 27 }, (_, i) => `${i + 1} Brighton Road, Sandgate QLD 4017`).filter((a) => !a.startsWith("259"));
r = await call(O, "/api/geo/points", "POST", { addresses: many });
assert.equal(r.j.pending, 7, "20 new look-ups per call, the rest next call");
r = await call(O, "/api/geo/points", "POST", { addresses: many });
assert.equal(r.j.pending, 0);
console.log("✓ addresses found exactly, by suburb when the street isn't, or not at all; cached; 20 new per call");

// --- route: straight without a key, roads with one ---
const a1 = P["259 Brighton Road, Sandgate QLD 4017"], a2 = P["12 Board St, Deagon QLD 4017"];
r = await call(O, "/api/geo/route", "POST", { points: [a1, a2] });
assert.equal(r.j.source, "straight"); assert.ok(r.j.km > 0 && r.j.minutes >= 1); assert.equal(r.j.line.length, 2);
assert.equal(geoState.ors.length, 0, "no key – nothing sent to OpenRouteService");
env.ORS_API_KEY = "5b3ce3597851110001cf6248abcdefabcdefabcdef";
r = await call(O, "/api/geo/route", "POST", { points: [a1, a2] });
assert.deepEqual([r.j.source, r.j.km, r.j.minutes], ["ors", 12.3, 25]);
assert.ok(r.j.line.length >= 3, "the road line follows the route");
const sent = geoState.ors.at(-1);
assert.equal(sent.auth, env.ORS_API_KEY); assert.equal(JSON.stringify(sent.body).includes("Brighton"), false, "only coordinates are sent");
assert.deepEqual(sent.body.coordinates[0], [a1.lng, a1.lat]);
geoState.orsFail = true;
r = await call(O, "/api/geo/route", "POST", { points: [a1, a2] });
assert.equal(r.j.source, "straight"); assert.match(r.j.error, /quota/);
geoState.orsFail = false;
console.log("✓ routes: OpenRouteService road line, km and minutes with a key (coordinates only); straight lines without one or if it fails");

// --- who's nearby ---
r = await call(O, "/api/geo/nearby?address=" + encodeURIComponent("7 Rainbow St, Sandgate QLD 4017"));
assert.equal(r.status, 200, JSON.stringify(r.j));
const opts = r.j.options;
assert.ok(opts.length >= 2, JSON.stringify(opts));
assert.equal(opts[0].technician, "Michael Johnson", "Michael's Sandgate jobs today are closest");
assert.equal(opts[0].jobsThatDay, 2);
assert.equal(opts[0].nearSuburb, "Sandgate");
assert.deepEqual([opts[0].minutes, opts[0].km, opts[0].rough], [5, 2.5, false], "drive times from the OpenRouteService matrix");
assert.ok(opts.every((o, i) => !i || opts[i - 1].straightKm <= o.straightKm), "closest first");
assert.ok(!opts.some((o) => o.technician === "Unassigned"), "unassigned jobs aren't suggested");
assert.equal(geoState.ors.at(-1).path, "/v2/matrix/driving-car");
// Sam on leave today → his today option disappears
const samToday = opts.find((o) => o.technician === "Sam Nguyen" && o.date === opts[0].date);
assert.ok(samToday, "Sam (Deagon) is near too");
db.prepare("INSERT INTO leave_requests (id, user_id, kind, start_date, end_date, part_day, status, requested_at) VALUES ('lv1', 'u_tech', 'annual', ?, ?, 'full', 'approved', ?)").run(samToday.date, samToday.date, new Date().toISOString());
r = await call(O, "/api/geo/nearby?address=" + encodeURIComponent("7 Rainbow St, Sandgate QLD 4017"));
assert.ok(!r.j.options.some((o) => o.technician === "Sam Nguyen" && o.date === samToday.date), "nobody on leave that day is suggested");
delete env.ORS_API_KEY;
r = await call(O, "/api/geo/nearby?address=" + encodeURIComponent("7 Rainbow St, Sandgate QLD 4017"));
assert.equal(r.j.roads, false); assert.ok(r.j.options.every((o) => o.rough), "without a key the drive times are marked rough");
r = await call(O, "/api/geo/nearby?address=" + encodeURIComponent("Somewhere odd"));
assert.match(r.j.message, /couldn't find/);
assert.equal((await call(O, "/api/geo/nearby?address=ab")).status, 400);
console.log("✓ Who's nearby: technicians already working near the address, closest first, with drive times; rough without a key");
// the key saved (encrypted) in Settings › Integrations is used
const A2 = A;
assert.equal((await call(O, "/api/settings/integrations/routing", "PUT", { ORS_API_KEY: "5b3ce3597851110001cf6248aaaaaaaaaaaaaaaa" })).status, 403, "admin only");
assert.equal((await call(A2, "/api/settings/integrations/routing", "PUT", { ORS_API_KEY: "has space in it here ok" })).status, 400);
r = await call(A2, "/api/settings/integrations/routing", "PUT", { ORS_API_KEY: "5b3ce3597851110001cf6248aaaaaaaaaaaaaaaa" });
assert.equal(r.status, 200, JSON.stringify(r.j));
assert.equal((await call(O, "/api/geo/status")).j.roads, true);
r = await call(O, "/api/geo/route", "POST", { points: [a1, a2] });
assert.equal(r.j.source, "ors"); assert.equal(geoState.ors.at(-1).auth, "5b3ce3597851110001cf6248aaaaaaaaaaaaaaaa");
console.log("✓ the OpenRouteService key is saved in Settings › Integrations (admin) and used");
console.log("ALL u88 OK");
