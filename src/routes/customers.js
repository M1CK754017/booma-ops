// Create customers from Booma Operations. The contact is created in HighLevel (the one customer list),
// then linked here so it can be quoted, booked, reported on and invoiced straight away.
import { HttpError, json, readJson, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch } from "../lib/ghl.js";
import { saveCustomer, logEvent } from "./forms.js";
import { autoLeadSourceStmt, setLeadSource } from "./leads.js"; // update 119
import { SUBCONTRACT_TAG } from "../lib/owned.js"; // update 121

const CUSTOMER_TYPE_FIELD = "hvtPe60LZgCAwn0TJ3Cs"; // same HighLevel field the classic dashboard fills in
export const CUSTOMER_TYPES = ["Residential", "Commercial", "Property Manager", "Strata", "End of Lease", "Construction /Builder", "Unknown"];

const text = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const digits = (v) => String(v || "").replace(/[^\d]/g, "");
const phoneCore = (v) => digits(v).replace(/^(61|0)/, "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ----- Business customers (update 62) -----
/** Australian Business Number check (the ATO's weighted checksum). */
export function abnValid(v) {
  const d = digits(v);
  if (d.length !== 11) return false;
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  let sum = 0;
  for (let i = 0; i < 11; i++) sum += (Number(d[i]) - (i === 0 ? 1 : 0)) * w[i];
  return sum % 89 === 0;
}
const formatAbn = (d) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3 $4");

/** Person or business details from a new/edit form. A business needs its name; the rest is optional but checked. */
function readBusiness(b) {
  const kind = b.kind === "business" ? "business" : "person";
  if (kind === "person") return { kind, businessName: "", person: null, abn: null, role: null, accountsEmail: null, postal: null };
  const businessName = text(b.businessName, 150);
  if (!businessName) throw new HttpError(400, "Enter the business name.");
  const abnDigits = digits(b.abn);
  if (abnDigits && !abnValid(abnDigits)) throw new HttpError(400, "That ABN doesn't look right. It's 11 digits, e.g. 51 824 753 556.");
  const accountsEmail = text(b.accountsEmail, 150).toLowerCase();
  if (accountsEmail && !EMAIL_RE.test(accountsEmail)) throw new HttpError(400, "The accounts email doesn't look right.");
  const p = b.postal || {};
  const postal = { street: text(p.street, 200), suburb: text(p.suburb, 80), state: text(p.state, 20), postcode: text(p.postcode, 10) };
  const hasPostal = !b.postalSame && Object.values(postal).some(Boolean);
  return { kind, businessName, person: [text(b.firstName, 80), text(b.lastName, 80)].filter(Boolean).join(" ") || null, abn: abnDigits ? formatAbn(abnDigits) : null, role: text(b.contactRole, 80) || null, accountsEmail: accountsEmail || null, postal: hasPostal ? postal : null };
}

/** Saves the person/business details on Booma's customer. A business's Booma name is its business name. */
async function saveBusiness(env, customerId, biz) {
  await env.DB.prepare(`UPDATE customers SET kind = ?, abn = ?, contact_role = ?, contact_person = ?, postal_address = ?,
      accounts_ghl_contact_id = CASE WHEN accounts_email IS ? THEN accounts_ghl_contact_id ELSE NULL END, accounts_email = ?,
      name = CASE WHEN ? = 'business' THEN ? ELSE name END, updated_at = ? WHERE id = ?`)
    .bind(biz.kind, biz.abn, biz.role, biz.person, biz.postal ? JSON.stringify(biz.postal) : null, biz.accountsEmail, biz.accountsEmail,
      biz.kind, biz.businessName, nowIso(), customerId).run();
}

const parsePostal = (v) => { try { const p = v ? JSON.parse(v) : null; return p && typeof p === "object" ? p : null; } catch { return null; } };
export const postalText = (c) => { const p = parsePostal(c && c.postal_address); return p ? [p.street, p.suburb, p.state, p.postcode].filter(Boolean).join(" ") : ""; };

/** First name to greet in messages: a business's contact person (or "there" when the message goes to its accounts address). */
export function greetFirst(customer, fallbackName, toAccounts = false) {
  if (customer && customer.kind === "business") {
    if (toAccounts && customer.accounts_email && String(customer.accounts_email).toLowerCase() !== String(customer.email || "").toLowerCase()) return "there";
    return String(customer.contact_person || "").split(" ")[0] || "there";
  }
  return String(fallbackName || "").split(" ")[0] || "there";
}

/** What the customer page shows for a business. */
export function businessOf(c) {
  if (!c || c.kind !== "business") return null;
  return { abn: c.abn || "", contactPerson: c.contact_person || "", contactRole: c.contact_role || "", accountsEmail: c.accounts_email || "", postal: postalText(c) };
}

/**
 * The HighLevel contact that invoice emails (invoices, reminders, receipts) go to. For a business with a separate accounts
 * email it's a contact for that address, tagged booma-accounts (made once, then reused); otherwise the customer's own contact.
 */
export async function invoiceEmailContact(env, customer) {
  if (!customer) return null;
  const acc = customer.kind === "business" ? String(customer.accounts_email || "").toLowerCase() : "";
  if (!acc || acc === String(customer.email || "").toLowerCase()) return customer.ghl_contact_id;
  if (customer.accounts_ghl_contact_id) return customer.accounts_ghl_contact_id;
  try {
    const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, email: acc, firstName: "Accounts", lastName: customer.name,
      companyName: customer.name, tags: ["booma-accounts"], source: "Booma Operations (accounts email)" } });
    const id = r.contact?.id;
    if (!id) throw new Error("HighLevel didn't return the contact");
    await env.DB.prepare("UPDATE customers SET accounts_ghl_contact_id = ? WHERE id = ?").bind(id, customer.id).run();
    return id;
  } catch (err) {
    console.error("Accounts email contact failed – using the customer's own contact", String(err?.message || err));
    return customer.ghl_contact_id;
  }
}

