// Billing names (update 74): one customer can be invoiced under several business names (e.g. someone who runs a few businesses).
// Each name is its own contact in Xero; jobs, sites, reports and history stay on the one customer.
// Rules Michael chose: when a customer has more than one billing name, every invoice (and quote) must say who it's billed to –
// nothing is pre-selected; anyone can add a name, admin/office edit or remove; a name close to an existing one asks "Did you mean …?".
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch } from "../lib/ghl.js";
import { abnValid, postalText } from "./customers.js";

const text = (v, max = 200) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const digits = (v) => String(v || "").replace(/[^\d]/g, "");
const formatAbn = (d) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3 $4");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A name reduced to what matters for spotting duplicates: "Smith Holdings Pty. Ltd." → "smith holdings". */
export function nameKey(v) {
  return String(v || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(pty|ltd|limited|proprietary|inc|co|the|atf|ta|trading as)\b/g, " ")
    .replace(/\s+/g, " ").trim();
}
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1)); diag = t; }
  }
  return prev[b.length];
}
/** True when two names are the same business written differently ("Smith Holdings" / "Smith Holdings Pty Ltd" / "Smtih Holdings"). */
export function looksSame(a, b) {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return false;
  if (x === y || x.replace(/ /g, "") === y.replace(/ /g, "")) return true;
  const shorter = Math.min(x.length, y.length);
  return shorter >= 6 && editDistance(x, y) <= (shorter >= 12 ? 2 : 1);
}

export async function activeBillingNames(env, customerId) {
  if (!customerId) return [];
  return (await env.DB.prepare("SELECT * FROM billing_names WHERE customer_id = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE").bind(customerId).all()).results;
}

/**
 * What "Bill to" offers for a customer: their own name first, then each active billing name – each with the details the
 * invoice uses (update 76: shown in the Bill to box). The customer's own: ABN / accounts email / postal for a business,
 * otherwise their email and address.
 */
export async function billToOptions(env, customer) {
  if (!customer) return [];
  const c = await env.DB.prepare("SELECT id, name, email, address, kind, abn, accounts_email, postal_address FROM customers WHERE id = ?").bind(customer.id).first() || customer;
  const names = await activeBillingNames(env, customer.id);
  const biz = c.kind === "business";
  return [{ id: "customer", name: c.name || customer.name, own: true, abn: (biz && c.abn) || "", accountsEmail: (biz && c.accounts_email) || c.email || "",
      postalAddress: (biz && postalText(c)) || c.address || "" },
    ...names.map((n) => ({ id: n.id, name: n.name, accountsEmail: n.accounts_email || "", abn: n.abn || "", postalAddress: n.postal_address || "" }))];
}

/**
 * Works out who an invoice or quote is billed to. Returns null for the customer's own name, or the billing_names row.
 * required: a customer with billing names must have a choice ('customer' or a name's id) – nothing is assumed.
 */
export async function resolveBillTo(env, customer, billTo, { required = true, allowArchived = false } = {}) {
  const v = typeof billTo === "string" ? billTo.trim() : "";
  if (!customer) return null;
  if (v && v !== "customer") {
    const row = await env.DB.prepare("SELECT * FROM billing_names WHERE id = ? AND customer_id = ?").bind(v, customer.id).first();
    if (!row) throw new HttpError(400, "That billing name doesn't belong to this customer. Choose who to bill again.");
    if (row.archived_at && !allowArchived) throw new HttpError(400, `"${row.name}" was removed from this customer's billing names. Choose who to bill again.`);
    return row;
  }
  if (v === "customer") return null;
  if (required && (await activeBillingNames(env, customer.id)).length) throw new HttpError(400, `${customer.name} has more than one billing name. Choose who this is billed to (Bill to).`);
  return null;
}

