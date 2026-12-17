/*
 * Sites (update 41): a customer's service addresses. Each site can have its own site contact (e.g. a site
 * manager) and its own site notes. The customer stays the bill payer and the HighLevel contact; reports go
 * to the customer, and Booma's "on my way" text goes to the site contact when the site has one.
 */
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch } from "../lib/ghl.js";

const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");

export const siteShape = (s) => s && {
  id: s.id, customerId: s.customer_id, name: s.name || "", address: s.address || "", contactName: s.contact_name || "", contactRole: s.contact_role || "",
  contactPhone: s.contact_phone || "", contactEmail: s.contact_email || "", notes: s.notes || "", notesUpdatedAt: s.notes_updated_at || null,
  primary: Boolean(s.is_primary), active: Boolean(s.active)
};

export async function siteById(env, id) {
  return id ? env.DB.prepare("SELECT * FROM customer_sites WHERE id = ?").bind(id).first() : null;
}

/** A customer's sites, main site first. Creates the main site from the customer's address if they have none. */
export async function customerSites(env, customerId, { all = false } = {}) {
  let { results } = await env.DB.prepare(`SELECT * FROM customer_sites WHERE customer_id = ? ${all ? "" : "AND active = 1"} ORDER BY is_primary DESC, name`).bind(customerId).all();
  if (!results.length) {
    const c = await env.DB.prepare("SELECT id, address, site_notes, site_notes_updated_at FROM customers WHERE id = ?").bind(customerId).first();
    if (!c) return [];
    await env.DB.prepare("INSERT OR IGNORE INTO customer_sites (id, customer_id, name, address, notes, notes_updated_at, is_primary) VALUES (?, ?, 'Main', ?, ?, ?, 1)")
      .bind("site_" + c.id, c.id, c.address || "", c.site_notes || null, c.site_notes_updated_at || null).run();
    ({ results } = await env.DB.prepare("SELECT * FROM customer_sites WHERE customer_id = ? ORDER BY is_primary DESC, name").bind(customerId).all());
  }
  return results;
}

/** The site a job was booked at (if any), for "on my way" texts and job sheets. */
export async function siteForJob(env, appointmentId) {
  const r = await env.DB.prepare("SELECT site_id FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
  return r?.site_id ? siteById(env, r.site_id) : null;
}

/** HighLevel contact for a site contact, made on first use (tagged site-contact) so texts can be sent to them. */
export async function siteContactId(env, site) {
  if (site.contact_ghl_id) return site.contact_ghl_id;
  const [firstName, ...rest] = String(site.contact_name || "Site contact").split(/\s+/);
  const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: {
    locationId: env.GHL_LOCATION_ID, firstName, lastName: rest.join(" ") || undefined, phone: site.contact_phone || undefined, email: site.contact_email || undefined,
    tags: ["site-contact"], source: "Booma Operations (site contact)" } });
  const id = r.contact?.id || r.id;
  if (!id) throw new HttpError(502, "HighLevel didn't return a contact for the site contact.");
  await env.DB.prepare("UPDATE customer_sites SET contact_ghl_id = ? WHERE id = ?").bind(id, site.id).run();
  return id;
}

function fields(b) {
  const f = {
    name: clip(b.name, 80), address: clip(b.address, 300), contact_name: clip(b.contactName, 120), contact_role: clip(b.contactRole, 60),
    contact_phone: clip(b.contactPhone, 40), contact_email: clip(b.contactEmail, 160).toLowerCase()
  };
  if (!f.address) throw new HttpError(400, "Enter the site's address.");
  if (f.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.contact_email)) throw new HttpError(400, "The site contact's email doesn't look right.");
  if (f.contact_phone && f.contact_phone.replace(/\D/g, "").length < 8) throw new HttpError(400, "The site contact's phone number looks too short.");
  return f;
}

/**
 * Booking a job (update 45): save the site contact typed on the booking form to the site, so it's there for future jobs.
 * site = { new, name, address, contactName, contactRole, contactPhone, contactEmail }. Returns the site id to book at.
 */