/** Australian numbers to +61 format, which HighLevel needs for SMS. Anything else is passed through. */
export function normalisePhone(raw) {
  const v = text(raw, 40);
  if (!v) return "";
  const d = digits(v);
  if (v.startsWith("+")) return "+" + d;
  if (/^0[2-478]\d{8}$/.test(d)) return "+61" + d.slice(1);
  if (/^61[2-478]\d{8}$/.test(d)) return "+" + d;
  if (/^[2-478]\d{8}$/.test(d)) return "+61" + d;
  return v;
}

function present(c) {
  const name = text(c.contactName) || [c.firstName, c.lastName].filter(Boolean).join(" ") || text(c.name) || "Unnamed contact";
  const address = [text(c.address1) || text(c.address), text(c.city), text(c.state), text(c.postalCode)].filter(Boolean).join(" ");
  return { id: c.id, name, phone: text(c.phone), email: text(c.email), address };
}

async function search(env, query) {
  try {
    const r = await ghlFetch(env, "/contacts/search", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, pageLimit: 20, page: 1, query } });
    return r.contacts || [];
  } catch (err) {
    console.error("Duplicate check search failed", String(err?.message || err));
    return [];
  }
}

/** Existing HighLevel contacts with the same mobile/phone or email. */
async function findDuplicates(env, phone, email) {
  const found = new Map();
  if (phone && phoneCore(phone).length >= 8) {
    for (const c of await search(env, phoneCore(phone))) if (phoneCore(c.phone) === phoneCore(phone)) found.set(c.id, c);
  }
  if (email) {
    for (const c of await search(env, email)) if (text(c.email).toLowerCase() === email.toLowerCase()) found.set(c.id, c);
  }
  return [...found.values()].map(present);
}

/** A HighLevel contact as the edit form needs it. */
function detailsOf(g) {
  const typeField = (g.customFields || []).find((f) => f.id === CUSTOMER_TYPE_FIELD);
  return {
    firstName: text(g.firstName, 80), lastName: text(g.lastName, 80), phone: text(g.phone, 40), email: text(g.email, 150),
    street: text(g.address1, 200), suburb: text(g.city, 80), state: text(g.state, 20), postcode: text(g.postalCode, 10),
    customerType: CUSTOMER_TYPES.includes(typeField?.value) ? typeField.value : "", tags: Array.isArray(g.tags) ? g.tags.filter((t) => typeof t === "string") : [],
    businessName: text(g.companyName, 150)
  };
}
const fullName = (d) => [d.firstName, d.lastName].filter(Boolean).join(" ");
const fullAddress = (d) => [d.street, d.suburb, d.state, d.postcode].filter(Boolean).join(" ");

/**
 * Bring Booma's copy of a customer into line with HighLevel (HighLevel is the master record).
 * The main site follows the customer's address when it was the same as before.
 */
