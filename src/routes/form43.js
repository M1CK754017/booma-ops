/*
 * Form 43 – Aspect certificate (QBCC licensee) (update 58) and subcontractors.
 * Booma fills the official Queensland form (public/forms/form43-template.pdf, Building Regulation 2021, Form 43
 * Version 1 September 2021) from a New Construction certificate, adds the licensee's signature and flattens it.
 * Needs the pdf-lib package (npm install pdf-lib).
 */
import { reportFileName, contentDisposition } from "../lib/filenames.js";
import { currentBrand } from "../lib/brand.js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { SHORT_CODE, resolveShort, tooManyMisses } from "../lib/links.js";

const t = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATES = ["QLD", "NSW", "VIC", "TAS", "SA", "WA", "NT", "ACT"];

// Starting wording for Settings › Form 43 – for Michael to check against his licence class.
export const FORM43_DEFAULTS = {
  nameInFull: "", company: "Booma Pest Control", contact: "", phone: "1300 004 017", mobile: "", email: "admin@boomapests.com.au",
  postal1: "", postal2: "", state: "QLD", postcode: "", licenceClass: "", licenceNumber: "",
  scope: "Termite management: installing termite management systems (chemical and/or physical) to protect building work from subterranean termites, under the licensee's QBCC termite management licence class.",
  basis: "The termite management system was installed by or under the supervision of the licensee in accordance with AS 3660.1-2014 Termite management – Part 1: New building work, the National Construction Code (including the Queensland requirements), the building development approval, and the manufacturers' installation instructions and product labels. The installation was visually checked at each stage on completion."
};

export async function form43Settings(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'form43'").first().catch(() => null);
  let saved = {}; try { saved = row ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  // Update 65: until saved, the company and contacts come from Settings › Business & branding.
  const b = currentBrand();
  return { ...FORM43_DEFAULTS, company: b.name, phone: b.phone, email: b.email, ...saved };
}

function cleanSettings(b) {
  const out = {};
  for (const k of Object.keys(FORM43_DEFAULTS)) out[k] = t(b[k], ["scope", "basis"].includes(k) ? 2000 : 200);
  if (out.email && !EMAIL.test(out.email)) throw new HttpError(400, "The email doesn't look right.");
  if (out.state && !STATES.includes(out.state)) throw new HttpError(400, "Choose a state.");
  if (out.postcode && !/^\d{4}$/.test(out.postcode)) throw new HttpError(400, "The postcode should be 4 digits.");
  return out;
}

// ----- subcontractors -----
const SUB_KEYS = { name: 120, abn: 30, contact_name: 120, phone: 40, mobile: 40, email: 200, postal_address: 200, postal_suburb: 120, postal_state: 10, postal_postcode: 10,
  pest_licence: 120, qbcc_class: 120, qbcc_number: 60, installers: 300 };
function cleanSub(b) {
  const out = {};
  for (const [k, max] of Object.entries(SUB_KEYS)) out[k] = t(b[k], max) || null;
  if (!out.name) throw new HttpError(400, "Give the subcontractor's company name.");
  if (out.email && !EMAIL.test(out.email)) throw new HttpError(400, "Their email doesn't look right.");
  if (out.postal_state && !STATES.includes(out.postal_state)) throw new HttpError(400, "Choose a state.");
  out.active = b.active === false || b.active === 0 ? 0 : 1;
  return out;
}
export async function listSubcontractors(env, all = false) {
  const { results } = await env.DB.prepare(`SELECT * FROM subcontractors ${all ? "" : "WHERE active = 1"} ORDER BY active DESC, name`).all().catch(() => ({ results: [] }));
  return results;
}

// ----- filling the form -----
const fmtDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : "");
const list = (v) => (Array.isArray(v) ? v.filter(Boolean).join(", ") : v || "");

/** "12 Board Street, Deagon QLD 4017" → { line1, line2, state, postcode } */
export function splitAddress(addr) {
  let s = String(addr || "").trim(), state = "QLD", postcode = "";
  const pc = s.match(/\b(\d{4})\s*$/); if (pc) { postcode = pc[1]; s = s.slice(0, pc.index).trim(); }
  const st = s.match(/\b(QLD|NSW|VIC|TAS|SA|WA|NT|ACT)\s*$/i); if (st) { state = st[1].toUpperCase(); s = s.slice(0, st.index).trim(); }
  s = s.replace(/,\s*$/, "");
  const comma = s.lastIndexOf(",");
  return comma > 0 ? { line1: s.slice(0, comma).trim(), line2: s.slice(comma + 1).trim(), state, postcode } : { line1: s, line2: "", state, postcode };
}

