import { need as __need } from "./need.mjs";
import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
// End-to-end API test of the Worker with shims.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module"; const sharp = __need("sharp");
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";

stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);

const env = {
  DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(),
  TWO_FACTOR_OFF: "1", SESSION_SECRET: "x".repeat(40), GHL_API_TOKEN: "tok", GHL_LOCATION_ID: "loc",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_ABN: "98 288 297 436", BUSINESS_ADDRESS: "75 Finnie Rd, Deagon, Qld, 4017",
  BUSINESS_EMAIL: "admin@boomapests.com.au", BUSINESS_WEBSITE: "www.boomapests.com.au", BUSINESS_PHONE: "1300 004 017"
};
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const BASE = "https://ops.test";
let cookie = "";
async function call(path, { method = "GET", body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = cookie;
  let b = body;
  if (body !== undefined && !raw && !(body instanceof URLSearchParams)) { b = JSON.stringify(body); h["Content-Type"] = "application/json"; }
  if (body instanceof URLSearchParams) h["Content-Type"] = "application/x-www-form-urlencoded";
  const res = await worker.fetch(new Request(BASE + path, { method, body: b, headers: h, redirect: "manual" }), env, ctx);
  await Promise.all(pending.splice(0));
  return res;
}

// user
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,licence_numbers,password_hash) VALUES (?,?,?,?,?,?)")
  .run("usr_mj", "michael@boomapests.com.au", "Michael Johnson", "admin", "PMT014286925, QBCC15557599", await hashPassword("correct-horse-battery"));

let r = await call("/");
assert.equal(r.status, 200); assert.match(await r.text(), /Sign in to the operations dashboard/);
r = await call("/api/forms/templates"); assert.equal(r.status, 401);
r = await call("/forms/app.js"); assert.equal(r.status, 200); assert.match(await r.text(), /Sign in/, "static files are behind login");

r = await call("/login", { method: "POST", body: new URLSearchParams({ email: "michael@boomapests.com.au", password: "wrong" }) });
assert.equal(r.status, 401);
r = await call("/login?next=/forms/", { method: "POST", body: new URLSearchParams({ email: "Michael@BoomaPests.com.au", password: "correct-horse-battery" }) });
assert.equal(r.status, 302); assert.equal(r.headers.get("Location"), "/forms/");
cookie = r.headers.get("Set-Cookie").split(";")[0];
console.log("✓ login");

r = await call("/forms/"); assert.match(await r.text(), /Booma Operations/); console.log("✓ app served after login (classic dashboard retired in update 66)");
r = await call("/forms/"); assert.match(await r.text(), /app\.js/);

r = await call("/api/customers/search?q=jasmin"); let j = await r.json();
assert.equal(j.contacts[0].name, "Jasmin Spletter"); console.log("✓ legacy customer search still works");

r = await call("/api/weather?suburb=Sandgate&date=2026-11-11&time=16:15"); j = await r.json();
assert.equal(j.success, true, JSON.stringify(j)); console.log("✓ legacy weather", j.windDirectionCompass, j.windSpeed, j.matchedTime);
const before = outbound.length;
r = await call("/api/weather?suburb=Sandgate&date=2026-11-11&time=16:15&lat=-27.3&lon=153.1"); j = await r.json();
assert.equal(j.success, true); assert.ok(!outbound.slice(before).some((o) => o.url.includes("geocoding")), "coords skip geocoding");
console.log("✓ weather with coordinates skips geocoding");

r = await call("/api/submissions", { method: "POST", body: { templateKey: "pest-service-report", ghlContactId: "c_jasmin" } });
j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j));
const sub = j.submission; const id = sub.id;
assert.equal(sub.data.clientName, "Jasmin Spletter"); assert.equal(sub.data._suburb, "Sandgate");
console.log("✓ draft created with prefill", sub.data.siteAddress, sub.data.serviceDate, sub.data.startTime);

// uploads
const jpg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 210, b: 200 } } })
  .composite([{ input: Buffer.from('<svg width="1200" height="800"><rect x="100" y="300" width="1000" height="400" fill="#8a9a8f"/><polygon points="80,300 600,80 1120,300" fill="#5d6b62"/><text x="600" y="560" font-size="64" text-anchor="middle" fill="#fff" font-family="Arial">Sample property photo</text></svg>') }])
  .jpeg().toBuffer();