/** The HighLevel contact a billing name's emails go to: a contact for its accounts email (tagged booma-accounts), made once. */
export async function billingEmailContact(env, customer, billing) {
  const acc = String(billing.accounts_email || "").toLowerCase();
  if (!acc || acc === String(customer?.email || "").toLowerCase()) return null; // use the customer's usual contact
  if (billing.accounts_ghl_contact_id) return billing.accounts_ghl_contact_id;
  const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, email: acc, firstName: "Accounts", lastName: billing.name,
    companyName: billing.name, tags: ["booma-accounts"], source: "Booma Operations (billing name)" } });
  const id = r.contact?.id;
  if (!id) throw new Error("HighLevel didn't return the contact");
  await env.DB.prepare("UPDATE billing_names SET accounts_ghl_contact_id = ? WHERE id = ?").bind(id, billing.id).run();
  return id;
}

function readFields(b) {
  const name = text(b.name, 150);
  if (!name) throw new HttpError(400, "Enter the business name to bill.");
  if (/[<>]/.test(name)) throw new HttpError(400, "The name can't contain < or >.");
  const abnD = digits(b.abn);
  if (abnD && !abnValid(abnD)) throw new HttpError(400, "That ABN doesn't look right. It's 11 digits, e.g. 51 824 753 556.");
  const email = text(b.accountsEmail, 200).toLowerCase();
  if (email && !EMAIL.test(email)) throw new HttpError(400, "That accounts email doesn't look right.");
  return { name, abn: abnD ? formatAbn(abnD) : null, accountsEmail: email || null, postal: text(b.postalAddress, 300) || null };
}

/** Names this one could be a duplicate of: the customer's own name and their other active billing names. */
async function similarTo(env, customer, name, exceptId = null) {
  const others = [{ id: "customer", name: customer.name, own: true }, ...(await activeBillingNames(env, customer.id)).filter((n) => n.id !== exceptId).map((n) => ({ id: n.id, name: n.name }))];
  return others.find((o) => looksSame(o.name, name)) || null;
}

async function owingByName(env, customerId) {
  const { results } = await env.DB.prepare(`SELECT COALESCE(billing_name_id, 'customer') AS bill, COUNT(*) AS n, COALESCE(SUM(amount_due), 0) AS owing
      FROM invoices WHERE customer_id = ? AND status = 'awaiting_payment' AND archived_at IS NULL GROUP BY COALESCE(billing_name_id, 'customer')`).bind(customerId).all();
  return Object.fromEntries(results.map((r) => [r.bill, { invoices: r.n, owing: Math.round(r.owing * 100) / 100 }]));
}

const present = (r, owing = {}) => ({ id: r.id, name: r.name, abn: r.abn || "", accountsEmail: r.accounts_email || "", postalAddress: r.postal_address || "",
  inXero: Boolean(r.xero_contact_id), archived: Boolean(r.archived_at), owing: owing[r.id]?.owing || 0, unpaid: owing[r.id]?.invoices || 0 });

