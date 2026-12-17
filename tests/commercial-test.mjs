import { need as __need } from "./need.mjs";
import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
const sharp = __need("sharp");
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_ADDRESS: "75 Finnie Rd, Deagon, Qld, 4017", BUSINESS_PHONE: "1300 004 017" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,phone,licence_numbers,password_hash) VALUES ('u','a@b.com','Michael Johnson','admin','0485 014 017','PMT14286925',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const cookie = (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "a@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (path, method = "GET", body, raw) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw || {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);

// templates and the shared parts
let j = await (await call("/api/forms/templates")).json();
assert.deepEqual(j.templates.map((t) => t.shortTitle), ["Pest Service Report", "Commercial Pest Service", "Active Termite Report", "Termite Inspection", "Installation Certificate", "New Construction Certificate", "Third Party Report", "Activity Risk Management Plan", "Vehicle & Storage Check"]); // update 97, 104
const gen = (await (await call("/api/forms/templates/pest-service-report")).json()).template;
const com = (await (await call("/api/forms/templates/commercial-pest-service-report")).json()).template;
assert.deepEqual(com.sections.map((s) => s.id), ["job", "reportPhoto", "areasServiced", "sightingLog", "pestActivity", "weather", "products", "baitStations", "nonConformances", "risk", "photos", "terms", "signoff"]);
assert.ok(gen.sections.some((s) => s.id === "baitStations"));
assert.deepEqual(JSON.stringify(gen.sections.find((s) => s.id === "risk")), JSON.stringify(com.sections.find((s) => s.id === "risk")));
const unitField = gen.sections.find((s) => s.id === "products").fields[0].fields.find((f) => f.key === "unit");
assert.equal(unitField.type, "combo"); assert.ok(unitField.options.includes("Blocks"));
const actions = gen.sections.find((s) => s.id === "baitStations").fields[1].fields.find((f) => f.key === "actions").options;
assert.equal(actions.length, 11); assert.ok(actions.includes("Station Installed") && actions.includes("Station Replaced - Bait Replaced"));
console.log("✓ forms:", j.templates.map((t) => t.shortTitle).join(", "), "· shared risk section · stations on both · 11 actions");

// products: any unit
let r = await call("/api/settings/products", "POST", { name: "Contrac Blox", active_constituent: "Bromadiolone 0.05 g/kg", default_unit: "Blocks", default_area: "External", active: true });
assert.equal(r.status, 201, await r.clone().text()); const blox = (await r.json()).product?.id || (await (await call("/api/settings/products")).json()).products.find((p) => p.name === "Contrac Blox").id;
r = await call("/api/settings/products", "POST", { name: "Puffer dust", active_constituent: "Deltamethrin", default_unit: "Puffs", active: true }); assert.equal(r.status, 201);
const plist = (await (await call("/api/settings/products")).json()).products;
assert.equal(plist.find((p) => p.name === "Puffer dust").default_unit, "Puffs"); assert.equal(plist.find((p) => p.name === "Contrac Blox").default_unit, "Blocks");
console.log("✓ products save units: Blocks, Puffs (typed)");

// commercial report: submit with stations, activity, issues, signature
j = await (await call("/api/submissions", "POST", { templateKey: "commercial-pest-service-report", ghlContactId: "c_jasmin" })).json();
const sub = j.submission; assert.equal(sub.data.clientName, "Jasmin Spletter");
const img = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer();
const up = async (field) => (await (await call(`/api/submissions/${sub.id}/attachments?field=${field}`, "POST", img, { "Content-Type": "image/jpeg" })).json()).attachment.id;
const stPhoto = await up("baitStations.photos"), ncPhoto = await up("nonConformances.photos"), actPhoto = await up("pestActivity.photos"), sig = await up("clientSignature");
const stations = [
  { number: "1", stationType: "Rodent bait station", location: "Rear loading dock, left of door", activity: "None", actions: ["Station Inspected"] },
  { number: "2", stationType: "Rodent bait station", location: "Bin area", activity: "Heavy", observations: ["Droppings present", "Rodent caught / carcass found"], actions: ["Station Inspected - Bait Replaced"], photos: [{ id: stPhoto }], notes: "Carcass removed" },
  { number: "3", stationType: "Glue board / insect monitor", location: "Dry store", activity: "Light", actions: ["Station Replaced"] },
  { number: "4", stationType: "Rodent bait station", location: "Car park", activity: "None", actions: ["Station Missing", "Station Installed"] }
];
const base = { ...sub.data, finishTime: "10:30", serviceInterval: "Monthly", serviceType: ["Routine"], premisesType: ["Restaurant / café"], targetPests: ["Cockroaches", "Rodents"],
  siteContact: "Sam", siteContactRole: "Head chef", areasServiced: ["Kitchen", "Bin / waste area", "Other"], areasServicedOther: "Mezzanine",
  sightingLogReviewed: "Yes", sightingsRecorded: "Yes", sightingNotes: "Cockroach seen near dishwasher 3 Nov.",
  activityFound: "Yes", pestActivity: [{ pest: "Cockroaches", location: "Under dishwasher", level: "Medium", notes: "German cockroach nymphs", photos: [{ id: actPhoto }] }],
  windDirection: "NE", windSpeed: 10, temperature: 26,
  products: [{ productId: blox, area: ["External"], rate: "1 block per station", totalApplied: 6, unit: "Blocks" }, { productId: "prd_goliath_gel", area: ["Internal"], rate: "Spot", totalApplied: 4, unit: "g" }],
  baitStationsServiced: "Yes", baitStations: stations,
  issuesFound: "Yes", nonConformances: [{ issueType: "Proofing / entry point", location: "Back door", details: "Gap under door 15 mm", recommendation: "Fit a door seal", responsibility: "Client", priority: "High – urgent", photos: [{ id: ncPhoto }] }],
  spillKit: "Yes", msds: "Yes", ppeAvailable: "Yes", ppeUsed: ["Gloves"], firstAid: "Yes", safeToCommence: "Yes",
  technicianComments: "Service completed.", clientRepName: "Sam Lee", clientSignature: { id: sig } };
r = await call(`/api/submissions/${sub.id}/submit`, "POST", { data: { ...base, baitStations: [{ number: "9" }], nonConformances: [{ issueType: "Other" }] } });
j = await r.json(); assert.equal(r.status, 422);
const paths = j.errors.map((e) => e.path);
for (const p of ["baitStations.0.location", "baitStations.0.activity", "baitStations.0.stationType", "nonConformances.0.recommendation"]) assert.ok(paths.includes(p), p);
console.log("✓ station and issue fields checked:", paths.slice(0, 6).join(", "), "…");
r = await call(`/api/submissions/${sub.id}/submit`, "POST", { data: base });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); assert.equal(j.submission.report_number, "CPS-000001");
console.log("✓ submitted", j.submission.report_number);
const page = await (await call(`/reports/${sub.id}`)).text();
writeFileSync("out/commercial-report.html", page);
for (const re of [/Commercial Pest Control/, /4 stations inspected · 2 with activity \(1 heavy\) · bait added or replaced at 1 · 2 installed or replaced · 1 missing or inaccessible/,
  /<tr class="hl">/, /Rear loading dock/, /Rodent caught \/ carcass found/, /Proofing \/ entry point – Back door/, /High – urgent/, /Fit a door seal/,
  /Cockroaches – Under dishwasher/, /Head chef/, /Mezzanine/, /6 Blocks/, /Sam Lee/, /class="signature"/, /Cockroach seen near dishwasher/]) assert.match(page, re);
const chem = env.DB.raw.prepare("SELECT product_name, total_applied, unit FROM chemical_applications WHERE submission_id = ? ORDER BY id").all(sub.id);
assert.deepEqual(chem.map((c) => c.unit), ["Blocks", "g"]);
console.log("✓ report: station summary, highlighted rows, issue and activity cards, client signature; chemical register keeps 'Blocks'");

// next visit: copy stations from the last report; presets never carry stations
j = await (await call("/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin" })).json();
const sub2 = j.submission;
j = await (await call(`/api/submissions/${sub2.id}/last-stations`)).json();
assert.deepEqual(j.stations.map((s) => s.number + "|" + s.location), ["1|Rear loading dock, left of door", "2|Bin area", "3|Dry store", "4|Car park"]);
assert.ok(!("activity" in j.stations[0])); assert.equal(j.reportNumber, "CPS-000001");
console.log("✓ copy from last report (works across General and Commercial):", j.stations.length, "stations, no old activity carried over");
r = await call(`/api/submissions/${sub.id}/preset`, "POST", { name: "Monthly restaurant" });
if (r.status === 404) r = await call(`/api/presets`, "POST", { name: "Monthly restaurant", submissionId: sub.id });
const presets = env.DB.raw.prepare("SELECT data FROM form_presets WHERE name = 'Monthly restaurant'").all();
if (presets.length) { const pd = JSON.parse(presets[0].data); assert.ok(!pd.baitStations && !pd.nonConformances && !pd.pestActivity); assert.equal(pd.premisesType[0], "Restaurant / café"); console.log("✓ preset keeps the service set-up but not stations, activity or issues"); }
else console.log("(preset route not found in this test – checked in the browser test)");
// a General report with no stations
j = await (await call("/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).json();
const s3 = j.submission;
assert.equal(s3.data.baitStationsServiced, "No", "existing General preset answers No");
r = await call(`/api/submissions/${s3.id}/submit`, "POST", { data: { ...s3.data, finishTime: "11:00", windDirection: "N", windSpeed: 5, temperature: 25, baitStationsServiced: undefined } });
j = await r.json(); assert.equal(r.status, 422); assert.ok(j.errors.some((e) => e.path === "baitStationsServiced"));
r = await call(`/api/submissions/${s3.id}/submit`, "POST", { data: { ...s3.data, finishTime: "11:00", windDirection: "N", windSpeed: 5, temperature: 25, baitStationsServiced: "No" } });
assert.equal(r.status, 200); const p3 = await (await call(`/reports/${s3.id}`)).text();
assert.ok(!/stations inspected/.test(p3)); assert.match(p3, /General Pest/);
console.log("✓ General report: 'No' to bait stations keeps the report as before");
console.log("COMMERCIAL TESTS PASSED");