r = await call(`/api/submissions/${id}/attachments?field=photos`, { method: "POST", body: jpg, raw: true, headers: { "Content-Type": "image/jpeg" } });
j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j)); const photoId = j.attachment.id;
const sig = await sharp(Buffer.from('<svg width="500" height="160" xmlns="http://www.w3.org/2000/svg"><path d="M20 120 C 80 20, 120 140, 180 60 S 280 130, 330 50 S 420 110, 480 70" stroke="#162033" stroke-width="4" fill="none"/></svg>')).png().toBuffer();
r = await call(`/api/submissions/${id}/attachments?field=reportPhoto`, { method: "POST", body: sig, raw: true, headers: { "Content-Type": "image/png" } });
j = await r.json(); const sigId = j.attachment.id;
r = await call(`/api/submissions/${id}/attachments?field=technicianComments`, { method: "POST", body: sig, raw: true, headers: { "Content-Type": "image/png" } });
assert.equal(r.status, 400);
r = await call(`/api/submissions/${id}/attachments?field=photos`, { method: "POST", body: "hello", raw: true, headers: { "Content-Type": "text/plain" } });
assert.equal(r.status, 415); console.log("✓ uploads + upload validation");

// incomplete submit
r = await call(`/api/submissions/${id}/submit`, { method: "POST", body: { data: { ...sub.data, targetPests: ["Other"], safeToCommence: "No" } } });
j = await r.json(); assert.equal(r.status, 422);
const paths = j.errors.map((e) => e.path);
for (const p of ["finishTime", "windDirection", "products", "technicianComments", "targetPestsOther", "safetyNotes"]) assert.ok(paths.includes(p), "expected error for " + p);
console.log("✓ validation:", j.errors.length, "errors e.g.", j.errors.slice(0, 3).map((e) => e.message).join(" | "));

const full = {
  ...sub.data,
  serviceDate: "2026-11-11", startTime: "16:15", finishTime: "16:45",
  clientPhone: "+61447895616", clientEmail: "jasmin@example.com",
  serviceInterval: "Other", serviceType: "Initial", propertyType: "Domestic", buildingType: "Single storey",
  targetPests: ["Cockroaches", "Silverfish", "Spiders", "Fleas", "Ants"],
  windDirection: "NE", windSpeed: 19, temperature: 26.8, rainfall: 0,
  products: [
    { productId: "prd_stardust_pro", area: "Internal", rate: "Applied as per label at 5 g/m² to internal voids and harbourages", totalApplied: 35, unit: "g" },
    { productId: "prd_temprid_75", area: "Internal", rate: "10 mL/L mixed solution applied to internal skirtings and target areas", totalApplied: 1.5, unit: "L" },
    { productId: "prd_biflex_aqua_max", area: "External", rate: "Mixed at 75 mL per 10 L as per label rate (50–100 mL/10 L)", totalApplied: 10, unit: "L" },
    { productId: "prd_goliath_gel", area: "Internal", rate: "Applied at rate of 0.6 g per kg as per label rate, ready to use", totalApplied: 4.5, unit: "g" }
  ],
  spillKit: "Yes", msds: "Yes", ppeAvailable: "Yes", firstAid: "Yes", safeToCommence: "Yes",
  ppeUsed: ["Overalls", "Gloves", "Respirator", "Enclosed footwear", "Glasses", "Hat"],
  baitStationsServiced: "No", technicianComments: "Today's end of lease inspection showed very little pest activity. All key areas were checked, and no signs of infestation were found. A standard internal and external treatment was carried out as a preventative measure to keep the property protected. Ongoing maintenance is important for long-term control, so I recommend continuing with a regular 12-month service schedule.",
  photos: [{ id: photoId, caption: "Gel bait placed in kitchen hinges and under sink.\nCustomer advised not to spray over placements." }],
  reportPhoto: [{ id: sigId }],
  junkField: "<script>alert(1)</script>"
};
r = await call(`/api/submissions/${id}`, { method: "PUT", body: { data: full } }); assert.equal(r.status, 200);

// draft preview renders
r = await call(`/reports/${id}`); let page = await r.text(); assert.match(page, /DRAFT/);

