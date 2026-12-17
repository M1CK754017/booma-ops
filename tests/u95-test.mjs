import { need as __need } from "./need.mjs";
// Update 95: smaller report PDFs (photos redrawn at printed size) + automatic file names.
// ROOT=/home/claude/after94 node u95-test.mjs  -> measures the old PDF size only (baseline).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import http from "node:http";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
const sharp = __need("sharp");
stubFetch();
const ROOT = process.env.ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const BASELINE = ROOT !== new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_ADDRESS: "75 Finnie Rd, Deagon, Qld, 4017", BUSINESS_PHONE: "1300 004 017" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,phone,licence_numbers,password_hash) VALUES ('u','a@b.com','Michael Johnson','admin','0485 014 017','PMT14286925',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
// A real local server, so the PDF browser can fetch the big report's photos by link (as Cloudflare's does).
const PORT = 8795, O = "http://127.0.0.1:" + PORT;
const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await worker.fetch(new Request(O + req.url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env, ctx);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT);
const cookie = (await worker.fetch(new Request(O + "/login", { method: "POST", body: new URLSearchParams({ email: "a@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (path, method = "GET", body, raw) => worker.fetch(new Request(O + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw || {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);

// Photo-like pictures: 1600x1200 JPEG at 80% (what the app uploads), with fine detail so they don't compress to nothing.
async function photo(seed) { // about 420 KB each, like a phone photo after the app's own compression
  const base = await sharp({ create: { width: 200, height: 150, channels: 3, noise: { type: "gaussian", mean: 110 + (seed % 5) * 12, sigma: 70 } } }).png().toBuffer();
  const grain = await sharp({ create: { width: 1600, height: 1200, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 10 } } }).png().toBuffer();
  return sharp(base).resize(1600, 1200, { kernel: "cubic" }).modulate({ hue: seed * 23 }).composite([{ input: grain, blend: "soft-light" }]).jpeg({ quality: 80 }).toBuffer();
}
async function markup(seed) { return sharp(await photo(seed)).png().toBuffer(); } // marked-up photos are saved as PNG

async function makeReport(nPhotos, nMarkups) {
  let j = await (await call("/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin", presetId: "pre_termite_standard" })).json();
  const sub = j.submission, d = sub.data;
  const up = async (buf, field, type) => (await (await call(`/api/submissions/${sub.id}/attachments?field=${field}`, "POST", buf, { "Content-Type": type })).json()).attachment.id;
  let bytes = 0;
  const cover = await up(await photo(99), "reportPhoto", "image/jpeg");
  const ids = [];
  for (let i = 0; i < nPhotos; i++) { const b = await photo(i); bytes += b.length; ids.push(await up(b, "areas.photos", "image/jpeg")); }
  for (let i = 0; i < nMarkups; i++) { const b = await markup(50 + i); bytes += b.length; ids.push(await up(b, "areas.photos", "image/png")); }
  const areas = d.areas.map((a) => ({ ...a }));
  ids.forEach((id, i) => { const a = areas[i % areas.length]; a.photos = [...(a.photos || []), { id }]; });
  areas[0] = { ...areas[0], conditions: ["Garden beds against the building"], concern: "Monitor", observations: "Garden bed built up against the front wall." };
  const full = { ...d, siteAddress: "259 Brighton Road, Sandgate QLD 4017", reportPhoto: [{ id: cover }], facadeFaces: "East", topography: "Falls to the west", areas,
    slabEdge: "Partly concealed", treatmentRecommended: "No", agreementSigned: "No", susceptibility: "High", riskFactors: ["Concrete slab construction (concealed entry possible)"], recommendations: "Annual inspection." };
  const r = await call(`/api/submissions/${sub.id}/submit`, "POST", { data: full });
  j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j).slice(0, 300));
  return { id: sub.id, number: j.submission.report_number, photoBytes: bytes };
}
const mb = (n) => (n / 1048576).toFixed(1) + " MB";

// ---- the big report (over the 6 MB embed limit: photos are fetched by link) ----
const big = await makeReport(26, 1);
console.log(`big report ${big.number}: 26 photos + 1 marked-up PNG + cover = ${mb(big.photoBytes)} of photos`);
let r = await call(`/api/submissions/${big.id}/pdf`);
assert.equal(r.status, 200);
const bigPdf = Buffer.from(await r.arrayBuffer());
console.log("PDF size:", mb(bigPdf.length), "| Content-Disposition:", r.headers.get("content-disposition"));
writeFileSync(`out/u95-${BASELINE ? "before" : "after"}.pdf`, bigPdf);
if (BASELINE) { server.close(); console.log("BASELINE DONE"); process.exit(0); }

assert.ok(bigPdf.length < 5 * 1048576, "big termite PDF under 5 MB, was " + mb(bigPdf.length));
assert.ok(bigPdf.length > 300 * 1024, "photos are still in it");
// every photo made it into the PDF (27 area photos + cover + thumbnails) – count JPEG images in the file
const jpegs = (bigPdf.toString("latin1").match(/\/Filter\s*\/DCTDecode/g) || []).length;
console.log("JPEG images in the PDF:", jpegs);
assert.ok(jpegs >= 28, "all photos present, got " + jpegs);
assert.match(r.headers.get("content-disposition"), /filename="Jasmin Spletter - 259 Brighton Road Sandgate - Termite Inspection TIR-000001\.pdf"/);
assert.match(r.headers.get("content-disposition"), /filename\*=UTF-8''Jasmin%20Spletter%20-%20259%20Brighton%20Road%20Sandgate%20-%20Termite%20Inspection%20TIR-000001\.pdf/);
console.log("✓ big termite report:", mb(big.photoBytes), "of photos ->", mb(bigPdf.length), "PDF, file named");

// served from storage the second time; key carries the quality tag
const row = env.DB.raw.prepare("SELECT pdf_key FROM form_submissions WHERE id = ?").get(big.id);
assert.match(row.pdf_key, /TIR-000001-ps\.pdf$/);
// the originals are untouched (full size on the customer link)
const att = env.DB.raw.prepare("SELECT id, size FROM attachments WHERE submission_id = ? ORDER BY size DESC LIMIT 1").get(big.id);
r = await call(`/api/attachments/${att.id}`); assert.equal((await r.arrayBuffer()).byteLength, att.size);
console.log("✓ cached as", row.pdf_key.split("/").pop(), "; original photos kept full size");

// ---- High quality: bigger, still smaller than before; old cached copy is made again once ----
r = await call("/api/settings/pdf"); assert.equal((await r.json()).photoQuality, "standard");
r = await call("/api/settings/pdf", "PUT", { photoQuality: "silly" }); assert.equal(r.status, 400);
r = await call("/api/settings/pdf", "PUT", { photoQuality: "high" }); assert.equal(r.status, 200);
r = await call(`/api/submissions/${big.id}/pdf`);
const highPdf = Buffer.from(await r.arrayBuffer());
console.log("High quality PDF:", mb(highPdf.length));
assert.ok(highPdf.length > bigPdf.length, "high is bigger than standard");
assert.match(env.DB.raw.prepare("SELECT pdf_key FROM form_submissions WHERE id = ?").get(big.id).pdf_key, /-ph\.pdf$/);
await call("/api/settings/pdf", "PUT", { photoQuality: "standard" });
console.log("✓ High setting:", mb(highPdf.length), "(rebuilt once, cached as -ph)");

// a PDF made before update 95 (no tag) is made again
env.DB.raw.prepare("UPDATE form_submissions SET pdf_key = ? WHERE id = ?").run(`reports/${big.id}/TIR-000001.pdf`, big.id);
await env.FILES.put(`reports/${big.id}/TIR-000001.pdf`, new Uint8Array(15 * 1048576));
r = await call(`/api/submissions/${big.id}/pdf`);
const again = await r.arrayBuffer();
assert.ok(again.byteLength < 5 * 1048576, "old 15 MB copy replaced");
console.log("✓ an old 15 MB copy is replaced by a small one the next time it's opened");

// ---- a small report (photos embedded) shrinks too ----
const small = await makeReport(4, 1);
r = await call(`/api/submissions/${small.id}/pdf`);
const smallPdf = Buffer.from(await r.arrayBuffer());
console.log(`small report: ${mb(small.photoBytes)} of photos -> ${mb(smallPdf.length)} PDF`);
assert.ok(smallPdf.length < small.photoBytes * 0.6);
console.log("✓ small report (embedded photos) shrinks too");

// ---- file names ----
const F = await import(ROOT + "/src/lib/filenames.js");
assert.equal(F.shortAddress("259 Brighton Road, Sandgate QLD 4017"), "259 Brighton Road Sandgate");
assert.equal(F.shortAddress("75 Finnie Rd, Deagon, Qld, 4017"), "75 Finnie Rd Deagon");
assert.equal(F.shortAddress("12 Smith St, Bracken Ridge Queensland 4017, Australia"), "12 Smith St Bracken Ridge");
assert.equal(F.shortAddress("Unit 3/14 Beach Rd, Redcliffe"), "Unit 3/14 Beach Rd Redcliffe");
const s = (data, extra) => ({ report_number: "PSR-000042", data, ...extra });
assert.equal(F.reportFileName(s({ clientName: "Jasmin Spletter", siteAddress: "259 Brighton Road, Sandgate QLD 4017" }), "Pest Service Report"),
  "Jasmin Spletter - 259 Brighton Road Sandgate - Pest Service Report PSR-000042.pdf");
assert.equal(F.reportFileName(s({ clientName: "Jasmin Spletter", siteAddress: "259 Brighton Road, Sandgate QLD 4017" }, { revision: 2 }), "Pest Service Report"),
  "Jasmin Spletter - 259 Brighton Road Sandgate - Pest Service Report PSR-000042 rev 2.pdf");
assert.equal(F.reportFileName(s({ clientName: "Sean O'Brien / \"Acme\": Pty*Ltd", siteAddress: "Unit 3/14 Beach Rd, Redcliffe" }), "Commercial Pest Service"),
  "Sean O'Brien Acme Pty Ltd - Unit 3 14 Beach Rd Redcliffe - Commercial Pest Service PSR-000042.pdf");
assert.equal(F.reportFileName(s({ builderName: "Metricon" }), "Form 43"), "Metricon - Form 43 PSR-000042.pdf");
assert.equal(F.reportFileName(s({}), "Pest Service Report"), "Customer - Pest Service Report PSR-000042.pdf");
assert.equal(F.reportFileSlug(s({ clientName: "Zoë O'Brien", siteAddress: "1 Main St, Sandgate QLD 4017" }), "Termite Inspection"),
  "Zoe-OBrien-1-Main-St-Sandgate-Termite-Inspection-PSR-000042.pdf");
assert.match(F.contentDisposition("Zoë O'Brien - x.pdf", true), /^attachment; filename="Zoe O'Brien - x\.pdf"; filename\*=UTF-8''Zo%C3%AB%20O%27Brien%20-%20x\.pdf$/);
console.log("✓ file names: address shortened, rev N, unsafe characters removed, dashed form for emails, accents kept for downloads");

// the app's Print / Save PDF button gets the full name
const page = await (await call(`/reports/${big.id}?app=1`)).text();
assert.match(page, /data-name="Jasmin Spletter - 259 Brighton Road Sandgate - Termite Inspection TIR-000001\.pdf"/);
console.log("✓ Print / Save PDF in the app uses the new name");

server.close();
console.log("U95 TEST PASSED");