export async function refreshCustomerFromGhl(env, customer, contact) {
  const g = contact || ((await ghlFetch(env, "/contacts/" + encodeURIComponent(customer.ghl_contact_id))).contact || {});
  const d = detailsOf(g);
  // Update 116: keep HighLevel's customer type and tags for the Customers report.
  if (g && g.id) await env.DB.prepare("UPDATE customers SET customer_type = ?, ghl_tags = ?, dnd = ?, ghl_added_at = COALESCE(ghl_added_at, ?) WHERE id = ?")
    .bind(d.customerType || null, JSON.stringify(d.tags || []), g.dnd ? 1 : 0, g.dateAdded || null, customer.id).run().catch(() => {});
  // Update 119: an empty lead source is filled in from HighLevel's attribution when it's clear (ads, Google Business Profile…).
  if (g && g.id) { const st = autoLeadSourceStmt(env, customer.id, g); if (st) await st.run().catch(() => {}); }
  // A business keeps its business name (HighLevel's company name); a person's name follows HighLevel's first/last name.
  const name = customer.kind === "business" ? (d.businessName || customer.name) : (fullName(d) || text(g.contactName, 200) || customer.name);
  const next = { name, phone: d.phone, email: d.email, address: fullAddress(d) };
  const changed = next.name !== customer.name || next.phone !== (customer.phone || "") || next.email !== (customer.email || "") || next.address !== (customer.address || "");
  if (changed) {
    await env.DB.prepare("UPDATE customers SET name = ?, phone = ?, email = ?, address = ?, updated_at = ? WHERE id = ?")
      .bind(next.name, next.phone || null, next.email || null, next.address || null, nowIso(), customer.id).run();
    if (next.address && next.address !== (customer.address || "")) {
      await env.DB.prepare("UPDATE customer_sites SET address = ?, updated_at = ? WHERE customer_id = ? AND is_primary = 1 AND (address = ? OR address = '')")
        .bind(next.address, nowIso(), customer.id, customer.address || "").run();
    }
  }
  return { details: d, changed, customer: { ...customer, ...next } };
}

/** Update 126: a new customer in HighLevel + Booma (the "New customer" form, and job sheets from a company).
 *  Returns { customer } or { duplicates } when HighLevel may already have them (unless b.ignoreDuplicates). */
export async function createCustomer(env, user, b) {
  const firstName = text(b.firstName, 80), lastName = text(b.lastName, 80);
  const email = text(b.email, 150).toLowerCase(), phone = normalisePhone(b.phone);
  const biz = readBusiness(b);
  if (biz.kind === "person" && !firstName && !lastName) throw new HttpError(400, "Enter the customer's name.");
  if (!phone && !email) throw new HttpError(400, "Enter a phone number or an email address.");
  if (email && !EMAIL_RE.test(email)) throw new HttpError(400, "That email address doesn't look right.");
  if (phone && phoneCore(phone).length < 8) throw new HttpError(400, "That phone number looks too short.");
  const type = CUSTOMER_TYPES.includes(b.customerType) ? b.customerType : "";
  const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).map((t) => text(t, 100)).filter(Boolean))].slice(0, 20);
  // Update 121: a company's customer (e.g. Conquest's) – tagged in HighLevel so workflows can leave it out; Booma never markets to it.
  const ownerCo = b.ownerCompanyId ? await env.DB.prepare("SELECT id FROM companies WHERE id = ? AND active = 1").bind(String(b.ownerCompanyId)).first() : null;
  if (b.ownerCompanyId && !ownerCo) throw new HttpError(400, "Choose one of the companies in Settings › Companies.");
  if (ownerCo && !tags.includes(SUBCONTRACT_TAG)) tags.push(SUBCONTRACT_TAG);
  const a = b.address || {};

  if (!b.ignoreDuplicates) {
    const duplicates = await findDuplicates(env, phone, email);
    if (duplicates.length) {
      return { duplicates };
    }
  }

  const payload = {
    locationId: env.GHL_LOCATION_ID, firstName: firstName || undefined, lastName: lastName || undefined,
    companyName: biz.kind === "business" ? biz.businessName : undefined,
    phone: phone || undefined, email: email || undefined,
    address1: text(a.street, 200) || undefined, city: text(a.suburb, 80) || undefined, state: text(a.state, 20) || undefined,
    postalCode: text(a.postcode, 10) || undefined, country: "AU", source: "Booma Operations",
    tags: tags.length ? tags : undefined,
    customFields: type ? [{ id: CUSTOMER_TYPE_FIELD, fieldValue: type }] : undefined
  };
  Object.keys(payload).forEach((k) => payload[k] === undefined && delete payload[k]);

  let created;
  try {
    created = await ghlFetch(env, "/contacts/", { method: "POST", body: payload });
  } catch (err) {
    // HighLevel refuses duplicates when "Allow duplicate contact" is off in its settings.
    if (/duplicat/i.test(String(err?.message))) {
      const duplicates = await findDuplicates(env, phone, email);
      throw Object.assign(new HttpError(409, "HighLevel says this customer already exists. Open the existing contact instead."), { details: { duplicates } });
    }
    throw err;
  }
  const contact = present(created.contact || created);
  if (!contact.id) throw new HttpError(502, "HighLevel didn't confirm the new contact. Check HighLevel before trying again.");
  if (biz.kind === "business") contact.name = biz.businessName;
  const customerId = await saveCustomer(env, contact);
  await saveBusiness(env, customerId, biz);
  if (type) await env.DB.prepare("UPDATE customers SET customer_type = ?, ghl_added_at = COALESCE(ghl_added_at, ?) WHERE id = ?").bind(type, nowIso(), customerId).run().catch(() => {}); // update 116
  if (ownerCo) await env.DB.prepare("UPDATE customers SET owner_company_id = ?, owner_set_at = ?, owner_set_by = ? WHERE id = ?").bind(ownerCo.id, nowIso(), user.id, customerId).run(); // update 121
  else if (b.leadSource) await setLeadSource(env, [customerId], String(b.leadSource), b.leadSourceDetail, user); // update 119: asked on the new-customer form
  return { customer: { id: customerId, ghl_contact_id: contact.id, name: contact.name, kind: biz.kind, phone: contact.phone, email: contact.email, address: contact.address } };
}