export function registerBillingRoutes(router) {
  // The customer's billing names, with what each owes. "options" is the Bill to list.
  router.get("/api/customers/:id/billing-names", async ({ env, params, user }) => {
    const customer = await env.DB.prepare("SELECT id, name, email FROM customers WHERE id = ?").bind(params.id).first();
    if (!customer) throw new HttpError(404, "Customer not found.");
    const owing = await owingByName(env, customer.id), names = await activeBillingNames(env, customer.id);
    return json({ success: true, own: { id: "customer", name: customer.name, owing: owing.customer?.owing || 0, unpaid: owing.customer?.invoices || 0 },
      names: names.map((n) => present(n, owing)), options: await billToOptions(env, customer), canEdit: ["admin", "office"].includes(user.role) });
  });

  // Anyone can add one (a technician on site may need to). confirm: true adds it even though it looks like an existing name.
  router.post("/api/customers/:id/billing-names", async ({ env, request, params, user }) => {
    const customer = await env.DB.prepare("SELECT id, name, email FROM customers WHERE id = ?").bind(params.id).first();
    if (!customer) throw new HttpError(404, "Customer not found.");
    const b = await readJson(request), f = readFields(b);
    const like = await similarTo(env, customer, f.name);
    if (like && nameKey(like.name) === nameKey(f.name) && !like.own) return json({ success: false, error: `"${like.name}" is already one of this customer's billing names.`, similar: like, exact: true }, 409);
    if (like && !b.confirm) {
      return json({ success: false, error: `Did you mean "${like.name}"? ${like.own ? "That's the customer's own name." : "It's already one of this customer's billing names."}`, similar: like }, 409);
    }
    if ((await activeBillingNames(env, customer.id)).length >= 30) throw new HttpError(400, "A customer can have up to 30 billing names.");
    const id = newId("bil");
    await env.DB.prepare("INSERT INTO billing_names (id, customer_id, name, abn, accounts_email, postal_address, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, customer.id, f.name, f.abn, f.accountsEmail, f.postal, user.id).run();
    return json({ success: true, name: present(await env.DB.prepare("SELECT * FROM billing_names WHERE id = ?").bind(id).first()) }, 201);
  });

  // Admin/office. A new name means a different Xero contact for new invoices (Booma can't rename Xero contacts); old invoices keep theirs.
  router.put("/api/billing-names/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const row = await env.DB.prepare("SELECT * FROM billing_names WHERE id = ? AND archived_at IS NULL").bind(params.id).first();
    if (!row) throw new HttpError(404, "That billing name no longer exists.");
    const customer = await env.DB.prepare("SELECT id, name, email FROM customers WHERE id = ?").bind(row.customer_id).first();
    const b = await readJson(request), f = readFields(b);
    const renamed = f.name !== row.name;
    if (renamed) {
      const like = await similarTo(env, customer, f.name, row.id);
      if (like && !like.own && nameKey(like.name) === nameKey(f.name)) return json({ success: false, error: `"${like.name}" is already one of this customer's billing names.`, similar: like, exact: true }, 409);
      if (like && !b.confirm) return json({ success: false, error: `Did you mean "${like.name}"? ${like.own ? "That's the customer's own name." : "It's already one of this customer's billing names."}`, similar: like }, 409);
    }
    const emailChanged = (f.accountsEmail || "") !== (row.accounts_email || "");
    await env.DB.prepare(`UPDATE billing_names SET name = ?, abn = ?, accounts_email = ?, postal_address = ?, updated_at = ?,
        xero_contact_id = CASE WHEN ? THEN NULL ELSE xero_contact_id END, accounts_ghl_contact_id = CASE WHEN ? THEN NULL ELSE accounts_ghl_contact_id END WHERE id = ?`)
      .bind(f.name, f.abn, f.accountsEmail, f.postal, nowIso(), renamed ? 1 : 0, emailChanged || renamed ? 1 : 0, row.id).run();
    return json({ success: true, name: present(await env.DB.prepare("SELECT * FROM billing_names WHERE id = ?").bind(row.id).first()), renamed });
  });

  // Admin/office. Removed names are no longer offered; past invoices keep them. Drafts and draft quotes that chose it must choose
  // again; a quote already sent keeps it (the customer has seen it), so its deposit and final invoices still go to that business.
  router.delete("/api/billing-names/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const res = await env.DB.prepare("UPDATE billing_names SET archived_at = ? WHERE id = ? AND archived_at IS NULL").bind(nowIso(), params.id).run();
    if (!res.meta.changes) throw new HttpError(404, "That billing name no longer exists.");
    await env.DB.prepare("UPDATE invoice_drafts SET bill_to = NULL WHERE bill_to = ?").bind(params.id).run();
    await env.DB.prepare("UPDATE quotes SET bill_to = NULL WHERE bill_to = ? AND status = 'draft'").bind(params.id).run();
    return json({ success: true });
  });
}
