/* Invoices (created in Xero from a submitted report), the price list, and the Xero connection screens. */

import { numberPrefix } from "../lib/brand.js";
import { HttpError, json, html, readJson, newId, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole } from "../lib/auth.js";
import { sendConversationMessage, getContact } from "../lib/ghl.js";
import { getTemplate } from "../forms/engine.js";
import { scheduleRange } from "./schedule.js";
import { loadSubmission, logEvent, businessFromEnv, saveCustomer } from "./forms.js";
import { retryWaitingPayments } from "./payments.js";
import { jobNumber, jobNumberFor } from "../lib/jobnumbers.js";
import { invoiceEmailContact, greetFirst } from "./customers.js";
import { resolveBillTo, billingEmailContact, billToOptions } from "./billing.js";
import { companyContact } from "./companies.js";
import { getInvoicePdf } from "../lib/xero.js";
import { invoiceLink, invoicePdfAttachment, logInvoiceSend, markSentInXero, checkSendStatuses, invoiceTracking } from "../lib/invoicetrack.js"; // update 118
import { registerInvoiceChangeRoutes, priceDiffs, cleanReason, recordChange } from "./invoicechanges.js";
import { cleanCode, cleanAccount, cleanBasis, itemsFor, itemLinks, PRICING_BASES, applyLineAccounts } from "../lib/items.js";
import { revenueAccountsSet } from "./revenue.js"; // update 119
import { buildAuthorizeUrl, completeConnection, connectionStatus, disconnect, createSalesInvoice, getOnlineInvoiceUrl, getInvoicesByIds, getBrandingThemes, getTrackingCategories } from "../lib/xero.js";

const PAID_METHODS = ["Tap / card", "Cash", "Bank transfer"];
const text = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const money = (n) => Math.round(Number(n) * 100) / 100;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");

export async function settings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings").all();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]));
  return {
    termsDays: Number.isFinite(Number(s.invoice_terms_days)) ? Number(s.invoice_terms_days) : 3,
    salesAccount: s.xero_sales_account || "200",
    taxType: s.xero_tax_type || "OUTPUT",
    // Which trading business the invoices belong to in Xero.
    brandingThemeId: s.xero_branding_theme_id || "",
    brandingThemeName: s.xero_branding_theme_name || "",
    trackingCategory: s.xero_tracking_category || "",
    trackingOption: s.xero_tracking_option || "",
    // Booma's own invoice numbers. An empty prefix means "use Xero's sequence".
    invoicePrefix: s.invoice_prefix === undefined ? numberPrefix() + "-INV" : s.invoice_prefix,
    nextNumber: Number.isInteger(Number(s.invoice_next_number)) && Number(s.invoice_next_number) > 0 ? Number(s.invoice_next_number) : 1
  };
}

const formatNumber = (prefix, n) => prefix + String(n).padStart(4, "0");

/** Takes the next Booma invoice number (atomically), or null when Xero's own sequence is used. */
async function takeInvoiceNumber(env, cfg) {
  if (!cfg.invoicePrefix) return null;
  const row = await env.DB.prepare(
    `INSERT INTO app_settings (key, value) VALUES ('invoice_next_number', ?) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING value`
  ).bind(String(cfg.nextNumber + 1)).first();
  const taken = Number(row.value) - 1;
  return { number: formatNumber(cfg.invoicePrefix, taken), taken };
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function present(row) {
  if (!row) return null;
  const overdue = row.status === "awaiting_payment" && row.due_date < brisbaneToday();
  return { ...row, line_items: JSON.parse(row.line_items || "[]"), overdue, job_number: jobNumber(row.job_seq) };
}

function presentDraft(row) {
  if (!row) return null;
  let lines = []; try { lines = JSON.parse(row.line_items); } catch { /* ignore */ }
  return { id: row.id, submission_id: row.submission_id, customer_id: row.customer_id, reference: row.reference, line_items: lines, terms_days: row.terms_days, due_date: row.due_date, issued_on: row.issued_on || null, appointment_id: row.appointment_id || null, total: row.total, updated_at: row.updated_at, bill_to: row.bill_to || null,
    contact_name: row.contact_name, report_number: row.report_number, job_number: jobNumber(row.job_seq) };
}

function draftFields(b) {
  const lines = (Array.isArray(b.lineItems) ? b.lineItems : []).slice(0, 20).map((l) => {
    const q = Number(l.quantity), p = Number(l.unitPrice);
    return {
      description: text(l.description, 300),
      quantity: l.quantity === "" || l.quantity == null || !Number.isFinite(q) ? "" : q,
      unitPrice: l.unitPrice === "" || l.unitPrice == null || !Number.isFinite(p) ? "" : money(p),
      ...(cleanCode(l.itemCode) ? { itemCode: cleanCode(l.itemCode) } : {}), // update 105
      ...(cleanAccount(l.accountCode) ? { accountCode: cleanAccount(l.accountCode) } : {}) // update 119
    };
  });
  const total = money(lines.reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0));
  const termsDays = Number.isInteger(b.termsDays) && b.termsDays >= 0 && b.termsDays <= 90 ? b.termsDays : null;
  const dueDate = termsDays === null && isDate(b.dueDate) ? b.dueDate : null;
  return { lines: JSON.stringify(lines), total, termsDays, dueDate, reference: text(b.reference, 100) || null, issuedOn: isDate(b.issuedOn) ? b.issuedOn : null,
    billTo: text(b.billTo, 60) || null }; // update 74: 'customer', a billing name's id, or not chosen yet
}

const DRAFT_SELECT = `SELECT d.*, COALESCE(json_extract(s.data, '$.clientName'), c.name) AS contact_name, s.report_number,
    (SELECT jr.job_seq FROM job_records jr WHERE jr.appointment_id = COALESCE(d.appointment_id, s.appointment_id)) AS job_seq
  FROM invoice_drafts d LEFT JOIN form_submissions s ON s.id = d.submission_id LEFT JOIN customers c ON c.id = d.customer_id`;

function mayInvoice(sub, user) {
  if (sub.status !== "submitted") throw new HttpError(409, "Submit the report before invoicing it.");
  if (sub.technician_id !== user.id && !["admin", "office"].includes(user.role)) throw new HttpError(403, "Only the technician who did this job (or the office) can invoice it.");
}

async function loadCustomer(env, id) {
  const row = id ? await env.DB.prepare("SELECT id, name, phone, email, address, ghl_contact_id, xero_contact_id, site_notes FROM customers WHERE id = ?").bind(id).first() : null;
  if (!row) throw new HttpError(404, "Customer not found.");
  // Update 74: who an invoice can be billed to (their own name first). More than one option = the invoice screen asks "Bill to?".
  return { ...row, billTo: await billToOptions(env, row) };
}

