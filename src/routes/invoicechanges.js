// Update 113: changing an invoice after it's issued (add a service in the field, change or lower a price), an extra invoice when the
// first one is already paid, and the audit log of every such change – who, when, before and after, and why. The office reviews
// technicians' changes from Home.
import { HttpError, json, readJson, newId, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { cleanCode, cleanAccount, itemsFor, applyLineAccounts } from "../lib/items.js";
import { revenueAccountsSet } from "./revenue.js"; // update 119
import { updateSalesInvoiceLines, getInvoicesByIds } from "../lib/xero.js";
import { logEvent } from "./forms.js";
import { scheduleRange } from "./schedule.js";

export const CHANGE_REASONS = {
  added_field: "Service added in the field",
  customer_extra: "Customer asked for extra work",
  discount: "Discount",
  larger_job: "Bigger job than usual",
  mistake: "Fixing a pricing mistake",
  other: "Other"
};
const text = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const money = (n) => Math.round(Number(n) * 100) / 100;
const isManager = (u) => u && (u.role === "admin" || u.role === "office");

/** The reason for a change: one of CHANGE_REASONS, with a note (needed for "Other"). Empty reason → null. */
export function cleanReason(reason, note) {
  const r = text(reason, 40);
  if (!r) return null;
  if (!CHANGE_REASONS[r]) throw new HttpError(400, "Choose why the price or invoice changed.");
  const n = text(note, 300);
  if (r === "other" && !n) throw new HttpError(400, "Add a note saying why (you chose Other).");
  return { reason: r, note: n || null };
}

/** Invoice lines, checked the same way as a new invoice. */
export function cleanLines(lines, max = 20) {
  if (!Array.isArray(lines) || !lines.length) throw new HttpError(400, "Add at least one line to the invoice.");
  if (lines.length > max) throw new HttpError(400, `An invoice can have up to ${max} lines.`);
  return lines.map((l, i) => {
    const description = text(l.description, 300), quantity = Number(l.quantity), unitPrice = Number(l.unitPrice);
    if (!description) throw new HttpError(400, `Line ${i + 1}: add a description.`);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) throw new HttpError(400, `Line ${i + 1}: quantity must be more than 0.`);
    if (!Number.isFinite(unitPrice) || unitPrice < -1000000 || unitPrice > 1000000) throw new HttpError(400, `Line ${i + 1}: enter a price.`);
    return { description, quantity, unitPrice: money(unitPrice), ...(cleanCode(l.itemCode) ? { itemCode: cleanCode(l.itemCode) } : {}),
      ...(cleanAccount(l.accountCode) ? { accountCode: cleanAccount(l.accountCode) } : {}) }; // update 119
  });
}

/**
 * Lines whose price differs from the price list. A fixed price must match; a "from" price may be higher but not lower;
 * indicative, quoted and per-unit prices are expected to vary, so they're not checked.
 */
export function priceDiffs(lineItems, items) {
  const out = [];
  for (const l of lineItems) {
    const it = l.itemCode ? items.get(l.itemCode) : null;
    if (!it || it.unit_price === null || it.unit_price === undefined || it.unit_price === "") continue;
    const list = Number(it.unit_price), basis = it.pricing_basis || "fixed";
    if (!Number.isFinite(list) || list <= 0) continue;
    const off = basis === "fixed" ? Math.abs(l.unitPrice - list) >= 0.005 : basis === "from" ? l.unitPrice < list - 0.004 : false;
    if (off) out.push({ description: l.description, itemCode: l.itemCode, listPrice: money(list), price: l.unitPrice, basis });
  }
  return out;
}

