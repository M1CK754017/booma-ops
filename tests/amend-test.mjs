import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t" };
const pw = await hashPassword("password-123");
for (const [id, email, role] of [["u_tech", "tech@b.com", "technician"], ["u_tech2", "tech2@b.com", "technician"], ["u_office", "office@b.com", "office"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,licence_numbers,password_hash) VALUES (?,?,?,?,?,?)").run(id, email, email.split("@")[0], role, "PMT14286925", pw);
const pending = []; const ctx = { waitUntil: (p) => pending.push(p) };
async function login(email) {
  const r = await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx);
  return r.headers.get("Set-Cookie").split(";")[0];
}
async function call(cookie, path, method = "GET", body) {
  const h = cookie ? { Cookie: cookie } : {};
  if (body) h["Content-Type"] = "application/json";
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  await Promise.all(pending.splice(0));
  return r;
}
const tech = await login("tech@b.com"), tech2 = await login("tech2@b.com"), office = await login("office@b.com");

let j = await (await call(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin" })).json();
const id = j.submission.id;
const base = { ...j.submission.data, serviceDate: "2026-11-11", startTime: "09:00", finishTime: "09:30", serviceInterval: "12 Monthly", serviceType: "Routine",
  propertyType: "Domestic", buildingType: "Lowset", targetPests: ["Ants"], windDirection: "NE", windSpeed: 10, temperature: 25,
  products: [{ productId: "prd_temprid_75", area: "Internal", rate: "10 mL/L", totalApplied: 1.5, unit: "L" }],
  spillKit: "Yes", msds: "Yes", ppeAvailable: "Yes", ppeUsed: ["Gloves"], firstAid: "Yes", safeToCommence: "Yes",
  baitStationsServiced: "No", technicianComments: "ORIGINAL COMMENT" };
j = await (await call(tech, `/api/submissions/${id}/submit`, "POST", { data: base })).json();
assert.equal(j.submission.report_number, "PSR-000001"); assert.equal(j.submission.revision, 0);
const token = j.publicUrl.split("/r/")[1];
console.log("✓ submitted", j.submission.report_number);

// another technician can't amend; can't delete numbered report
let r = await call(tech2, `/api/submissions/${id}/amend`, "POST"); assert.equal(r.status, 403);
console.log("✓ other technician blocked:", (await r.json()).error);

r = await call(tech, `/api/submissions/${id}/amend`, "POST"); assert.equal(r.status, 200);
j = await r.json(); assert.equal(j.submission.status, "draft"); assert.equal(j.submission.report_number, "PSR-000001");
console.log("✓ own technician reopened it");
r = await call(tech, `/api/submissions/${id}`, "DELETE"); assert.equal(r.status, 409);
console.log("✓ numbered report can't be deleted");

// customer link still shows original while amending
let page = await (await call(null, `/r/${token}`)).text();
assert.match(page, /ORIGINAL COMMENT/); assert.ok(!/AMENDING/.test(page));
console.log("✓ customer link shows previous version during amendment");
page = await (await call(tech, `/reports/${id}`)).text(); assert.match(page, /AMENDING/);

// resubmit with changes
const changed = { ...base, technicianComments: "CORRECTED COMMENT", products: [{ productId: "prd_biflex_aqua_max", area: "External", rate: "75 mL/10 L", totalApplied: 10, unit: "L" }] };
j = await (await call(tech, `/api/submissions/${id}/submit`, "POST", { data: changed })).json();
assert.equal(j.submission.report_number, "PSR-000001"); assert.equal(j.submission.revision, 1); assert.ok(j.submission.amended_at);
const chem = env.DB.raw.prepare("SELECT product_name FROM chemical_applications WHERE submission_id = ?").all(id);
assert.deepEqual(chem.map((c) => c.product_name), ["Biflex Aqua Max"]);
page = await (await call(null, `/r/${token}`)).text();
assert.match(page, /CORRECTED COMMENT/); assert.match(page, /Amended<\/strong>/); assert.match(page, /revision 1/);
const note = outbound.filter((o) => o.url.endsWith("/notes")).pop().body.body;
console.log("✓ amended: same number, revision 1, chemical records corrected, link updated");
console.log("  HighLevel note:", note.split("\n")[0]);
const revs = env.DB.raw.prepare("SELECT revision, json_extract(data,'$.technicianComments') c FROM form_revisions WHERE submission_id = ?").all(id);
assert.equal(revs.length, 1); assert.equal(revs[0].c, "ORIGINAL COMMENT"); console.log("✓ original version kept on record");

// office amends then cancels -> restored
r = await call(office, `/api/submissions/${id}/amend`, "POST"); assert.equal(r.status, 200);
await call(office, `/api/submissions/${id}`, "PUT", { data: { ...changed, technicianComments: "SHOULD BE DISCARDED" } });
r = await call(office, `/api/submissions/${id}/cancel-amend`, "POST"); assert.equal(r.status, 200);
j = await (await call(office, `/api/submissions/${id}`)).json();
assert.equal(j.submission.status, "submitted"); assert.equal(j.submission.revision, 1); assert.equal(j.submission.data.technicianComments, "CORRECTED COMMENT");
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM form_revisions").get().n, 1);
console.log("✓ office can amend; cancel restores the last submitted version");

// numbering continues for new reports
j = await (await call(tech2, "/api/submissions", "POST", { templateKey: "pest-service-report" })).json();
j = await (await call(tech2, `/api/submissions/${j.submission.id}/submit`, "POST", { data: { ...base, clientName: "Other", siteAddress: "1 St" } })).json();
assert.equal(j.submission.report_number, "PSR-000002"); console.log("✓ next new report is", j.submission.report_number);
const ev = env.DB.raw.prepare("SELECT type FROM job_events WHERE submission_id = ? ORDER BY id").all(id).map((e) => e.type);
console.log("✓ history:", ev.join(" → "));
console.log("\nAMEND TESTS PASSED");
