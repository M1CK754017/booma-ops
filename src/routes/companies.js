/*
 * Companies (update 37): businesses Michael subcontracts for. A report can be issued under one of them
 * instead of Booma: their name, logo, colours and contact details replace Booma's on the report, and
 * sending emails the PDF to the company's nominated address. Booma's own details stay the default.
 */
import { currentBrand } from "../lib/brand.js";
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch } from "../lib/ghl.js";

export const BOOMA_BRAND = "#159447", BOOMA_ACCENT = "#f2b300";
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_LOGO = 2 * 1024 * 1024;
const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** Report-ready business details for a company (the same shape as Booma's from the environment). */
export function companyBusiness(c) {
  return {
    companyId: c.id, name: c.name, abn: c.abn || "", address: c.address || "", phone: c.phone || "", email: c.email || "",
    website: c.website || "", brand: HEX.test(c.brand_colour || "") ? c.brand_colour : currentBrand().colour,
    accent: HEX.test(c.accent_colour || "") ? c.accent_colour : currentBrand().accent, logoKey: c.logo_key || null, logoType: c.logo_type || null
  };
}

export async function loadCompany(env, id) {
  return id ? env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id).first() : null;
}

/** The HighLevel contact used to email a company its reports (made on first send, tagged booma-partner). */
export async function companyContact(env, c) {
  if (c.ghl_contact_id) return c.ghl_contact_id;
  const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: {
    locationId: env.GHL_LOCATION_ID, email: c.report_email, companyName: c.name, firstName: c.name, phone: undefined,
    tags: ["booma-partner"], source: "Booma Operations (subcontract company)" } });
  const id = r.contact?.id || r.id;
  if (!id) throw new HttpError(502, `HighLevel didn't return a contact for ${c.name}.`);
  await env.DB.prepare("UPDATE companies SET ghl_contact_id = ? WHERE id = ?").bind(id, c.id).run();
  return id;
}

function fields(b) {
  const f = {
    name: clip(b.name, 120), abn: clip(b.abn, 20), address: clip(b.address, 200), phone: clip(b.phone, 40), email: clip(b.email, 160),
    website: clip(b.website, 160), report_email: clip(b.reportEmail, 160).toLowerCase(),
    brand_colour: clip(b.brandColour, 7) || BOOMA_BRAND, accent_colour: clip(b.accentColour, 7) || BOOMA_ACCENT,
    active: b.active === false || b.active === 0 ? 0 : 1
  };
  if (!f.name) throw new HttpError(400, "Enter the company's name.");
  if (!EMAIL.test(f.report_email)) throw new HttpError(400, "Enter the email address reports should be sent to.");
  if (f.email && !EMAIL.test(f.email)) throw new HttpError(400, "The company email doesn't look right.");
  if (!HEX.test(f.brand_colour) || !HEX.test(f.accent_colour)) throw new HttpError(400, "Colours must be like #159447.");
  return f;
}

const shape = (c, full) => full
  ? { id: c.id, name: c.name, abn: c.abn || "", address: c.address || "", phone: c.phone || "", email: c.email || "", website: c.website || "",
      reportEmail: c.report_email, brandColour: c.brand_colour, accentColour: c.accent_colour, hasLogo: Boolean(c.logo_key),
      logoUrl: c.logo_key ? `/api/companies/${encodeURIComponent(c.id)}/logo?v=${encodeURIComponent(c.updated_at)}` : null, active: Boolean(c.active) }
  : { id: c.id, name: c.name, reportEmail: c.report_email, brandColour: c.brand_colour, active: Boolean(c.active) };

export function registerCompanyRoutes(router) {
  // Everyone signed in can pick from the list on a report; only admin sees and changes the details.
  router.get("/api/companies", async ({ env, user, url }) => {
    const all = url.searchParams.get("all") === "1" && user.role === "admin";
    const { results } = await env.DB.prepare(`SELECT * FROM companies ${all ? "" : "WHERE active = 1"} ORDER BY active DESC, name`).all();
    return json({ success: true, companies: results.map((c) => shape(c, user.role === "admin")) });
  });

  router.post("/api/companies", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const f = fields(await readJson(request)), id = newId("co"), now = nowIso();
    await env.DB.prepare(`INSERT INTO companies (id, name, abn, address, phone, email, website, report_email, brand_colour, accent_colour, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, f.name, f.abn, f.address, f.phone, f.email, f.website, f.report_email, f.brand_colour, f.accent_colour, f.active, now, now).run();
    return json({ success: true, company: shape(await loadCompany(env, id), true) }, 201);
  });

  router.put("/api/companies/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin");
    const c = await loadCompany(env, params.id);
    if (!c) throw new HttpError(404, "Company not found.");
    const f = fields(await readJson(request));
    // A new report address needs a new HighLevel contact.
    const contact = f.report_email === c.report_email ? c.ghl_contact_id : null;
    await env.DB.prepare(`UPDATE companies SET name = ?, abn = ?, address = ?, phone = ?, email = ?, website = ?, report_email = ?, brand_colour = ?, accent_colour = ?,
      active = ?, ghl_contact_id = ?, updated_at = ? WHERE id = ?`)
      .bind(f.name, f.abn, f.address, f.phone, f.email, f.website, f.report_email, f.brand_colour, f.accent_colour, f.active, contact, nowIso(), c.id).run();
    return json({ success: true, company: shape(await loadCompany(env, c.id), true) });
  });

  router.post("/api/companies/:id/logo", async ({ env, request, params, user }) => {
    requireRole(user, "admin");
    const c = await loadCompany(env, params.id);
    if (!c) throw new HttpError(404, "Company not found.");
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
    if (!LOGO_TYPES.includes(type)) throw new HttpError(415, "The logo must be a PNG, JPEG or WebP image.");
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) throw new HttpError(400, "Empty upload.");
    if (bytes.byteLength > MAX_LOGO) throw new HttpError(413, "The logo is too large (max 2 MB).");
    // Never overwrite: reports already issued keep pointing at the logo they were issued with.
    const key = `companies/${c.id}/logo-${Date.now()}.${type.split("/")[1].replace("jpeg", "jpg")}`;
    await env.FILES.put(key, bytes, { httpMetadata: { contentType: type } });
    await env.DB.prepare("UPDATE companies SET logo_key = ?, logo_type = ?, updated_at = ? WHERE id = ?").bind(key, type, nowIso(), c.id).run();
    return json({ success: true, company: shape(await loadCompany(env, c.id), true) });
  });

  router.get("/api/companies/:id/logo", async ({ env, params }) => {
    const c = await loadCompany(env, params.id);
    if (!c?.logo_key) throw new HttpError(404, "No logo.");
    const obj = await env.FILES.get(c.logo_key);
    if (!obj) throw new HttpError(404, "No logo.");
    return new Response(obj.body, { headers: { "Content-Type": c.logo_type || "image/png", "Cache-Control": "private, max-age=86400" } });
  });
}