/** Records a change in the audit log. Changes made by the office or an admin are counted as already reviewed. */
export async function recordChange(env, user, c) {
  const id = newId("ich"), mgr = isManager(user) && !user.viewAs;
  await env.DB.prepare(`INSERT INTO invoice_changes (id, invoice_id, kind, addon_invoice_id, reason, note, before_lines, after_lines, before_total, after_total, detail, user_id, user_name, reviewed_by, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, c.invoiceId, c.kind, c.addonInvoiceId || null, c.reason, c.note || null,
    c.before ? JSON.stringify(c.before) : null, c.after ? JSON.stringify(c.after) : null, c.beforeTotal ?? null, c.afterTotal ?? null,
    c.detail ? JSON.stringify(c.detail) : null, user.id || null, (user.realUser ? user.realUser.name + " as " : "") + (user.name || ""),
    mgr ? user.id : null, mgr ? nowIso() : null).run();
  return id;
}

const shape = (r) => ({
  id: r.id, invoiceId: r.invoice_id, kind: r.kind, addonInvoiceId: r.addon_invoice_id, reason: r.reason, reasonLabel: CHANGE_REASONS[r.reason] || r.reason, note: r.note || "",
  before: r.before_lines ? JSON.parse(r.before_lines) : null, after: r.after_lines ? JSON.parse(r.after_lines) : null,
  beforeTotal: r.before_total, afterTotal: r.after_total, detail: r.detail ? JSON.parse(r.detail) : null,
  userId: r.user_id, userName: r.user_name || "", at: r.created_at, reviewedAt: r.reviewed_at, reviewedBy: r.reviewed_by_name || null,
  invoiceNumber: r.invoice_number || null, addonNumber: r.addon_number || null, customerName: r.customer_name || r.contact_name || "", customerId: r.customer_id || null
});
const LIST_SQL = `SELECT x.*, i.invoice_number, i.contact_name, i.customer_id, c.name AS customer_name, a.invoice_number AS addon_number, rv.name AS reviewed_by_name
  FROM invoice_changes x LEFT JOIN invoices i ON i.id = x.invoice_id LEFT JOIN customers c ON c.id = i.customer_id
  LEFT JOIN invoices a ON a.id = x.addon_invoice_id LEFT JOIN users rv ON rv.id = x.reviewed_by`;

export async function unreviewedChanges(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM invoice_changes WHERE reviewed_at IS NULL").first().catch(() => null);
  return r ? r.n : 0;
}

// Technicians only work on invoices for today's jobs (update 71) – the same rule as opening one.
async function mayOpen(env, user, inv) {
  if (isManager(user)) return;
  const today = brisbaneToday();
  let appts = [];
  try {
    const me = await env.DB.prepare("SELECT ghl_user_id FROM users WHERE id = ?").bind(user.id).first();
    if (me?.ghl_user_id) appts = (await scheduleRange(env, today, today)).jobs.filter((j) => j.technicianId === me.ghl_user_id).map((j) => j.id);
  } catch { appts = []; }
  const subAppt = inv.submission_id ? (await env.DB.prepare("SELECT appointment_id FROM form_submissions WHERE id = ?").bind(inv.submission_id).first())?.appointment_id : null;
  const todayStart = new Date(`${today}T00:00:00+10:00`).toISOString();
  if (appts.includes(inv.appointment_id) || (subAppt && appts.includes(subAppt)) || (inv.created_by === user.id && inv.created_at >= todayStart)) return;
  throw new HttpError(403, "Technicians can only change invoices for today's jobs. Ask the office to change this one.");
}

async function paymentsOn(env, inv) {
  const local = await env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE invoice_id = ?").bind(inv.id).first().catch(() => ({ s: 0 }));
  let paidInXero = money(Number(inv.total || 0) - Number(inv.amount_due || 0));
  try { const [x] = await getInvoicesByIds(env, [inv.xero_invoice_id]); if (x) paidInXero = money(Number(x.AmountPaid || 0) + Number(x.AmountCredited || 0)); } catch { /* use Booma's figures */ }
  return { paid: inv.status === "paid" || Boolean(inv.paid_on_site_at) || paidInXero > 0.004 || Number(local?.s || 0) > 0.004, paidInXero };
}

const sameLines = (a, b) => JSON.stringify((a || []).map((l) => [l.description, Number(l.quantity), money(l.unitPrice), l.itemCode || ""])) ===
  JSON.stringify((b || []).map((l) => [l.description, Number(l.quantity), money(l.unitPrice), l.itemCode || ""]));

export function registerInvoiceChangeRoutes(router, { createInvoice, settings, loadInvoice, present }) {
  router.get("/api/invoice-change-reasons", async () => json({ success: true, reasons: Object.entries(CHANGE_REASONS).map(([id, label]) => ({ id, label })) }));

  // Can this invoice be changed in place, or does an extra go on a new invoice?
  router.get("/api/invoices/:id/changeable", async ({ env, params, user }) => {
    const inv = await loadInvoice(env, params.id);
    if (!inv) throw new HttpError(404, "Invoice not found.");
    await mayOpen(env, user, inv);
    if (inv.status === "voided" || inv.status === "pending" || !inv.xero_invoice_id) return json({ success: true, mode: "none", why: "This invoice can't be changed." });
    const p = await paymentsOn(env, inv);
    return json({ success: true, mode: p.paid ? "addon" : "change", reasons: Object.entries(CHANGE_REASONS).map(([id, label]) => ({ id, label })) });
  });

  // Change an issued invoice that has no payments: same number, new lines, in Xero and Booma.
  router.post("/api/invoices/:id/change", async ({ env, params, request, user }) => {
    const inv = await loadInvoice(env, params.id);
    if (!inv) throw new HttpError(404, "Invoice not found.");
    await mayOpen(env, user, inv);
    if (user.viewAs) throw new HttpError(403, "View as can't change invoices. Sign in as them to do that.");
    if (inv.status === "voided" || inv.status === "pending" || !inv.xero_invoice_id) throw new HttpError(400, "This invoice can't be changed.");
    const b = await readJson(request);
    const why = cleanReason(b.reason, b.note);
    if (!why) throw new HttpError(400, "Choose why the invoice is changing. It's kept with the invoice.");
    const lineItems = cleanLines(b.lineItems, inv.company_id ? 60 : 20);
    const total = money(lineItems.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
    if (total <= 0) throw new HttpError(400, "The invoice total must be more than $0.");
    const before = JSON.parse(inv.line_items || "[]");
    if (sameLines(before, lineItems)) throw new HttpError(400, "Nothing has changed on the invoice.");
    const p = await paymentsOn(env, inv);
    if (p.paid) throw new HttpError(409, "This invoice has a payment on it, so Xero won't let it be changed. Put the extra on a new invoice instead.", { paid: true });
    const items = await itemsFor(env, lineItems);
    const noAccount = applyLineAccounts(lineItems, items); // update 119
    if (b.requireAccounts && noAccount.length && (await revenueAccountsSet(env)))
      throw new HttpError(400, `Line ${noAccount[0] + 1} (“${lineItems[noAccount[0]].description}”): choose a price list item or a revenue account.`, { noAccount });
    const cfg = await settings(env);
    let x;
    try {
      x = await updateSalesInvoiceLines(env, inv.xero_invoice_id, { accountCode: cfg.salesAccount, taxType: cfg.taxType, tracking: { name: cfg.trackingCategory, option: cfg.trackingOption },
        lineItems: lineItems.map((l) => ({ ...l, xeroItemCode: l.itemCode && items.get(l.itemCode)?.xero_item_id ? l.itemCode : undefined })) });
    } catch (err) {
      if (/status for modification|has payments|paid/i.test(String(err?.message))) throw new HttpError(409, "Xero says this invoice has a payment on it, so it can't be changed. Put the extra on a new invoice instead.", { paid: true });
      throw err;
    }
    const newTotal = x.Total !== undefined ? money(x.Total) : total, due = x.AmountDue !== undefined ? money(x.AmountDue) : newTotal;
    await env.DB.prepare("UPDATE invoices SET line_items = ?, total = ?, amount_due = ?, synced_at = ? WHERE id = ?").bind(JSON.stringify(lineItems), newTotal, due, nowIso(), inv.id).run();
    await recordChange(env, user, { invoiceId: inv.id, kind: "changed", reason: why.reason, note: why.note, before, after: lineItems, beforeTotal: money(inv.total), afterTotal: newTotal,
      detail: priceDiffs(lineItems, items) });
    await logEvent(env, { submissionId: inv.submission_id || null, userId: user.id || null, type: "invoice.changed",
      detail: { invoiceId: inv.id, invoiceNumber: inv.invoice_number, from: money(inv.total), to: newTotal, reason: why.reason } }).catch(() => {});
    return json({ success: true, invoice: present(await loadInvoice(env, inv.id)) });
  });

  // The invoice is already paid (or part paid): the extra goes on a new invoice for the same customer and job.
  router.post("/api/invoices/:id/addon", async ({ env, params, request, user }) => {
    const inv = await loadInvoice(env, params.id);
    if (!inv) throw new HttpError(404, "Invoice not found.");
    await mayOpen(env, user, inv);
    if (user.viewAs) throw new HttpError(403, "View as can't make invoices. Sign in as them to do that.");
    if (inv.status === "voided" || inv.status === "pending") throw new HttpError(400, "This invoice was voided. Start a new invoice instead.");
    const b = await readJson(request);
    const why = cleanReason(b.reason, b.note);
    if (!why) throw new HttpError(400, "Choose why the extra is being added. It's kept with both invoices.");
    let customerId = inv.customer_id;
    if (!customerId && inv.submission_id) customerId = (await env.DB.prepare("SELECT customer_id FROM form_submissions WHERE id = ?").bind(inv.submission_id).first())?.customer_id || null;
    if (!customerId && !inv.company_id) throw new HttpError(400, "This invoice has no customer in Booma, so the extra can't be invoiced from here.");
    const created = await createInvoice(env, {
      customerId: inv.company_id ? undefined : customerId, companyId: inv.company_id || undefined, appointmentId: inv.appointment_id || undefined,
      billTo: inv.billing_name_id || "customer", lineItems: b.lineItems, reference: ("Extra to " + (inv.invoice_number || "") + (inv.reference ? " · " + inv.reference : "")).slice(0, 150),
      priceReason: why.reason, priceNote: why.note, skipPriceLog: true
    }, user);
    await recordChange(env, user, { invoiceId: inv.id, kind: "addon", addonInvoiceId: created.id, reason: why.reason, note: why.note, after: created.line_items, beforeTotal: money(inv.total), afterTotal: created.total });
    await logEvent(env, { submissionId: inv.submission_id || null, userId: user.id || null, type: "invoice.addon",
      detail: { invoiceId: inv.id, addonInvoiceId: created.id, addonNumber: created.invoice_number, total: created.total, reason: why.reason } }).catch(() => {});
    return json({ success: true, invoice: created });
  });

  // The audit log for one invoice (and the extra invoices made from it).
  router.get("/api/invoices/:id/changes", async ({ env, params, user }) => {
    const inv = await loadInvoice(env, params.id);
    if (!inv) throw new HttpError(404, "Invoice not found.");
    await mayOpen(env, user, inv);
    const { results } = await env.DB.prepare(LIST_SQL + " WHERE x.invoice_id = ? OR x.addon_invoice_id = ? ORDER BY x.created_at DESC").bind(inv.id, inv.id).all();
    return json({ success: true, changes: results.map(shape) });
  });

  // Every change, newest first – "Invoices changed in the field" (office and admin).
  router.get("/api/invoice-changes", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const open = url.searchParams.get("show") !== "all";
    const { results } = await env.DB.prepare(LIST_SQL + (open ? " WHERE x.reviewed_at IS NULL" : "") + " ORDER BY x.created_at DESC LIMIT 200").all();
    return json({ success: true, changes: results.map(shape), unreviewed: await unreviewedChanges(env) });
  });

  router.post("/api/invoice-changes/:id/ok", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    if (user.viewAs) throw new HttpError(403, "View as can't mark changes as checked.");
    const r = await env.DB.prepare("UPDATE invoice_changes SET reviewed_by = ?, reviewed_at = ? WHERE id = ? AND reviewed_at IS NULL").bind(user.id, nowIso(), params.id).run();
    if (!r.meta?.changes) throw new HttpError(404, "That change was already checked.");
    return json({ success: true, unreviewed: await unreviewedChanges(env) });
  });

  router.post("/api/invoice-changes/ok-all", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    if (user.viewAs) throw new HttpError(403, "View as can't mark changes as checked.");
    await env.DB.prepare("UPDATE invoice_changes SET reviewed_by = ?, reviewed_at = ? WHERE reviewed_at IS NULL").bind(user.id, nowIso()).run();
    return json({ success: true, unreviewed: 0 });
  });
}