r = await call(`/api/submissions/${id}/submit`, { method: "POST", body: { data: full } });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
assert.equal(j.submission.report_number, "PSR-000001");
assert.ok(!("junkField" in j.submission.data) && !("_suburb" in j.submission.data), "unknown fields dropped");
const publicUrl = j.publicUrl;
console.log("✓ submitted", j.submission.report_number, publicUrl.slice(0, 60) + "…");

const chem = env.DB.raw.prepare("SELECT product_name, area, total_applied, unit, wind_direction, temperature_c FROM chemical_applications").all();
assert.equal(chem.length, 4); console.log("✓ chemical records:", chem.map((c) => `${c.product_name} ${c.total_applied}${c.unit}`).join(", "));
assert.ok(outbound.some((o) => o.url.endsWith("/contacts/c_jasmin/notes")), "GHL note added");
console.log("✓ HighLevel note:", outbound.find((o) => o.url.endsWith("/notes")).body.body.split("\n")[0]);

r = await call(`/api/submissions/${id}`, { method: "PUT", body: { data: full } }); assert.equal(r.status, 409);
console.log("✓ submitted reports are locked");

r = await call(`/reports/${id}`); page = await r.text();
assert.ok(!/DRAFT<\/div>/.test(page)); assert.match(page, /PMT014286925/); assert.match(page, /Temprid 75/);
writeFileSync(new URL("./out/report-auth.html", import.meta.url).pathname, page);

// public link (no cookie)
const saved = cookie; cookie = "";
const token = publicUrl.split("/r/")[1];
r = await call(`/r/${token}`); assert.equal(r.status, 200); page = await r.text();
assert.match(page, new RegExp(`/r/${token.replace(/\./g, "\\.")}/a/${photoId}`));
r = await call(`/r/${token}/a/${photoId}`); assert.equal(r.status, 200); assert.equal(r.headers.get("Content-Type"), "image/jpeg");
r = await call(`/r/${token.slice(0, -2)}00`); assert.equal(r.status, 404);
r = await call(`/r/${token}/pdf`); assert.equal(r.status, 501);
r = await call(`/api/attachments/${photoId}`); assert.equal(r.status, 401);
cookie = saved; console.log("✓ public signed link works; tampered link rejected; photos private without it");

// send
r = await call(`/api/submissions/${id}/send`, { method: "POST", body: { method: "sms" } }); assert.equal(r.status, 200);
const sms = outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop();
console.log("✓ SMS via HighLevel:", sms.body.message);
r = await call(`/api/submissions/${id}/send`, { method: "POST", body: { method: "email" } }); assert.equal(r.status, 200);

r = await call("/api/submissions?status=submitted"); j = await r.json(); assert.equal(j.submissions[0].client_name, "Jasmin Spletter");
r = await call(`/api/submissions/${id}/events`); j = await r.json(); console.log("✓ events:", j.events.map((e) => e.type).join(", "));

// second report numbers sequentially
r = await call("/api/submissions", { method: "POST", body: { templateKey: "pest-service-report" } }); j = await r.json();
const id2 = j.submission.id;
const full2 = { ...full, photos: [], reportPhoto: undefined, clientName: "Walk-in", siteAddress: "1 Test St Deagon 4017" };
r = await call(`/api/submissions/${id2}/submit`, { method: "POST", body: { data: full2 } }); j = await r.json();
assert.equal(j.submission.report_number, "PSR-000002", JSON.stringify(j)); console.log("✓ numbering", j.submission.report_number);
r = await call(`/api/submissions/${id2}/send`, { method: "POST", body: { method: "sms" } }); assert.equal(r.status, 400);

// logout + rate limiting
r = await call("/logout"); assert.equal(r.status, 302);
r = await call("/api/me"); assert.equal(r.status, 401); console.log("✓ logout revokes session");
cookie = "";
for (let i = 0; i < 8; i++) await call("/login", { method: "POST", body: new URLSearchParams({ email: "x@y.com", password: "nope" }) });
r = await call("/login", { method: "POST", body: new URLSearchParams({ email: "x@y.com", password: "nope" }) });
assert.equal(r.status, 429); console.log("✓ login rate limit");

writeFileSync(new URL("./out/state.json", import.meta.url).pathname, JSON.stringify({ id }));
console.log("\nALL API TESTS PASSED");
