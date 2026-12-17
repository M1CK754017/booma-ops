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
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,phone,licence_numbers,password_hash) VALUES ('u','a@b.com','Michael Johnson','admin','0485 014 017','PMT14286925, QBCC15557599',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const cookie = (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "a@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (path, method = "GET", body, raw) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw || {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);

let j = await (await call("/api/forms/templates")).json();
console.log("templates:", j.templates.map((t) => t.shortTitle).join(", "));
j = await (await call("/api/forms/templates/termite-inspection-report")).json();
const areaField = j.template.sections.find((s) => s.id === "areas").fields[0];
const areaOpts = areaField.fields.find((f) => f.key === "area");
assert.ok(areaOpts.options.length > 50 && areaOpts.optionGroups[0].group); console.log("✓ lists resolved:", areaOpts.options.length, "areas,", areaField.fields.find((f) => f.key === "conditions").options.length, "conditions");

j = await (await call("/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin", presetId: "pre_termite_standard" })).json();
const sub = j.submission; const d = sub.data;
assert.equal(d.areas.length, 19); assert.equal(d.clientName, "Jasmin Spletter"); assert.ok(d.tools.length >= 8);
console.log("✓ preset: 19 areas pre-added, equipment, property details");

const img = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 150, g: 120, b: 90 } } }).jpeg().toBuffer();
let r = await call(`/api/submissions/${sub.id}/attachments?field=areas.photos`, "POST", img, { "Content-Type": "image/jpeg" });
const a1 = (await r.json()).attachment.id; assert.equal(r.status, 201);
r = await call(`/api/submissions/${sub.id}/attachments?field=reportPhoto`, "POST", img, { "Content-Type": "image/jpeg" });
const cover = (await r.json()).attachment.id;
console.log("✓ photo uploaded inside an area (areas.photos)");

const areas = d.areas.map((a) => ({ ...a }));
areas[0] = { ...areas[0], photos: [{ id: a1 }], conditions: ["Garden beds against the building", "Weep holes covered or obstructed"], concern: "Monitor", observations: "Garden bed built up against the front wall." };
areas[6] = { ...areas[6], findings: ["Termite mud leads / workings", "Termite damage"], species: "Coptotermes", affectedElements: "Skirting behind fridge", extent: "Minor / localised", damagePotential: "Moderate to extensive damage", conditions: ["High moisture reading"], moisture: 28, concern: "Action required", photos: [{ id: a1 }] };
areas[14] = { ...areas[14], access: "Restricted (permanent / locked)", accessReasons: ["Insulation in roof void"] };
areas.push({ area: "Granny flat (custom)", access: "Accessible", findings: ["No visible evidence of termites"], concern: "None" });
const full = { ...d, reportPhoto: [{ id: cover }], facadeFaces: "East", topography: "Falls to the west", areas,
  slabEdge: "Partly concealed", treatmentRecommended: "Yes", treatmentOptions: ["Termite baiting and monitoring system"],
  agreementSigned: "No", otherConditions: "Bird nest in gutter", susceptibility: "High", riskFactors: ["Concrete slab construction (concealed entry possible)", "Termite activity found on the property"],
  recommendations: "Treatment recommended. We will provide a termite management plan and proposal." };
r = await call(`/api/submissions/${sub.id}/submit`, "POST", { data: { ...full, recommendations: "" } });
j = await r.json(); assert.equal(r.status, 422); console.log("✓ validation:", j.errors.map((e) => e.path).join(", "));
r = await call(`/api/submissions/${sub.id}/submit`, "POST", { data: full });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
assert.equal(j.submission.report_number, "TIR-000001");
console.log("✓ submitted", j.submission.report_number);

const page = await (await call(`/reports/${sub.id}`)).text();
writeFileSync("out/termite-report.html", page);
for (const re of [/Were live termites found\?<\/div><div class="value"><span class="badge green"><svg[^>]*>.*?<\/svg>No/, /workings or damage found\?<\/div><div class="value"><span class="badge red"><svg[^>]*>.*?<\/svg>Yes<\/span> Kitchen/,
  /Restricted \(permanent \/ locked\)/, /Slab edge concealed/, /Garden beds against the building/, /Pull garden beds and mulch back/, /Moisture readings:<\/span> Kitchen: 28%/,
  /Granny flat \(custom\)/, /Coptotermes/, /Inspector's phone/, /0485 014 017/, /Third Party Providers means/, /<svg[^>]*>.*?<\/svg>High<\/span>/]) assert.match(page, re);
assert.ok(!/Formitize/i.test(page), "no Formitize");
for (const re of [/5\.4 Unexpected and unforeseen limitations/, /Other conducive conditions/, /Bird nest in gutter/, /Tramex Encounter/, /Moderate to extensive damage/, /industry Code of Practice/, /Has an inspection agreement been completed/]) assert.match(page, re);
{ const t = (await (await call("/api/forms/templates/termite-inspection-report")).json()).template;
  const all = JSON.stringify(t); for (const v of ["Hardiplank", "Infill concrete slab", "Skillion roof design (no void)", "Porotermes", "Reticulation system", "Prolonged wet period"]) assert.ok(all.includes(v), v);
  console.log("✓ Formitize options present; full T&Cs, agreement, damage potential, moisture meter, other conditions on report"); }
console.log("✓ report: summary, access limits, conditions with recommendations, areas, inspector, T&Cs (no Formitize)");

// save as preset strips photos
r = await call("/api/presets", "POST", { name: "Test termite", submissionId: sub.id, data: full });
const saved = JSON.parse(env.DB.raw.prepare("SELECT data FROM form_presets WHERE name='Test termite'").get().data);
assert.ok(saved.areas.every((a) => !a.photos)); console.log("✓ preset from inspection keeps areas, drops photos");

// lists settings
j = await (await call("/api/settings/lists")).json(); console.log("✓ settings lists:", j.lists.length);
r = await call("/api/settings/lists/termite_areas", "POST", { value: "Granny flat", group_name: "Grounds" }); assert.equal(r.status, 201);
j = await (await call("/api/settings/lists/termite_conditions")).json();
const item = j.items.find((i) => i.value === "Garden beds against the building");
r = await call(`/api/settings/lists/item/${item.id}`, "PUT", { ...item, detail: "NEW RECOMMENDATION TEXT" }); assert.equal(r.status, 200);
j = await (await call("/api/forms/templates/termite-inspection-report")).json();
assert.ok(j.template.sections.find((s) => s.id === "areas").fields[0].fields[0].options.includes("Granny flat"));
const page2 = await (await call(`/reports/${sub.id}`)).text();
assert.ok(!/NEW RECOMMENDATION TEXT/.test(page2), "submitted report keeps the recommendation it was issued with");
console.log("✓ lists editable; submitted report unchanged by later list edits");
console.log("\nTERMITE API TESTS PASSED");