const JOB_SEQ_COL = "(SELECT jr.job_seq FROM job_records jr WHERE jr.appointment_id = invoices.appointment_id) AS job_seq";
/**
 * Update 71: technicians only see invoices for today's jobs – the jobs booked to them today (HighLevel), invoices on the
 * reports for those jobs, and anything they invoiced today – and never the business's totals.
 */
async function techInvoiceScope(env, user) {
  const today = brisbaneToday();
  let appts = [];
  try {
    const me = await env.DB.prepare("SELECT ghl_user_id FROM users WHERE id = ?").bind(user.id).first();
    if (me?.ghl_user_id) appts = (await scheduleRange(env, today, today)).jobs.filter((j) => j.technicianId === me.ghl_user_id).map((j) => j.id);
  } catch { appts = []; } // HighLevel unreachable: just what they made today
  const marks = appts.map(() => "?").join(",") || "''";
  const todayUtcStart = new Date(`${today}T00:00:00+10:00`).toISOString();
  return {
    today, appts,
    invoiceWhere: `(appointment_id IN (${marks}) OR submission_id IN (SELECT id FROM form_submissions WHERE appointment_id IN (${marks})) OR (created_by = ? AND created_at >= ?))`,
    invoiceArgs: [...appts, ...appts, user.id, todayUtcStart],
    draftWhere: `(COALESCE(d.appointment_id, s.appointment_id) IN (${marks}) OR (d.updated_by = ? AND d.updated_at >= ?))`,
    draftArgs: [...appts, user.id, todayUtcStart]
  };
}