export function registerCustomerRoutes(router) {
  // Edit a customer (update 43): current details straight from HighLevel (and Booma's copy refreshed).
  router.get("/api/customers/:id/details", async ({ env, params }) => {
    const c = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    if (!c.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so their details can't be edited here.");
    const r = await refreshCustomerFromGhl(env, c);
    const postal = parsePostal(c.postal_address);
    Object.assign(r.details, { kind: c.kind === "business" ? "business" : "person", businessName: c.kind === "business" ? r.customer.name : r.details.businessName,
      abn: c.abn || "", contactRole: c.contact_role || "", accountsEmail: c.accounts_email || "", postal: postal || { street: "", suburb: "", state: "", postcode: "" }, postalSame: !postal });
    return json({ success: true, details: r.details, refreshed: r.changed, customer: { id: c.id, name: r.customer.name, phone: r.customer.phone, email: r.customer.email, address: r.customer.address }, types: CUSTOMER_TYPES });
  });

  router.put("/api/customers/:id/details", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const c = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    if (!c.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so their details can't be edited here.");
    const b = await readJson(request), a = b.address || {};
    const firstName = text(b.firstName, 80), lastName = text(b.lastName, 80);
    const email = text(b.email, 150).toLowerCase(), phone = normalisePhone(b.phone);
    const biz = readBusiness(b);
    if (biz.kind === "person" && !firstName && !lastName) throw new HttpError(400, "Enter the customer's name.");
    if (!phone && !email) throw new HttpError(400, "Enter a phone number or an email address.");
    if (email && !EMAIL_RE.test(email)) throw new HttpError(400, "That email address doesn't look right.");
    if (phone && phoneCore(phone).length < 8) throw new HttpError(400, "That phone number looks too short.");
    const type = CUSTOMER_TYPES.includes(b.customerType) ? b.customerType : "";
    const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).map((t) => text(t, 100)).filter(Boolean))].slice(0, 40);

    const before = detailsOf((await ghlFetch(env, "/contacts/" + encodeURIComponent(c.ghl_contact_id))).contact || {});
    // Another contact with the new phone or email? (Only checked when they change.)
    if (!b.ignoreDuplicates && ((phone && phoneCore(phone) !== phoneCore(before.phone)) || (email && email !== before.email.toLowerCase()))) {
      const duplicates = (await findDuplicates(env, phoneCore(phone) !== phoneCore(before.phone) ? phone : "", email !== before.email.toLowerCase() ? email : ""))
        .filter((d) => d.id !== c.ghl_contact_id);
      if (duplicates.length) return json({ success: false, error: "Another HighLevel contact has this phone number or email.", duplicates }, 409);
    }

    const payload = {
      firstName, lastName, phone: phone || null, email: email || null, companyName: biz.kind === "business" ? biz.businessName : "",
      address1: text(a.street, 200), city: text(a.suburb, 80), state: text(a.state, 20), postalCode: text(a.postcode, 10),
      customFields: [{ id: CUSTOMER_TYPE_FIELD, fieldValue: type }]
    };
    if (!payload.phone) delete payload.phone;      // HighLevel won't clear a number with null; leave it as is
    if (!payload.email) delete payload.email;
    const updated = await ghlFetch(env, "/contacts/" + encodeURIComponent(c.ghl_contact_id), { method: "PUT", body: payload });

    // Tags: only add and remove what changed, so tags used by HighLevel automations are never wiped.
    const add = tags.filter((t) => !before.tags.includes(t)), remove = before.tags.filter((t) => !tags.includes(t));
    if (add.length) await ghlFetch(env, "/contacts/" + encodeURIComponent(c.ghl_contact_id) + "/tags", { method: "POST", body: { tags: add } });
    if (remove.length) await ghlFetch(env, "/contacts/" + encodeURIComponent(c.ghl_contact_id) + "/tags", { method: "DELETE", body: { tags: remove } });

    await saveBusiness(env, c.id, biz);
    const after = { ...(updated.contact || {}), firstName, lastName, companyName: biz.kind === "business" ? biz.businessName : "", phone: phone || before.phone, email: email || before.email, address1: payload.address1, city: payload.city,
      state: payload.state, postalCode: payload.postalCode, tags, customFields: [{ id: CUSTOMER_TYPE_FIELD, value: type }] };
    const r = await refreshCustomerFromGhl(env, { ...c, kind: biz.kind, name: biz.kind === "business" ? biz.businessName : c.name }, after);
    await logEvent(env, { submissionId: null, userId: user.id, type: "customer.edited", detail: { customerId: c.id, from: { name: c.name, phone: c.phone, email: c.email, address: c.address },
      to: { name: r.customer.name, phone: r.customer.phone, email: r.customer.email, address: r.customer.address }, tagsAdded: add, tagsRemoved: remove } });
    return json({ success: true, customer: { id: c.id, name: r.customer.name, phone: r.customer.phone, email: r.customer.email, address: r.customer.address }, tagsAdded: add, tagsRemoved: remove });
  });
  // Tags already used in HighLevel, to pick from. Needs the "View Tags" permission on the HighLevel key.
  router.get("/api/customers/tags", async ({ env }) => {
    try {
      const r = await ghlFetch(env, "/locations/" + encodeURIComponent(env.GHL_LOCATION_ID) + "/tags");
      const tags = (r.tags || []).map((t) => text(t.name, 100)).filter(Boolean).sort((a, b) => a.localeCompare(b));
      return json({ success: true, available: true, tags, types: CUSTOMER_TYPES });
    } catch (err) {
      return json({ success: true, available: false, reason: String(err?.message || err), tags: [], types: CUSTOMER_TYPES });
    }
  });

  // Update 121: which company a customer belongs to (or Booma's own). Adds/removes the HighLevel tag booma-subcontract.
  router.get("/api/customers/:id/owner", async ({ env, params }) => {
    const c = await env.DB.prepare("SELECT c.id, c.owner_company_id, c.owner_set_at, co.name AS company_name, u.name AS by_name FROM customers c LEFT JOIN companies co ON co.id = c.owner_company_id LEFT JOIN users u ON u.id = c.owner_set_by WHERE c.id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    const { results } = await env.DB.prepare("SELECT id, name FROM companies WHERE active = 1 ORDER BY name").all();
    return json({ success: true, companyId: c.owner_company_id || null, companyName: c.company_name || null, at: c.owner_set_at || null, by: c.by_name || null, companies: results });
  });
  router.put("/api/customers/:id/owner", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const c = await env.DB.prepare("SELECT id, ghl_contact_id, owner_company_id FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    const b = await readJson(request);
    const co = b.companyId ? await env.DB.prepare("SELECT id, name FROM companies WHERE id = ? AND active = 1").bind(String(b.companyId)).first() : null;
    if (b.companyId && !co) throw new HttpError(400, "Choose one of the companies in Settings › Companies.");
    if (c.ghl_contact_id && Boolean(co) !== Boolean(c.owner_company_id)) {
      await ghlFetch(env, "/contacts/" + encodeURIComponent(c.ghl_contact_id) + "/tags", { method: co ? "POST" : "DELETE", body: { tags: [SUBCONTRACT_TAG] } });
    }
    await env.DB.prepare("UPDATE customers SET owner_company_id = ?, owner_set_at = ?, owner_set_by = ? WHERE id = ?").bind(co ? co.id : null, nowIso(), user.id, c.id).run();
    await logEvent(env, { submissionId: null, userId: user.id, type: "customer.owner", detail: { customerId: c.id, companyId: co ? co.id : null } }).catch(() => {});
    return json({ success: true, companyId: co ? co.id : null, companyName: co ? co.name : null });
  });

  router.post("/api/customers/new", async ({ env, request, user }) => {
    const r = await createCustomer(env, user, await readJson(request));
    if (r.duplicates) return json({ success: false, error: "This customer may already be in HighLevel.", duplicates: r.duplicates }, 409);
    return json({ success: true, customer: r.customer }, 201);
  });
}