/** The aspect certified, written from the certificate's systems when the technician leaves it blank. */
export function aspectFromCertificate(d) {
  const bits = [];
  const types = d.systemTypes || [];
  if (types.some((x) => /chemical/i.test(x) && !/reticulation/i.test(x)) && (d.chemProduct || []).length)
    bits.push(`chemical soil treatment (${list(d.chemProduct)})` + (d.chemLocations?.length ? ` to ${list(d.chemLocations).toLowerCase()}` : "") + (d.chemLinealMetres ? `, ${d.chemLinealMetres} lineal m` : "") + (d.chemSquareMetres ? `, ${d.chemSquareMetres} m²` : ""));
  if (types.some((x) => /reticulation/i.test(x)) && d.reticSystem) bits.push(`${d.reticSystem} reticulation system` + (d.reticLocations?.length ? ` to ${list(d.reticLocations).toLowerCase()}` : "") + ((d.fillPoints || []).length ? ` (${d.fillPoints.length} fill point${d.fillPoints.length === 1 ? "" : "s"})` : ""));
  if (types.some((x) => /physical/i.test(x)) && (d.physSystem || []).length) bits.push(`physical barrier (${list(d.physSystem)})` + (d.physMethods?.length ? `: ${list(d.physMethods).toLowerCase()}` : "") + (d.physLocations?.length ? ` – ${list(d.physLocations).toLowerCase()}` : ""));
  if (types.some((x) => /bait/i.test(x)) && d.baitSystem) bits.push(`${d.baitSystem} baiting and monitoring system` + (d.stationsTotal ? ` (${d.stationsTotal} stations)` : ""));
  if (d.slabIntegrated === "Yes" && d.slabPenetrations) bits.push(`${d.slabPenetrations} slab penetration${Number(d.slabPenetrations) === 1 ? "" : "s"} treated`);
  let s = "Installation of the termite management system" + (types.length > 1 ? "s" : "") + " to the building work" + (bits.length ? ": " + bits.join("; ") : "") + ", in accordance with AS 3660.1-2014.";
  if (d.installMode === "Staged" && (d.stages || []).length) s += " Installed in stages: " + d.stages.map((x) => `${x.stage} (${fmtDate(x.date)})`).join("; ") + ".";
  return s;
}

/** Everything that goes into the Form 43's fields, from the certificate + settings (+ the subcontractor). */
export async function form43Values(env, sub) {
  const d = sub.data || {}, cfg = await form43Settings(env);
  let lic;
  if (d.f43Licensee === "The subcontractor") {
    const row = d.subName ? await env.DB.prepare("SELECT * FROM subcontractors WHERE name = ? COLLATE NOCASE ORDER BY active DESC LIMIT 1").bind(d.subName).first().catch(() => null) : null;
    lic = { nameInFull: d.subContact || row?.contact_name || "", company: d.subName || "", contact: d.subContact || row?.contact_name || "", phone: d.subPhone || row?.phone || "", mobile: row?.mobile || "",
      email: d.subEmail || row?.email || "", postal1: row?.postal_address || "", postal2: row?.postal_suburb || "", state: row?.postal_state || "QLD", postcode: row?.postal_postcode || "",
      licenceClass: d.subQbccClass || row?.qbcc_class || "", licenceNumber: d.subQbccNumber || row?.qbcc_number || "" };
  } else lic = cfg;
  const a = splitAddress(d.siteAddress);
  const refs = d.f43References || ["Certificate of Installation " + (sub.report_number || "(draft)"), d.planNumber ? "Termite Management Plan " + d.planNumber : "", "Manufacturers' installation instructions and product labels"].filter(Boolean).join("; ");
  return {
    "Scope of the aspect work": d.f43Scope || cfg.scope,
    "Street address 1": a.line1, "Street address 2": a.line2, "State 1": a.state, "Postcode 1": a.postcode,
    "Lot and plan details 1": d.lotPlan || "", "Local government area 1": d.lga || "",
    "Building/structure description": d.buildingDescription || (d.jobNature === "Renovation / extension" ? "Renovation / extension" : "New building"),
    "Class of building/structure 1": (d.buildingClass || "").replace(/^Class /, ""),
    "Description of aspect/s certified": d.f43Aspect || aspectFromCertificate(d),
    "Basis of certification": d.f43Basis || cfg.basis,
    "Reference documentation": refs,
    "Building certifier reference number": d.certifierRef || "", "Development approval number": d.approvalNumber || "",
    "Name 1": lic.nameInFull, "Company name 1": lic.company, "Contact person 1": lic.contact, "Business phone number 1": lic.phone, "Mobile number 1": lic.mobile,
    "Email address 1": lic.email, "Postal address 1": lic.postal1, "Postal address 2": lic.postal2, "State 2": STATES.includes(lic.state) ? lic.state : "QLD", "Postcode 2": lic.postcode,
    "Licence class": lic.licenceClass, "Licence number": lic.licenceNumber,
    "Date approval to inspect received from building certifier": fmtDate(d.f43ApprovalToInspect),
    "Date 9": fmtDate(d.f43Date)
  };
}

async function templateBytes(env, origin) {
  if (env.FORM43_TEMPLATE) return env.FORM43_TEMPLATE; // tests
  const res = env.ASSETS ? await env.ASSETS.fetch(new Request(origin + "/forms/form43-template.pdf")) : null;
  if (!res || !res.ok) throw new HttpError(500, "The blank Form 43 (public/forms/form43-template.pdf) is missing. Copy it from the update zip and deploy again.");
  return new Uint8Array(await res.arrayBuffer());
}