async function loadInvoice(env, id) {
  const row = await env.DB.prepare("SELECT *, " + JOB_SEQ_COL + ", (SELECT name FROM customers WHERE customers.id = invoices.customer_id) AS customer_name FROM invoices WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "Invoice not found.");
  return row;
}

function mapXeroStatus(inv) {
  if (inv.Status === "PAID") return "paid";
  if (inv.Status === "VOIDED" || inv.Status === "DELETED") return "voided";
  return "awaiting_payment";
}

async function syncFromXero(env, rows) {
  const open = rows.filter((r) => r.xero_invoice_id);
  let changed = 0;
  for (let i = 0; i < open.length; i += 40) {
    const batch = open.slice(i, i + 40);
    const xeroInvoices = await getInvoicesByIds(env, batch.map((r) => r.xero_invoice_id));
    for (const x of xeroInvoices) {
      const local = batch.find((r) => r.xero_invoice_id === x.InvoiceID);
      if (!local) continue;
      // Payments taken in Booma that aren't in Xero yet still count, so the invoice doesn't flip back to unpaid.
      const pend = await env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE invoice_id = ? AND xero_status != 'recorded'").bind(local.id).first();
      let status = mapXeroStatus(x);
      const due = Math.max(0, money((x.AmountDue !== undefined ? money(x.AmountDue) : local.amount_due) - (status === "awaiting_payment" ? pend.s : 0)));
      if (status === "awaiting_payment" && pend.s > 0 && due <= 0.004) status = "paid";
      if (status !== local.status || due !== local.amount_due) changed++;
      await env.DB.prepare("UPDATE invoices SET status = ?, amount_due = ?, total = ?, synced_at = ? WHERE id = ?")
        .bind(status, due, x.Total !== undefined ? money(x.Total) : local.total, nowIso(), local.id).run();
    }
  }
  return changed;
}

/**
 * Update 73: the hourly check. Looks up every invoice still awaiting payment in Xero, so invoices paid there (a bank
 * transfer matched in Xero's bank reconciliation, or by Xero's automatic reconciliation) show as paid in Booma without
 * anyone opening the invoice list. Also retries payments that didn't reach Xero. Does nothing if Xero isn't connected.
 */
export async function checkXeroPayments(env) {
  const x = await connectionStatus(env).catch(() => null);
  if (!x?.connected) return { skipped: "Xero isn't connected" };
  const { results } = await env.DB.prepare(
    "SELECT * FROM invoices WHERE status = 'awaiting_payment' AND archived_at IS NULL AND xero_invoice_id IS NOT NULL ORDER BY created_at DESC LIMIT 400"
  ).all();
  const changed = results.length ? await syncFromXero(env, results) : 0;
  await retryWaitingPayments(env).catch((err) => console.error("Payment retry in the hourly check failed", err?.message));
  return { checked: results.length, changed };
}

/** Creates a sales invoice in Xero and records it. Used by the invoice screen and by quotes (deposit and balance invoices). */
export async function createInvoice(env, b, user) {
  // Update 110: an invoice to a subcontract company (Company work) – no customer, the company is the Xero contact.
  const company = b.companyId ? await env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(String(b.companyId)).first() : null;
  if (b.companyId && !company) throw new HttpError(404, "Company not found.");
  const sub = !company && b.submissionId ? await loadSubmission(env, b.submissionId) : null;
  if (sub && user.id) mayInvoice(sub, user);
  else if (!company && !b.customerId) throw new HttpError(400, "Choose a customer for this invoice.");

  const lines = Array.isArray(b.lineItems) ? b.lineItems : [];
  const maxLines = company ? 60 : 20;
  if (!lines.length) throw new HttpError(400, "Add at least one line to the invoice.");
  if (lines.length > maxLines) throw new HttpError(400, `An invoice can have up to ${maxLines} lines – split it into two.`);
  const lineItems = lines.map((l, i) => {
    const description = text(l.description, 300);
    const quantity = Number(l.quantity), unitPrice = Number(l.unitPrice);
    if (!description) throw new HttpError(400, `Line ${i + 1}: add a description.`);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) throw new HttpError(400, `Line ${i + 1}: quantity must be more than 0.`);
    if (!Number.isFinite(unitPrice) || unitPrice < -1000000 || unitPrice > 1000000) throw new HttpError(400, `Line ${i + 1}: enter a price.`);
    return { description, quantity, unitPrice: money(unitPrice), ...(cleanCode(l.itemCode) ? { itemCode: cleanCode(l.itemCode) } : {}),
      ...(cleanAccount(l.accountCode) ? { accountCode: cleanAccount(l.accountCode) } : {}) }; // update 119: an account chosen on the line
  });
  const total = money(lineItems.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
  if (total <= 0) throw new HttpError(400, "The invoice total must be more than $0.");
  // Update 105: each line's item gives its sales account (and Xero item code once the item is linked to Xero). Unknown codes are dropped.
  const items = await itemsFor(env, lineItems);
  const noAccount = applyLineAccounts(lineItems, items); // update 119
  if (b.requireAccounts && noAccount.length && (await revenueAccountsSet(env))) throw new HttpError(400, noAccount.length === 1
    ? `Line ${noAccount[0] + 1} (“${lineItems[noAccount[0]].description}”): choose a price list item or a revenue account.`
    : `Lines ${noAccount.map((i) => i + 1).join(", ")}: choose a price list item or a revenue account for each.`, { noAccount });
  // Update 113: a price that differs from the price list needs a reason from a technician, and is logged for the office to check.
  // Invoices from a quote follow the quote's prices, so they aren't checked.
  const diffs = b.quoteId || company ? [] : priceDiffs(lineItems, items);
  const priceWhy = cleanReason(b.priceReason, b.priceNote);
  if (diffs.length && !priceWhy && user.role === "technician") {
    throw new HttpError(400, diffs.length === 1 ? "The price for “" + diffs[0].description + "” isn't the price-list price. Say why it's different."
      : diffs.length + " prices aren't the price-list price. Say why they're different.", { needPriceReason: true, lines: diffs });
  }

  const cfg = await settings(env);
  // Issue date: today unless another date is chosen (up to a year back or 60 days ahead).
  const today = brisbaneToday();
  const issuedOn = isDate(b.issuedOn) ? b.issuedOn : today;
  if (issuedOn < addDays(today, -366) || issuedOn > addDays(today, 60)) throw new HttpError(400, "Choose an issue date within the last year or the next 60 days.");
  const dueDate = isDate(b.dueDate) ? b.dueDate : addDays(issuedOn, cfg.termsDays);
  if (dueDate < issuedOn) throw new HttpError(400, "The due date can't be before the issue date.");

  const customerId = company ? null : sub ? sub.customer_id : b.customerId;
  const customer = customerId ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(customerId).first() : null;
  if (!company && !sub && !customer) throw new HttpError(404, "Customer not found.");
  // Update 74: who it's billed to. A customer with billing names must have a choice (nothing is assumed); an invoice from a quote
  // follows the quote (a removed name still applies there, since the customer saw it on the quote).
  const billing = company ? null : await resolveBillTo(env, customer, b.billTo, { required: !b.quoteId, allowArchived: Boolean(b.quoteId) });
  const contactName = company ? company.name : billing ? billing.name : (sub && text(sub.data.clientName, 200)) || customer?.name;
  if (!contactName) throw new HttpError(400, "This report has no customer name, so it can't be invoiced.");
  const template = sub ? getTemplate(sub.template_key) : null;
  let reference = text(b.reference, 100) || (sub ? [sub.report_number, text(sub.data.siteAddress, 60)].filter(Boolean).join(" · ") : "");
  // The job this invoice is for (update 45): it must be this customer's job, and its number goes on the Xero invoice's reference.
  const appointmentId = company ? null : text(b.appointmentId, 100) || (sub && sub.appointment_id) || null;
  if (appointmentId) {
    const jr = await env.DB.prepare("SELECT contact_id FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
    const ghl = (customer && customer.ghl_contact_id) || (sub && sub.ghl_contact_id) || null;
    if (jr && jr.contact_id && ghl && jr.contact_id !== ghl) throw new HttpError(400, "That job belongs to another customer. Choose one of this customer's jobs.");
    const no = await jobNumberFor(env, appointmentId);
    if (no && !reference.includes(no)) reference = [no, reference].filter(Boolean).join(" · ").slice(0, 150);
  }

  const id = newId("inv");
  try {
    await env.DB.prepare(
      `INSERT INTO invoices (id, submission_id, customer_id, status, contact_name, reference, issued_on, due_date, total, amount_due, line_items, created_by, quote_id, kind, appointment_id, billing_name_id, company_id)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, sub ? sub.id : null, customerId || null, contactName, reference, issuedOn, dueDate, total, total, JSON.stringify(lineItems), user.id || null, b.quoteId || null,
      ["deposit", "balance"].includes(b.kind) ? b.kind : "standard", appointmentId, billing ? billing.id : null, company ? company.id : null).run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) throw new HttpError(409, "This report already has an invoice.");
    throw err;
  }

  let xero, numbered = null;
  try {
    numbered = await takeInvoiceNumber(env, cfg);
    xero = await createSalesInvoice(env, {
      invoiceNumber: numbered?.number, brandingThemeId: cfg.brandingThemeId,
      tracking: { name: cfg.trackingCategory, option: cfg.trackingOption },
      // A business is invoiced in its business name, to its accounts email when it has one (update 62).
      // A billing name (update 74) is its own Xero contact: by its ID once known, otherwise by name – Xero uses an existing contact
      // with exactly that name, or makes one.
      contact: company ? { xeroContactId: company.xero_contact_id, name: company.name, email: company.email || company.report_email }
        : billing ? { xeroContactId: billing.xero_contact_id, name: billing.name, email: billing.accounts_email || customer?.email }
        : { xeroContactId: customer?.xero_contact_id, name: customer?.kind === "business" ? customer.name : contactName,
          email: (customer?.kind === "business" && customer.accounts_email) || (sub && text(sub.data.clientEmail, 200)) || customer?.email },
      issuedOn, dueDate, reference, accountCode: cfg.salesAccount, taxType: cfg.taxType, idempotencyKey: id,
      lineItems: lineItems.map((l) => ({ ...l, xeroItemCode: l.itemCode && items.get(l.itemCode)?.xero_item_id ? l.itemCode : undefined }))
    });
  } catch (err) {
    await env.DB.prepare("DELETE FROM invoices WHERE id = ? AND status = 'pending'").bind(id).run();
    // Hand the number back if nobody has taken the next one, so failed attempts don't leave gaps.
    if (numbered && /unique|already exists/i.test(String(err?.message))) {
      // That number is already in Xero: keep it skipped so the next attempt moves on.
      throw new HttpError(409, `Invoice number ${numbered.number} is already used in Xero. Try again and Booma will use the next number.`);
    }
    if (numbered) await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = 'invoice_next_number' AND value = ?").bind(String(numbered.taken), String(numbered.taken + 1)).run();
    throw err;
  }

  let onlineUrl = null;
  try { onlineUrl = await getOnlineInvoiceUrl(env, xero.InvoiceID); } catch (err) { console.error("Online invoice link failed", String(err?.message || err)); }

  const stmts = [
    env.DB.prepare(
      `UPDATE invoices SET status = ?, xero_invoice_id = ?, invoice_number = ?, total = ?, amount_due = ?, online_url = ?, synced_at = ? WHERE id = ?`
    ).bind(mapXeroStatus(xero), xero.InvoiceID, xero.InvoiceNumber || null, xero.Total !== undefined ? money(xero.Total) : total,
      xero.AmountDue !== undefined ? money(xero.AmountDue) : total, onlineUrl, nowIso(), id)
  ];
  if (company) {
    if (!company.xero_contact_id && xero.Contact?.ContactID) stmts.push(env.DB.prepare("UPDATE companies SET xero_contact_id = ? WHERE id = ?").bind(xero.Contact.ContactID, company.id));
    // The reports (and their jobs) on this invoice: linked, so they leave Company work (update 110).
    for (const sid of [...new Set((b.linkSubmissions || []).map(String))]) {
      const r = await env.DB.prepare("SELECT appointment_id FROM form_submissions WHERE id = ? AND company_id = ?").bind(sid, company.id).first();
      if (r) stmts.push(env.DB.prepare("INSERT INTO invoice_links (invoice_id, submission_id, appointment_id, linked_by) VALUES (?, ?, ?, ?)").bind(id, sid, r.appointment_id || null, user.id || null));
    }
  } else if (billing) {
    if (!billing.xero_contact_id && xero.Contact?.ContactID) stmts.push(env.DB.prepare("UPDATE billing_names SET xero_contact_id = ? WHERE id = ?").bind(xero.Contact.ContactID, billing.id));
  } else if (customer && !customer.xero_contact_id && xero.Contact?.ContactID) {
    stmts.push(env.DB.prepare("UPDATE customers SET xero_contact_id = ? WHERE id = ?").bind(xero.Contact.ContactID, customer.id));
  }
  if (sub) stmts.push(env.DB.prepare("DELETE FROM invoice_drafts WHERE submission_id = ?").bind(sub.id));
  else if (b.draftId) stmts.push(env.DB.prepare("DELETE FROM invoice_drafts WHERE id = ? AND submission_id IS NULL").bind(String(b.draftId)));
  if (b.quoteId && b.kind === "deposit") stmts.push(env.DB.prepare("UPDATE quotes SET deposit_invoice_id = ?, updated_at = ? WHERE id = ?").bind(id, nowIso(), b.quoteId));
  if (b.quoteId && b.kind === "balance") stmts.push(env.DB.prepare("UPDATE quotes SET final_invoice_id = ?, status = 'invoiced', updated_at = ? WHERE id = ?").bind(id, nowIso(), b.quoteId));
  await env.DB.batch(stmts);
  await logEvent(env, { submissionId: sub ? sub.id : null, userId: user.id || null, type: "invoice.created", detail: { invoiceNumber: xero.InvoiceNumber, total, form: template?.shortTitle, invoiceId: id, customerId: customerId || null } });
  if (diffs.length && !b.skipPriceLog) {
    await recordChange(env, user, { invoiceId: id, kind: "price", reason: priceWhy ? priceWhy.reason : "other", note: priceWhy ? priceWhy.note : "Set by " + (user.role === "admin" ? "an admin" : "the office"),
      after: lineItems, afterTotal: total, detail: diffs }).catch((err) => console.error("Price change not logged", String(err?.message || err)));
  }
  return present(await loadInvoice(env, id));
}

/** Update 110: a company invoice is emailed to the company (its HighLevel contact, tagged booma-partner); texts aren't sent. */
async function sendCompanyInvoice(env, inv, { method, reminder, origin }, user) {
  if (method !== "email") throw new HttpError(400, "Invoices to a company are sent by email.");
  const c = await env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(inv.company_id).first();
  if (!c) throw new HttpError(404, "Company not found.");
  // Update 118: Booma's invoice page (pay by card, PDF, tracked) – Xero's online invoice only if card payments are off.
  const { link, kind: linkKind } = await invoiceLink(env, inv, { origin, userId: user.id });
  if (!link) throw new HttpError(502, "Xero didn't provide a payment link for this invoice. Send it from Xero instead.");
  const business = businessFromEnv(env), dueText = inv.due_date.split("-").reverse().join("/");
  const msg = await renderMessage(env, reminder ? "invoice.reminder" : "invoice.sent", { "first name": "there", name: c.name, business: business.name, phone: business.phone, link,
    "invoice number": inv.invoice_number || "your invoice", amount: "$" + Number(inv.amount_due).toFixed(2), "due date": dueText,
    "due text": (inv.due_date < brisbaneToday() ? "was due " : "is due ") + dueText }, { button: { href: link, label: "View and pay invoice" } });
  let sent;
  const attachments = await invoicePdfAttachment(env, inv, { origin, userId: user.id }); // the Xero PDF, attached
  try { sent = await sendConversationMessage(env, { contactId: await companyContact(env, c), type: "Email", subject: msg.subject, attachments, html: msg.html + `<p>Kind regards,<br>${escapeHtml(business.name)}</p>` }); }
  catch (err) { await logInvoiceSend(env, { invoiceId: inv.id, kind: reminder ? "reminder" : "invoice", method: "email", linkKind, userId: user.id, error: err?.message || err }); throw err; }
  await logInvoiceSend(env, { invoiceId: inv.id, kind: reminder ? "reminder" : "invoice", method: "email", linkKind, userId: user.id, result: sent });
  await markSentInXero(env, inv);
  if (reminder) await env.DB.prepare("UPDATE invoices SET reminded_at = ?, reminder_count = reminder_count + 1 WHERE id = ?").bind(nowIso(), inv.id).run();
  else await env.DB.prepare("UPDATE invoices SET sent_at = ? WHERE id = ?").bind(nowIso(), inv.id).run();
  await logEvent(env, { submissionId: null, userId: user.id, type: reminder ? "invoice.reminder" : "invoice.sent", detail: { method: "email", invoiceNumber: inv.invoice_number, companyId: c.id } });
  return { success: true, ...(reminder ? { reminder: true } : {}) };
}

export function registerInvoiceRoutes(router) {
  registerInvoiceChangeRoutes(router, { createInvoice, settings, loadInvoice, present }); // update 113
  // ---------- Xero connection ----------

  router.get("/api/xero/status", async ({ env }) => json({ success: true, xero: await connectionStatus(env) }));

  router.get("/xero/connect", async ({ env, url, user }) => {
    requireRole(user, "admin");
    return new Response(null, { status: 302, headers: { Location: await buildAuthorizeUrl(env, url.origin, user.id) } });
  });

  router.get("/xero/callback", async ({ env, url, user }) => {
    requireRole(user, "admin");
    if (url.searchParams.get("error")) {
      return html(`<p style="font-family:Arial;padding:24px">Xero connection was cancelled. <a href="/forms/#/settings/invoicing">Back to Settings</a></p>`, 400);
    }
    await completeConnection(env, url.origin, { code: url.searchParams.get("code") || "", state: url.searchParams.get("state"), userId: user.id });
    try { await retryWaitingPayments(env); } catch (err) { console.error("Payment retry after reconnect failed", err?.message); }
    return new Response(null, { status: 302, headers: { Location: "/forms/#/settings/invoicing" } });
  });

  router.post("/api/xero/disconnect", async ({ env, user }) => {
    requireRole(user, "admin");
    await disconnect(env);
    return json({ success: true });
  });

  // ---------- Settings ----------

  router.get("/api/invoicing/defaults", async ({ env }) => {
    const s = await settings(env);
    return json({ success: true, termsDays: s.termsDays, pricesIncludeGst: s.taxType !== "NONE", paidMethods: ["Cash", "Bank transfer"], business: businessFromEnv(env),
      nextInvoiceNumber: s.invoicePrefix ? formatNumber(s.invoicePrefix, s.nextNumber) : null, template: s.brandingThemeName || null });
  });

  router.get("/api/settings/invoicing", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, settings: await settings(env), xero: await connectionStatus(env) });
  });

  // Invoice templates and tracking options, read live from Xero for the dropdowns.
  router.get("/api/settings/invoicing/xero-options", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const x = await connectionStatus(env);
    if (!x.connected) return json({ success: true, available: false, reason: "not_connected" });
    if (!x.scopes.includes("accounting.settings")) return json({ success: true, available: false, reason: "reconnect" });
    try {
      const [themes, tracking] = await Promise.all([getBrandingThemes(env), getTrackingCategories(env)]);
      return json({ success: true, available: true, themes, tracking });
    } catch (err) {
      return json({ success: true, available: false, reason: "error", message: String(err?.message || err) });
    }
  });

  router.put("/api/settings/invoicing", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const days = Number(b.termsDays);
    if (!Number.isInteger(days) || days < 0 || days > 90) throw new HttpError(400, "Payment terms must be between 0 and 90 days.");
    const account = text(String(b.salesAccount ?? ""), 10);
    if (!/^[A-Za-z0-9.\-]{1,10}$/.test(account)) throw new HttpError(400, "Enter the Xero sales account code (for example 200).");
    const tax = b.taxType === "NONE" ? "NONE" : "OUTPUT";
    const put = (k, v) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, String(v));
    const stmts = [put("invoice_terms_days", days), put("xero_sales_account", account), put("xero_tax_type", tax)];
    if (b.brandingThemeId !== undefined) {
      const id = text(String(b.brandingThemeId || ""), 60);
      if (id && !/^[0-9a-fA-F-]{36}$/.test(id)) throw new HttpError(400, "Choose an invoice template from the list.");
      stmts.push(put("xero_branding_theme_id", id), put("xero_branding_theme_name", id ? text(String(b.brandingThemeName || ""), 100) : ""));
    }
    if (b.trackingCategory !== undefined) {
      const cat = text(String(b.trackingCategory || ""), 100), opt = text(String(b.trackingOption || ""), 100);
      stmts.push(put("xero_tracking_category", cat && opt ? cat : ""), put("xero_tracking_option", cat && opt ? opt : ""));
    }
    if (b.invoicePrefix !== undefined) {
      const prefix = text(String(b.invoicePrefix || ""), 12);
      if (prefix && !/^[A-Za-z0-9\-\/]{1,12}$/.test(prefix)) throw new HttpError(400, "The invoice prefix can use letters, numbers and dashes only (for example " + numberPrefix() + "-INV).");
      stmts.push(put("invoice_prefix", prefix));
    }
    if (b.nextNumber !== undefined) {
      const n = Number(b.nextNumber);
      if (!Number.isInteger(n) || n < 1 || n > 9999999) throw new HttpError(400, "The next invoice number must be a whole number, 1 or more.");
      stmts.push(put("invoice_next_number", n));
    }
    await env.DB.batch(stmts);
    return json({ success: true });
  });

  // ---------- Price list ----------

  router.get("/api/services", async ({ env }) => {
    const { results } = await env.DB.prepare("SELECT id, name, description, unit_price, item_code, pricing_basis FROM services WHERE active = 1 ORDER BY sort_order, name").all();
    return json({ success: true, services: results, links: await itemLinks(env), bases: PRICING_BASES }); // update 105: codes, basis, item links
  });

  router.get("/api/settings/services", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare("SELECT * FROM services ORDER BY active DESC, sort_order, name").all();
    return json({ success: true, services: results });
  });

  async function saveService(env, id, b, isNew) {
    const name = text(b.name, 120);
    if (!name) throw new HttpError(400, "Give the item a name.");
    const price = b.unit_price === "" || b.unit_price == null ? null : Number(b.unit_price);
    if (price !== null && (!Number.isFinite(price) || price < 0 || price > 1000000)) throw new HttpError(400, "Price must be a number.");
    // Update 105: item code (unique), sales account, pricing basis, division.
    const code = b.item_code === undefined ? undefined : cleanCode(b.item_code);
    if (b.item_code && !code) throw new HttpError(400, "Item codes use letters, numbers and dashes (e.g. BPC-TI).");
    if (code) { const dup = await env.DB.prepare("SELECT name FROM services WHERE item_code = ? AND id != ?").bind(code, id).first(); if (dup) throw new HttpError(409, `${code} is already used by “${dup.name}”.`); }
    const acct = b.sales_account === undefined ? undefined : cleanAccount(b.sales_account);
    if (b.sales_account && !acct) throw new HttpError(400, "The sales account should be a Xero account code, e.g. 1002.");
    const basis = b.pricing_basis === undefined ? undefined : cleanBasis(b.pricing_basis);
    const vals = [name, text(b.description, 300) || null, price === null ? null : money(price), b.active === false || b.active === 0 ? 0 : 1,
      Number.isFinite(Number(b.sort_order)) && b.sort_order !== "" && b.sort_order != null ? Number(b.sort_order) : 100];
    if (isNew) await env.DB.prepare("INSERT INTO services (name, description, unit_price, active, sort_order, id) VALUES (?, ?, ?, ?, ?, ?)").bind(...vals, id).run();
    else await env.DB.prepare("UPDATE services SET name = ?, description = ?, unit_price = ?, active = ?, sort_order = ? WHERE id = ?").bind(...vals, id).run();
    if (code !== undefined) await env.DB.prepare("UPDATE services SET item_code = ? WHERE id = ?").bind(code || null, id).run();
    if (acct !== undefined) await env.DB.prepare("UPDATE services SET sales_account = ? WHERE id = ?").bind(acct || null, id).run();
    if (basis !== undefined) await env.DB.prepare("UPDATE services SET pricing_basis = ? WHERE id = ?").bind(basis || null, id).run();
    if (b.division !== undefined) await env.DB.prepare("UPDATE services SET division = ? WHERE id = ?").bind(text(b.division, 80) || null, id).run();
  }
  router.post("/api/settings/services", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    await saveService(env, newId("svc"), await readJson(request), true);
    return json({ success: true }, 201);
  });
  router.put("/api/settings/services/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    await saveService(env, params.id, await readJson(request), false);
    return json({ success: true });
  });

  // ---------- Invoices ----------

  router.get("/api/invoices", async ({ env, url, user }) => {
    if (user.role === "technician") {
      // Update 71: today's jobs only, no totals.
      const sc = await techInvoiceScope(env, user);
      const { results } = await env.DB.prepare(`SELECT *, ${JOB_SEQ_COL} FROM invoices WHERE status != 'pending' AND archived_at IS NULL AND ${sc.invoiceWhere} ORDER BY created_at DESC LIMIT 50`).bind(...sc.invoiceArgs).all();
      const drafts = await env.DB.prepare(DRAFT_SELECT + ` WHERE ${sc.draftWhere} ORDER BY d.updated_at DESC LIMIT 50`).bind(...sc.draftArgs).all();
      return json({ success: true, todayOnly: true, date: sc.today, invoices: results.map(present), drafts: drafts.results.map(presentDraft), totals: null });
    }
    const filter = url.searchParams.get("status") || "all";
    const today = brisbaneToday();
    const where = {
      all: "status != 'pending'",
      awaiting: "status = 'awaiting_payment'",
      overdue: "status = 'awaiting_payment' AND due_date < ?",
      paid: "status = 'paid'",
      archived: "archived_at IS NOT NULL",
      // Update 118: sent 3+ days ago and never opened; or the last text/email didn't get through.
      unviewed: "status = 'awaiting_payment' AND sent_at IS NOT NULL AND sent_at < ? AND COALESCE(view_count, 0) = 0",
      undelivered: "status = 'awaiting_payment' AND last_send_status IN ('failed', 'not_sent')"
    }[filter] || "status != 'pending'";
    // Update 119: the invoice's own report number and how many other reports/jobs are linked to it, for the "Job / report" column.
    const stmt = env.DB.prepare(`SELECT *, ${JOB_SEQ_COL}, (SELECT fs.report_number FROM form_submissions fs WHERE fs.id = invoices.submission_id) AS report_number,
      (SELECT COUNT(*) FROM invoice_links il WHERE il.invoice_id = invoices.id) AS link_count FROM invoices WHERE ${where}${filter === "archived" ? "" : " AND archived_at IS NULL"} ORDER BY created_at DESC LIMIT 100`);
    const { results } = await (filter === "overdue" ? stmt.bind(today) : filter === "unviewed" ? stmt.bind(new Date(Date.now() - 3 * 864e5).toISOString()) : stmt).all();
    const totals = await env.DB.prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'awaiting_payment' THEN amount_due END), 0) AS owing,
              COALESCE(SUM(CASE WHEN status = 'awaiting_payment' AND due_date < ? THEN amount_due END), 0) AS overdue,
              COUNT(CASE WHEN status = 'awaiting_payment' AND due_date < ? THEN 1 END) AS overdue_count
         FROM invoices`
    ).bind(today, today).first();
    const drafts = await env.DB.prepare(DRAFT_SELECT + " ORDER BY d.updated_at DESC LIMIT 100").all();
    return json({ success: true, invoices: filter === "drafts" ? [] : results.map(present), drafts: drafts.results.map(presentDraft), totals });
  });

  router.post("/api/invoices/refresh", async ({ env }) => {
    const { results } = await env.DB.prepare(
      "SELECT * FROM invoices WHERE status = 'awaiting_payment' AND xero_invoice_id IS NOT NULL ORDER BY created_at DESC LIMIT 200"
    ).all();
    return json({ success: true, checked: results.length, changed: await syncFromXero(env, results) });
  });

  router.get("/api/submissions/:id/invoice", async ({ env, params }) => {
    const row = await env.DB.prepare("SELECT *, " + JOB_SEQ_COL + " FROM invoices WHERE submission_id = ? AND status NOT IN ('voided','pending') ORDER BY created_at DESC LIMIT 1")
      .bind(params.id).first();
    const draft = row ? null : await env.DB.prepare("SELECT * FROM invoice_drafts WHERE submission_id = ?").bind(params.id).first();
    const sc = row ? null : await env.DB.prepare("SELECT c.id, c.name FROM form_submissions s JOIN customers c ON c.id = s.customer_id WHERE s.id = ?").bind(params.id).first();
    return json({ success: true, invoice: present(row), draft: presentDraft(draft ? await env.DB.prepare(DRAFT_SELECT + " WHERE d.id = ?").bind(draft.id).first() : null),
      billTo: sc ? await billToOptions(env, sc) : [] });
  });

  // ---------- Invoices without a report ----------

  router.post("/api/invoicing/customers", async ({ env, request }) => {
    const b = await readJson(request);
    if (!b.ghlContactId) throw new HttpError(400, "Choose a customer.");
    const customer = await getContact(env, b.ghlContactId);
    const shown = b.contact && typeof b.contact === "object" ? b.contact : {};
    for (const key of ["name", "phone", "email", "address"]) {
      const v = typeof shown[key] === "string" ? shown[key].trim().slice(0, 300) : "";
      if (!customer[key] && v) customer[key] = v;
    }
    if (!customer.name) throw new HttpError(400, "That contact has no name in HighLevel, so it can't be invoiced.");
    const id = await saveCustomer(env, customer);
    return json({ success: true, customer: await loadCustomer(env, id) });
  });

  router.get("/api/invoicing/customers/:id", async ({ env, params }) => json({ success: true, customer: await loadCustomer(env, params.id) }));

  router.get("/api/invoice-drafts/:id", async ({ env, params }) => {
    const row = await env.DB.prepare(DRAFT_SELECT + " WHERE d.id = ?").bind(params.id).first();
    if (!row) throw new HttpError(404, "That draft no longer exists.");
    return json({ success: true, draft: presentDraft(row), customer: row.customer_id ? await loadCustomer(env, row.customer_id) : null });
  });

  router.post("/api/invoice-drafts", async ({ env, request, user }) => {
    const b = await readJson(request);
    const customer = await loadCustomer(env, b.customerId);
    const f = draftFields(b), id = newId("dr");
    await env.DB.prepare("INSERT INTO invoice_drafts (id, customer_id, reference, line_items, terms_days, due_date, issued_on, total, updated_by, updated_at, appointment_id, bill_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, customer.id, f.reference, f.lines, f.termsDays, f.dueDate, f.issuedOn, f.total, user.id, nowIso(), text(b.appointmentId, 100) || null, f.billTo).run();
    return json({ success: true, draft: presentDraft(await env.DB.prepare(DRAFT_SELECT + " WHERE d.id = ?").bind(id).first()) }, 201);
  });

  router.put("/api/invoice-drafts/:id", async ({ env, request, params, user }) => {
    const b = await readJson(request), f = draftFields(b);
    const res = await env.DB.prepare("UPDATE invoice_drafts SET reference = ?, line_items = ?, terms_days = ?, due_date = ?, issued_on = ?, total = ?, updated_by = ?, updated_at = ?, appointment_id = ?, bill_to = ? WHERE id = ? AND submission_id IS NULL")
      .bind(f.reference, f.lines, f.termsDays, f.dueDate, f.issuedOn, f.total, user.id, nowIso(), text(b.appointmentId, 100) || null, f.billTo, params.id).run();
    if (!res.meta.changes) throw new HttpError(404, "That draft no longer exists.");
    return json({ success: true, draft: presentDraft(await env.DB.prepare(DRAFT_SELECT + " WHERE d.id = ?").bind(params.id).first()) });
  });

  router.delete("/api/invoice-drafts/:id", async ({ env, params }) => {
    await env.DB.prepare("DELETE FROM invoice_drafts WHERE id = ? AND submission_id IS NULL").bind(params.id).run();
    return json({ success: true });
  });

  // Drafts live in Booma only. Nothing goes to Xero until the invoice is created.
  router.put("/api/submissions/:id/invoice-draft", async ({ env, request, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    mayInvoice(sub, user);
    const existing = await env.DB.prepare("SELECT id FROM invoices WHERE submission_id = ? AND status != 'voided'").bind(sub.id).first();
    if (existing) throw new HttpError(409, "This report already has an invoice.");
    const b = await readJson(request), f = draftFields(b);
    await env.DB.prepare(
      `INSERT INTO invoice_drafts (id, submission_id, line_items, terms_days, due_date, issued_on, total, updated_by, updated_at, appointment_id, bill_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(submission_id) DO UPDATE SET line_items = excluded.line_items, terms_days = excluded.terms_days, due_date = excluded.due_date,
         issued_on = excluded.issued_on, total = excluded.total, updated_by = excluded.updated_by, updated_at = excluded.updated_at, appointment_id = excluded.appointment_id, bill_to = excluded.bill_to`
    ).bind(newId("dr"), sub.id, f.lines, f.termsDays, f.dueDate, f.issuedOn, f.total, user.id, nowIso(), text(b.appointmentId, 100) || null, f.billTo).run();
    return json({ success: true, draft: presentDraft(await env.DB.prepare(DRAFT_SELECT + " WHERE d.submission_id = ?").bind(sub.id).first()) });
  });

  router.delete("/api/submissions/:id/invoice-draft", async ({ env, params, user }) => {
    mayInvoice(await loadSubmission(env, params.id), user);
    await env.DB.prepare("DELETE FROM invoice_drafts WHERE submission_id = ?").bind(params.id).run();
    return json({ success: true });
  });

  router.get("/api/invoices/:id", async ({ env, params, user }) => {
    if (user.role === "technician") { // update 71: only invoices for today's jobs
      const sc = await techInvoiceScope(env, user);
      const ok = await env.DB.prepare(`SELECT 1 AS x FROM invoices WHERE id = ? AND ${sc.invoiceWhere}`).bind(params.id, ...sc.invoiceArgs).first();
      if (!ok) throw new HttpError(403, "Technicians can only open invoices for today's jobs.");
    }
    return json({ success: true, invoice: present(await loadInvoice(env, params.id)) });
  });

  // Update 75: the invoice as a PDF to print or save – Xero's own PDF, so it's exactly what the customer gets.
  // Same access as opening the invoice (technicians: today's jobs only).
  router.get("/api/invoices/:id/pdf", async ({ env, params, user }) => {
    if (user.role === "technician") {
      const sc = await techInvoiceScope(env, user);
      const ok = await env.DB.prepare(`SELECT 1 AS x FROM invoices WHERE id = ? AND ${sc.invoiceWhere}`).bind(params.id, ...sc.invoiceArgs).first();
      if (!ok) throw new HttpError(403, "Technicians can only open invoices for today's jobs.");
    }
    const inv = await loadInvoice(env, params.id);
    if (!inv.xero_invoice_id || inv.status === "pending") throw new HttpError(409, "This invoice isn't in Xero yet, so there's no PDF to print.");
    const pdf = await getInvoicePdf(env, inv.xero_invoice_id);
    const name = (inv.invoice_number || "Invoice").replace(/[^A-Za-z0-9-]/g, "") + ".pdf";
    return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" } });
  });

  router.post("/api/invoices", async ({ env, request, user }) => {
    const b = await readJson(request);
    if (b.quoteId) {
      const q = await env.DB.prepare("SELECT customer_id, status, bill_to FROM quotes WHERE id = ?").bind(String(b.quoteId)).first();
      if (!q || q.customer_id !== b.customerId) throw new HttpError(400, "That quote doesn't belong to this customer.");
      if (q.status !== "accepted") throw new HttpError(409, "Only an accepted quote can be invoiced.");
      b.kind = "balance";
      b.billTo = q.bill_to || "customer"; // the final invoice goes to whoever the quote was for (update 74)
    } else { delete b.kind; }
    return json({ success: true, invoice: await createInvoice(env, b, user) }, 201);
  });

  // ---- Update 93: link (or unlink) an invoice and a job at any time. Booma's link only – the Xero invoice isn't changed. ----
  router.put("/api/invoices/:id/job", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const inv = await loadInvoice(env, params.id);
    if (inv.status === "voided") throw new HttpError(409, "That invoice is voided.");
    const b = await readJson(request);
    const appt = b.appointmentId ? String(b.appointmentId).slice(0, 100) : null;
    if (appt) {
      const cust = inv.customer_id ? await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(inv.customer_id).first() : null;
      const jr = await env.DB.prepare("SELECT contact_id FROM job_records WHERE appointment_id = ?").bind(appt).first();
      const jobContact = jr ? jr.contact_id : b.contactId ? String(b.contactId) : null;
      if (!jobContact) throw new HttpError(400, "That job wasn't found.");
      if (cust && cust.ghl_contact_id && jobContact !== cust.ghl_contact_id) throw new HttpError(409, "That job is for a different customer.");
    }
    await env.DB.prepare("UPDATE invoices SET appointment_id = ?, job_linked_by = ?, job_linked_at = ? WHERE id = ?").bind(appt, user.id, nowIso(), inv.id).run();
    const after = present(await loadInvoice(env, inv.id));
    return json({ success: true, invoice: after, message: appt ? "Linked to job " + (after.job_number || "") : "No longer linked to a job" });
  });
  // A job's customer: their invoices not linked to any job yet (newest first), to link from the job window.
  router.get("/api/schedule/:id/linkable-invoices", async ({ env, params, url, user }) => {
    requireRole(user, "admin", "office");
    const contactId = String(url.searchParams.get("contactId") || "");
    const c = contactId ? await env.DB.prepare("SELECT id FROM customers WHERE ghl_contact_id = ?").bind(contactId).first() : null;
    if (!c) return json({ success: true, invoices: [] });
    const { results } = await env.DB.prepare(
      `SELECT i.id, i.invoice_number, i.status, i.total, i.amount_due, i.issued_on, i.reference, i.kind FROM invoices i
        WHERE i.customer_id = ? AND i.status NOT IN ('voided','pending') AND i.archived_at IS NULL
          AND (i.appointment_id IS NULL OR i.appointment_id = '')
          AND (i.submission_id IS NULL OR NOT EXISTS (SELECT 1 FROM form_submissions s WHERE s.id = i.submission_id AND s.appointment_id IS NOT NULL AND s.appointment_id != ?))
        ORDER BY i.issued_on DESC, i.created_at DESC LIMIT 30`).bind(c.id, params.id).all();
    return json({ success: true, invoices: results });
  });

  router.post("/api/invoices/:id/send", async ({ env, request, params, user, url }) => {
    const inv = await loadInvoice(env, params.id);
    if (inv.status === "voided" || inv.status === "pending") throw new HttpError(409, "This invoice can't be sent.");
    const { method, reminder } = await readJson(request);
    if (!["email", "sms"].includes(method)) throw new HttpError(400, "Choose email or SMS.");
    if (reminder && inv.status !== "awaiting_payment") throw new HttpError(409, "Only an unpaid invoice needs a reminder.");
    if (inv.company_id) return json(await sendCompanyInvoice(env, inv, { method, reminder, origin: url.origin }, user)); // update 110
    const customer = inv.customer_id ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(inv.customer_id).first() : null;
    if (!customer?.ghl_contact_id) throw new HttpError(400, "This invoice isn't linked to a HighLevel contact, so it can't be sent from here. Send it from Xero instead.");
    // Update 118: Booma's invoice page (pay by card, PDF, tracked) – Xero's online invoice only if card payments are off.
    const { link, kind: linkKind } = await invoiceLink(env, inv, { origin: url.origin, userId: user.id });
    if (!link) throw new HttpError(502, "Xero didn't provide a payment link for this invoice. Send it from Xero instead.");
    const business = businessFromEnv(env);
    // Update 74: billed to one of the customer's other businesses – emails go to that business's accounts email if it has one
    // ("Hi there"); texts still go to the customer, greeted by their own first name.
    const billing = inv.billing_name_id ? await env.DB.prepare("SELECT * FROM billing_names WHERE id = ?").bind(inv.billing_name_id).first() : null;
    let billingContact = null;
    if (billing && method === "email") { try { billingContact = await billingEmailContact(env, customer, billing); } catch (err) { console.error("Billing name email contact failed – using the customer's", String(err?.message || err)); } }
    const first = billing ? (billingContact ? "there" : greetFirst(customer, customer.name, false)) : greetFirst(customer, inv.contact_name, method === "email");
    const amount = "$" + Number(inv.amount_due).toFixed(2);
    const label = inv.invoice_number || "your invoice";
    const dueText = inv.due_date.split("-").reverse().join("/"), overdue = inv.due_date < brisbaneToday();
    // Wording: Settings › Message templates › "Invoice sent" / "Payment reminder" (update 63)
    const key = reminder ? "invoice.reminder" : "invoice.sent";
    const msg = await renderMessage(env, key, { "first name": first, name: inv.contact_name || "", business: business.name, phone: business.phone, link,
      "invoice number": label, amount, "due date": dueText, "due text": (overdue ? "was due " : "is due ") + dueText }, { button: { href: link, label: "View and pay invoice" } });
    let sent;
    try {
      if (method === "email") {
        const attachments = await invoicePdfAttachment(env, inv, { origin: url.origin, userId: user.id }); // the Xero PDF, attached
        sent = await sendConversationMessage(env, { contactId: billingContact || (billing ? customer.ghl_contact_id : await invoiceEmailContact(env, customer)), type: "Email", subject: msg.subject, attachments,
          html: msg.html + `<p>Kind regards,<br>${escapeHtml(business.name)}</p>` });
      } else {
        sent = await sendConversationMessage(env, { contactId: customer.ghl_contact_id, type: "SMS", message: msg.sms });
      }
    } catch (err) { // update 118: a failed send is on the invoice's record too
      await logInvoiceSend(env, { invoiceId: inv.id, kind: reminder ? "reminder" : "invoice", method, linkKind, userId: user.id, error: err?.message || err });
      throw err;
    }
    await logInvoiceSend(env, { invoiceId: inv.id, kind: reminder ? "reminder" : "invoice", method, linkKind, userId: user.id, result: sent });
    await markSentInXero(env, inv);
    if (reminder) {
      await env.DB.prepare("UPDATE invoices SET reminded_at = ?, reminder_count = reminder_count + 1 WHERE id = ?").bind(nowIso(), inv.id).run();
      await logEvent(env, { submissionId: inv.submission_id, userId: user.id, type: "invoice.reminder", detail: { method, invoiceNumber: inv.invoice_number } });
      return json({ success: true, reminder: true });
    }
    await env.DB.prepare("UPDATE invoices SET sent_at = ? WHERE id = ?").bind(nowIso(), inv.id).run();
    await logEvent(env, { submissionId: inv.submission_id, userId: user.id, type: "invoice.sent", detail: { method, invoiceNumber: inv.invoice_number } });
    return json({ success: true });
  });

  // Update 118: how the invoice got to the customer – each SMS/email, delivered or not, and when they opened it.
  router.get("/api/invoices/:id/tracking", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const inv = await loadInvoice(env, params.id);
    try { await checkSendStatuses(env, { invoiceId: inv.id, limit: 5 }); } catch (err) { console.error("Status check failed", String(err?.message || err)); }
    return json({ success: true, ...(await invoiceTracking(env, inv.id)) });
  });

  // Records that the customer paid on the spot. This is a note in Booma only: the invoice is
  // marked paid in Xero when you reconcile the payment there, and Booma picks that up on refresh.
  router.post("/api/invoices/:id/paid-on-site", async ({ env, request, params, user }) => {
    const inv = await loadInvoice(env, params.id);
    if (inv.status !== "awaiting_payment") throw new HttpError(409, "This invoice isn't awaiting payment.");
    const { method } = await readJson(request);
    if (method !== null && !PAID_METHODS.includes(method)) throw new HttpError(400, "Choose how it was paid.");
    await env.DB.prepare("UPDATE invoices SET paid_on_site_method = ?, paid_on_site_at = ? WHERE id = ?")
      .bind(method, method ? nowIso() : null, inv.id).run();
    if (method) await logEvent(env, { submissionId: inv.submission_id, userId: user.id, type: "invoice.paid_on_site", detail: { method, invoiceNumber: inv.invoice_number } });
    return json({ success: true, invoice: present(await loadInvoice(env, inv.id)) });
  });
}
