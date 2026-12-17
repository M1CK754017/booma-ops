// Update 114: map addresses – case-insensitive look-ups in the Queensland list, unit formats, rough spots looked up again,
// a forgiving address search box.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, geoState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const G = await import(ROOT + "/src/routes/geo.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const db = env.DB.raw;
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_off','o@b.com','Olive','office',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const O = (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "o@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: O, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); return r.json(); };
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

// reading unit styles
const pu = (a) => { const p = G.parseAddress(a); return [p.unit, p.number, p.street, p.locality].join("|"); };
for (const [a, want] of [["3/12 Board St, Deagon QLD 4017", "3|12|BOARD STREET|DEAGON"], ["Unit 3, 12 Board St, Deagon", "3|12|BOARD STREET|DEAGON"], ["Apartment 4, 12 Board St, Deagon", "4|12|BOARD STREET|DEAGON"],
  ["Villa 2/15 Board St, Deagon", "2|15|BOARD STREET|DEAGON"], ["Townhouse 7, 22 Rainbow St, Sandgate QLD 4017", "7|22|RAINBOW STREET|SANDGATE"], ["Level 2, 40 Queen St, Brisbane City QLD 4000", "|40|QUEEN STREET|BRISBANE CITY"],
  ["Lot 5 Bald Hills Rd, Bracken Ridge", "||BALD HILLS ROAD|BRACKEN RIDGE"], ["3/12-14 Board St, Deagon", "3|12|BOARD STREET|DEAGON"], ["259 Brighton Road, Sandgate QLD 4017", "|259|BRIGHTON ROAD|SANDGATE"]])
  assert.equal(pu(a), want, a);
ok(true, "unit, apartment, villa, townhouse, level, lot and range addresses are read");

// look-ups: compared in capitals on both sides, exact house found
let r = await J("/api/geo/points", "POST", { addresses: ["259 Brighton Road, Sandgate QLD 4017", "Unit 2, 12 Board St, Deagon QLD 4017", "Apartment 9, 22 Rainbow St, Sandgate"] });
ok(Object.values(r.points).every((p) => p.quality === "exact"), "every address found exactly: " + Object.values(r.points).map((p) => p.quality));
ok(geoState.queries.some((q) => /UPPER\(street_full\) = 'BOARD STREET' AND UPPER\(locality\) = 'DEAGON'/.test(q)), "the query compares UPPER(street_full) and UPPER(locality)");
const u2 = db.prepare("SELECT label FROM geo_cache WHERE addr_key LIKE 'UNIT 2 12 BOARD%'").get();
ok(u2 && /^U2\/12 Board Street/.test(u2.label), "a unit address lands on that unit: " + (u2 && u2.label));
const house = db.prepare("SELECT label FROM geo_cache WHERE addr_key LIKE '259 BRIGHTON%'").get();
ok(house && /^259 Brighton Road/.test(house.label), "a house lands on the house, not one of the units at that number");

// rough spots from before the fix are looked up again
db.prepare("INSERT INTO geo_cache (addr_key, lat, lng, quality, label, looked_at) VALUES ('5 FLINDERS PARADE SANDGATE QLD 4017', -27.32, 153.07, 'suburb', 'Sandgate', '2026-12-10T00:00:00Z')").run();
db.prepare("INSERT INTO geo_cache (addr_key, lat, lng, quality, label, looked_at) VALUES ('7 CLIFF STREET DEAGON QLD 4017', -27.33, 153.06, 'exact', '7 Cliff Street', '2026-12-10T00:00:00Z')").run();
const before = geoState.queries.length;
r = await J("/api/geo/points", "POST", { addresses: ["5 Flinders Parade, Sandgate QLD 4017", "7 Cliff Street, Deagon QLD 4017"] });
ok(r.points["5 Flinders Parade, Sandgate QLD 4017"].quality === "exact", "an address placed by suburb before the fix is looked up again and found exactly");
ok(!geoState.queries.slice(before).some((q) => /CLIFF/.test(q)), "exact spots already known aren't looked up again");

// address search box
const s = async (q) => (await J("/api/address-search?q=" + encodeURIComponent(q))).suggestions;
let sg = await s("Unit 9/86 Brighton Rd, Sandgate");
ok(sg.length === 1 && sg[0].streetNumber === "9/86" && sg[0].address === "U9/86 Brighton Road Sandgate QLD", "“Unit 9/86 Brighton Rd, Sandgate” finds U9/86 and fills in 9/86");
sg = await s("86 brighton rd");
ok(sg.length === 4 && sg[0].streetNumber === "86" && sg[1].streetNumber === "1/86", "“86 brighton rd” lists the house first, then its units");
sg = await s("12 Board St, Deagon");
ok(sg.length === 1 && sg[0].suburb === "Deagon", "commas and St are fine");
console.log(pass + " checks passed");