/** The filled, signed and flattened Form 43 for a New Construction certificate. */
export async function buildForm43(env, sub, origin) {
  if (!sub.data || sub.data.form43 !== "Yes") throw new HttpError(404, "This certificate doesn't have a Form 43. Answer “Issue a Form 43” with Yes.");
  const values = await form43Values(env, sub);
  const doc = await PDFDocument.load(await templateBytes(env, origin));
  const form = doc.getForm(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [name, value] of Object.entries(values)) {
    let field; try { field = form.getField(name); } catch { continue; }
    if (field.constructor.name === "PDFDropdown") { try { field.select(String(value)); } catch { /* not an option */ } continue; }
    const big = ["Scope of the aspect work", "Description of aspect/s certified", "Basis of certification", "Reference documentation", "Building/structure description", "Class of building/structure 1"].includes(name);
    if (big) { field.enableMultiline(); field.setFontSize(String(value).length > 600 ? 7 : 8.5); } else field.setFontSize(9);
    field.setText(String(value || ""));
  }
  form.updateFieldAppearances(font);
  // Signature on page 3 (the form has no signature field: it's a dotted line at the top of the page).
  const sigId = Array.isArray(sub.data.f43Signature) ? sub.data.f43Signature[0]?.id : sub.data.f43Signature?.id || sub.data.f43Signature;
  if (sigId) {
    const att = await env.DB.prepare("SELECT * FROM attachments WHERE id = ? AND submission_id = ?").bind(String(sigId), sub.id).first();
    const obj = att ? await env.FILES.get(att.r2_key) : null;
    if (obj) {
      const bytes = new Uint8Array(await obj.arrayBuffer());
      const img = att.content_type === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const page = doc.getPage(2), box = { x: 214, y: 755, w: 220, h: 32 };
      const scale = Math.min(box.w / img.width, box.h / img.height);
      page.drawImage(img, { x: box.x, y: box.y, width: img.width * scale, height: img.height * scale });
    }
  }
  form.flatten();
  doc.setTitle("Form 43 Aspect certificate (QBCC licensee) – " + (sub.report_number || "draft"));
  return doc.save();
}

// Update 95: "{Customer} - {Address} - Form 43 {Report number}.pdf"
export const form43FileName = (sub) => reportFileName(sub, "Form 43");
const pdfResponse = (bytes, name, download) => new Response(bytes, { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition(name, download), "Cache-Control": "private, no-store" } });

async function loadSub(env, id) {
  const row = await env.DB.prepare("SELECT * FROM form_submissions WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "Certificate not found.");
  row.data = JSON.parse(row.data || "{}");
  return row;
}

/** Public copy for emails (HighLevel fetches attachments by link): /r/<short report code>/form43/<name>.pdf */
export function registerPublicForm43Routes(router) {
  router.get("/r/:token/form43/:name", async ({ env, params, request, url }) => {
    if (await tooManyMisses(env, request)) return new Response("Too many attempts", { status: 429 });
    const id = SHORT_CODE.test(String(params.token)) ? await resolveShort(env, "report", params.token, request, { count: false }) : null;
    if (!id) return new Response("This link has expired or been turned off.", { status: 404 });
    const sub = await loadSub(env, id);
    if (sub.status !== "submitted") return new Response("Not available.", { status: 404 });
    return pdfResponse(await buildForm43(env, sub, url.origin), form43FileName(sub));
  });
}

export function registerForm43Routes(router) {
  router.get("/api/submissions/:id/form43", async ({ env, params, url }) => {
    const sub = await loadSub(env, params.id);
    return pdfResponse(await buildForm43(env, sub, url.origin), form43FileName(sub), url.searchParams.get("download") === "1");
  });

  router.get("/api/settings/form43", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, settings: await form43Settings(env), defaults: FORM43_DEFAULTS });
  });
  router.put("/api/settings/form43", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const s = cleanSettings(await readJson(request));
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('form43', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(s)).run();
    return json({ success: true, settings: await form43Settings(env) });
  });

  router.get("/api/subcontractors", async ({ env, url }) => json({ success: true, subcontractors: await listSubcontractors(env, url.searchParams.get("all") === "1") }));
  router.post("/api/subcontractors", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const s = cleanSub(await readJson(request)), id = newId("scn");
    await env.DB.prepare(`INSERT INTO subcontractors (id, ${Object.keys(s).join(", ")}) VALUES (?, ${Object.keys(s).map(() => "?").join(", ")})`).bind(id, ...Object.values(s)).run();
    return json({ success: true, id }, 201);
  });
  router.put("/api/subcontractors/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const s = cleanSub(await readJson(request));
    const r = await env.DB.prepare(`UPDATE subcontractors SET ${Object.keys(s).map((k) => k + " = ?").join(", ")}, updated_at = ? WHERE id = ?`).bind(...Object.values(s), nowIso(), params.id).run();
    if (!r.meta || !r.meta.changes) throw new HttpError(404, "Subcontractor not found.");
    return json({ success: true });
  });
}