export async function saveSiteFromBooking(env, contactId, siteId, site) {
  const c = contactId ? await env.DB.prepare("SELECT id FROM customers WHERE ghl_contact_id = ?").bind(contactId).first() : null;
  if (!c) return siteId || null;
  if (site.new) {
    await customerSites(env, c.id);
    const f = fields(site), id = newId("site");
    await env.DB.prepare(`INSERT INTO customer_sites (id, customer_id, name, address, contact_name, contact_role, contact_phone, contact_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, c.id, f.name || "Site", f.address, f.contact_name || null, f.contact_role || null, f.contact_phone || null, f.contact_email || null).run();
    return id;
  }
  const s = await siteById(env, siteId);
  if (!s || s.customer_id !== c.id) return siteId || null;
  const f = fields({ ...site, name: s.name, address: s.address || "-" });
  const same = f.contact_name === (s.contact_name || "") && f.contact_role === (s.contact_role || "") && f.contact_phone === (s.contact_phone || "") && f.contact_email === (s.contact_email || "");
  if (same) return s.id;
  const keepGhl = f.contact_phone === (s.contact_phone || "") && f.contact_name === (s.contact_name || "") ? s.contact_ghl_id : null;
  await env.DB.prepare("UPDATE customer_sites SET contact_name = ?, contact_role = ?, contact_phone = ?, contact_email = ?, contact_ghl_id = ?, updated_at = ? WHERE id = ?")
    .bind(f.contact_name || null, f.contact_role || null, f.contact_phone || null, f.contact_email || null, keepGhl, nowIso(), s.id).run();
  return s.id;
}

export function registerSiteRoutes(router) {
  router.get("/api/customers/:id/sites", async ({ env, params, url }) => {
    const sites = await customerSites(env, params.id, { all: url.searchParams.get("all") === "1" });
    return json({ success: true, sites: sites.map(siteShape) });
  });

  router.post("/api/customers/:id/sites", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const c = await env.DB.prepare("SELECT id FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    await customerSites(env, c.id);
    const f = fields(await readJson(request)), id = newId("site");
    await env.DB.prepare(`INSERT INTO customer_sites (id, customer_id, name, address, contact_name, contact_role, contact_phone, contact_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, c.id, f.name || "Site", f.address, f.contact_name || null, f.contact_role || null, f.contact_phone || null, f.contact_email || null).run();
    return json({ success: true, site: siteShape(await siteById(env, id)) }, 201);
  });

  router.put("/api/sites/:id", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const s = await siteById(env, params.id);
    if (!s) throw new HttpError(404, "Site not found.");
    const b = await readJson(request), f = fields(b);
    const active = s.is_primary ? 1 : b.active === false ? 0 : 1;      // the main site can't be hidden
    // A changed phone or name needs a fresh HighLevel contact for texts.
    const keepGhl = f.contact_phone === (s.contact_phone || "") && f.contact_name === (s.contact_name || "") ? s.contact_ghl_id : null;
    await env.DB.prepare(`UPDATE customer_sites SET name = ?, address = ?, contact_name = ?, contact_role = ?, contact_phone = ?, contact_email = ?, contact_ghl_id = ?, active = ?, updated_at = ? WHERE id = ?`)
      .bind(f.name || s.name, f.address, f.contact_name || null, f.contact_role || null, f.contact_phone || null, f.contact_email || null, keepGhl, active, nowIso(), s.id).run();
    if (b.primary === true && !s.is_primary) {
      await env.DB.prepare("UPDATE customer_sites SET is_primary = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE customer_id = ?").bind(s.id, s.customer_id).run();
      const n = await siteById(env, s.id);
      await env.DB.prepare("UPDATE customers SET site_notes = ?, site_notes_updated_at = ? WHERE id = ?").bind(n.notes || null, n.notes_updated_at || null, s.customer_id).run();
    }
    return json({ success: true, site: siteShape(await siteById(env, s.id)) });
  });

  // Site notes: any staff member can update them (gate codes, dogs, where to park). Staff only, never printed.
  router.put("/api/sites/:id/notes", async ({ env, params, request }) => {
    const s = await siteById(env, params.id);
    if (!s) throw new HttpError(404, "Site not found.");
    const notes = clip((await readJson(request)).notes, 2000), now = nowIso();
    await env.DB.prepare("UPDATE customer_sites SET notes = ?, notes_updated_at = ?, updated_at = ? WHERE id = ?").bind(notes || null, now, now, s.id).run();
    if (s.is_primary) await env.DB.prepare("UPDATE customers SET site_notes = ?, site_notes_updated_at = ? WHERE id = ?").bind(notes || null, now, s.customer_id).run();
    return json({ success: true, site: siteShape(await siteById(env, s.id)) });
  });
}
