/*
 * Xero connection (OAuth 2.0, standard web app).
 *
 * Permissions requested: offline_access (stay connected), accounting.invoices and accounting.payments
 * (Booma creates SALES invoices, Type ACCREC, and records payments on them) and accounting.settings.read.
 * Update 117: two READ-ONLY permissions for the Finance agent - accounting.banktransactions.read
 * (spend money) and accounting.reports.profitandloss.read (the Profit and Loss report). The Finance
 * agent only ever reads (see financeRead below); it never creates, changes, pays or reconciles anything.
 * If Xero ever requires more to create invoices for new customers, set the XERO_SCOPES
 * variable (e.g. "offline_access accounting.invoices accounting.contacts") and reconnect.
 */

import { HttpError } from "./http.js";

const AUTH_URL = "https://login.xero.com/identity/connect/authorize";
const TOKEN_URL = "https://identity.xero.com/connect/token";
const API = "https://api.xero.com/api.xro/2.0";
const PAYROLL_API = "https://api.xero.com/payroll.xro/1.0"; // update 84: Payroll AU
export const PAYROLL_SCOPES = "payroll.employees payroll.timesheets payroll.payruns payroll.settings.read";
/** Update 117: read-only permissions the Finance agent uses. Asked for on every (re)connect. */
export const FINANCE_READ_SCOPES = ["accounting.banktransactions.read", "accounting.reports.profitandloss.read"];
/** Update 84: payroll permissions are only asked for once payroll is turned on (Settings › Money › Payroll). */
export async function payrollWanted(env) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'payroll'").first().catch(() => null);
  try { return Boolean(JSON.parse(r?.value || "{}").enabled); } catch { return false; }
}
// accounting.settings.read lets Booma list invoice templates (branding themes) and tracking
// categories so the right trading business can be chosen. It contains no transactions.
const DEFAULT_SCOPES = "offline_access accounting.invoices accounting.payments accounting.settings.read";

export function xeroConfigured(env) {
  return Boolean(env.XERO_CLIENT_ID && env.XERO_CLIENT_SECRET);
}
function scopes(env) {
  return (env.XERO_SCOPES || DEFAULT_SCOPES).trim();
}
function redirectUri(origin) {
  return origin + "/xero/callback";
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Where to send the admin to approve the connection. `state` ties the approval to this user for 10 minutes. */
export async function buildAuthorizeUrl(env, origin, userId) {
  if (!xeroConfigured(env)) throw new HttpError(500, "Xero isn't set up yet. Add the XERO_CLIENT_ID and XERO_CLIENT_SECRET secrets, then deploy.");
  const payload = `${userId}.${Date.now() + 10 * 60000}`;
  const state = `${payload}.${await hmacHex(env.SESSION_SECRET, "xero:" + payload)}`;
  const u = new URL(AUTH_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", env.XERO_CLIENT_ID);
  u.searchParams.set("redirect_uri", redirectUri(origin));
  const base = scopes(env), wanted = base.split(/\s+/);
  const finance = FINANCE_READ_SCOPES.filter((x) => !wanted.includes(x)).join(" "); // update 117
  u.searchParams.set("scope", base + (finance ? " " + finance : "") + (await payrollWanted(env) && !/payroll\./.test(base) ? " " + PAYROLL_SCOPES : ""));
  u.searchParams.set("state", state);
  return u.toString();
}

async function checkState(env, state, userId) {
  const [uid, exp, sig] = String(state || "").split(".");
  if (!uid || !exp || !sig || uid !== userId || Number(exp) < Date.now()) return false;
  const expected = await hmacHex(env.SESSION_SECRET, `xero:${uid}.${exp}`);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function tokenRequest(env, params) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(env.XERO_CLIENT_ID + ":" + env.XERO_CLIENT_SECRET),
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(params).toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    console.error("Xero token error", res.status, data.error || "");
    throw new HttpError(502, "Xero didn't accept the connection (" + (data.error || res.status) + "). Try connecting again from Settings.");
  }
  return data;
}

/** Finishes the connection after the admin approves in Xero. */
export async function completeConnection(env, origin, { code, state, userId }) {
  if (!(await checkState(env, state, userId))) throw new HttpError(400, "That Xero approval link has expired. Start again from Settings.");
  const tok = await tokenRequest(env, { grant_type: "authorization_code", code, redirect_uri: redirectUri(origin) });
  const res = await fetch("https://api.xero.com/connections", { headers: { Authorization: "Bearer " + tok.access_token, Accept: "application/json" } });
  const orgs = await res.json().catch(() => []);
  if (!res.ok || !Array.isArray(orgs) || !orgs.length) throw new HttpError(502, "Xero connected, but no organisation was selected. Try again and choose your organisation.");
  const org = orgs[0];
  await env.DB.prepare(
    `INSERT INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes, connected_by, connected_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(id) DO UPDATE SET tenant_id = excluded.tenant_id, tenant_name = excluded.tenant_name, access_token = excluded.access_token,
       refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, scopes = excluded.scopes,
       connected_by = excluded.connected_by, connected_at = excluded.connected_at`
  ).bind(org.tenantId, org.tenantName || "", tok.access_token, tok.refresh_token,
    new Date(Date.now() + (tok.expires_in || 1800) * 1000).toISOString(), tok.scope || scopes(env), userId).run();
  return { tenantName: org.tenantName || "" };
}

export async function connectionStatus(env) {
  const row = await env.DB.prepare("SELECT tenant_name, connected_at, scopes FROM xero_connection WHERE id = 1").first();
  return { configured: xeroConfigured(env), connected: Boolean(row), tenantName: row?.tenant_name || "", connectedAt: row?.connected_at || null, scopes: row?.scopes || "" };
}

export async function disconnect(env) {
  await env.DB.prepare("DELETE FROM xero_connection WHERE id = 1").run();
}

async function getAccess(env) {
  const row = await env.DB.prepare("SELECT * FROM xero_connection WHERE id = 1").first();
  if (!row) throw new HttpError(409, "Xero isn't connected. An admin can connect it in Settings > Invoicing & Xero.");
  if (new Date(row.expires_at).getTime() - 60000 > Date.now()) return row;
  // Access tokens last 30 minutes; each refresh also replaces the refresh token.
  let tok;
  try {
    tok = await tokenRequest(env, { grant_type: "refresh_token", refresh_token: row.refresh_token });
  } catch (err) {
    throw new HttpError(409, "The Xero connection has expired. An admin needs to reconnect it in Settings > Invoicing & Xero.");
  }
  const expires = new Date(Date.now() + (tok.expires_in || 1800) * 1000).toISOString();
  await env.DB.prepare("UPDATE xero_connection SET access_token = ?, refresh_token = ?, expires_at = ? WHERE id = 1")
    .bind(tok.access_token, tok.refresh_token || row.refresh_token, expires).run();
  return { ...row, access_token: tok.access_token };
}

export async function xeroFetch(env, path, { method = "GET", body, idempotencyKey, base } = {}) {
  const conn = await getAccess(env);
  const res = await fetch((base || API) + path, {
    method,
    headers: {
      Authorization: "Bearer " + conn.access_token,
      "xero-tenant-id": conn.tenant_id,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { Message: text.slice(0, 300) }; }
  if (!res.ok) {
    const firstArr = Object.values(data || {}).find((v) => Array.isArray(v) && v[0] && Array.isArray(v[0].ValidationErrors)); // update 84: payroll errors
    const detail = data?.Elements?.[0]?.ValidationErrors?.map((v) => v.Message).join(" ") || firstArr?.[0]?.ValidationErrors?.map((v) => v.Message).join(" ") || data.Message || data.Detail || data.Title || "";
    console.error("Xero API error", method, path, res.status, detail);
    if (res.status === 401 || res.status === 403) {
      throw new HttpError(502, "Xero refused this request (" + res.status + "). " + (detail || "The connection may need extra permission or reconnecting in Settings > Invoicing & Xero."));
    }
    if (res.status === 429) throw new HttpError(503, "Xero is busy (rate limit). Wait a minute and try again.");
    throw new HttpError(502, "Xero: " + (detail || "request failed (" + res.status + ")"));
  }
  return data;
}

/** Creates an approved SALES invoice. Prices include GST. Returns Xero's invoice object. */
export async function getBrandingThemes(env) {
  const data = await xeroFetch(env, "/BrandingThemes");
  return (data.BrandingThemes || []).map((t) => ({ id: t.BrandingThemeID, name: t.Name })).filter((t) => t.id && t.name);
}

export async function getTrackingCategories(env) {
  const data = await xeroFetch(env, "/TrackingCategories");
  return (data.TrackingCategories || []).filter((c) => c.Status === "ACTIVE" || !c.Status)
    .map((c) => ({ name: c.Name, options: (c.Options || []).filter((o) => o.Status === "ACTIVE" || !o.Status).map((o) => o.Name) }));
}

export async function createSalesInvoice(env, { contact, issuedOn, dueDate, reference, lineItems, accountCode, taxType, idempotencyKey, invoiceNumber, brandingThemeId, tracking }) {
  const data = await xeroFetch(env, "/Invoices", {
    method: "POST",
    idempotencyKey,
    body: {
      Invoices: [{
        Type: "ACCREC",
        Contact: contact.xeroContactId ? { ContactID: contact.xeroContactId } : { Name: contact.name, ...(contact.email ? { EmailAddress: contact.email } : {}) },
        Date: issuedOn,
        DueDate: dueDate,
        Reference: reference || undefined,
        InvoiceNumber: invoiceNumber || undefined,
        BrandingThemeID: brandingThemeId || undefined,
        LineAmountTypes: "Inclusive",
        Status: "AUTHORISED",
        // Update 105: each line may have its own item code (only for items that exist in Xero) and sales account.
        LineItems: lineItems.map((l) => ({ Description: l.description, Quantity: l.quantity, UnitAmount: l.unitPrice, AccountCode: l.accountCode || accountCode, TaxType: taxType,
          ...(l.xeroItemCode ? { ItemCode: l.xeroItemCode } : {}),
          ...(tracking && tracking.name && tracking.option ? { Tracking: [{ Name: tracking.name, Option: tracking.option }] } : {}) }))
      }]
    }
  });
  const inv = data.Invoices && data.Invoices[0];
  if (!inv || !inv.InvoiceID) throw new HttpError(502, "Xero didn't return the new invoice.");
  return inv;
}

/** Update 105: Xero's items (read-only – needs accounting.settings.read, which Booma already has). */
export async function getItems(env) {
  const data = await xeroFetch(env, "/Items");
  return (data.Items || []).map((i) => ({ id: i.ItemID, code: i.Code, name: i.Name || i.Code, description: i.Description || "", isSold: i.IsSold !== false,
    unitPrice: i.SalesDetails && i.SalesDetails.UnitPrice != null ? Number(i.SalesDetails.UnitPrice) : null,
    account: (i.SalesDetails && i.SalesDetails.AccountCode) || "", taxType: (i.SalesDetails && i.SalesDetails.TaxType) || "" }));
}
/** Update 105: the chart of accounts (code, name, type, status) – to check each item's sales account exists. */
export async function getAccounts(env) {
  const data = await xeroFetch(env, "/Accounts");
  return (data.Accounts || []).map((a) => ({ code: a.Code, name: a.Name, type: a.Type, cls: a.Class, status: a.Status })).filter((a) => a.code);
}

/** Update 118: ticks "Sent" on an approved invoice in Xero (Booma sends it through HighLevel, so Xero doesn't know). */
export async function markInvoiceSent(env, xeroInvoiceId) {
  return xeroFetch(env, "/Invoices/" + encodeURIComponent(xeroInvoiceId), { method: "POST", body: { Invoices: [{ InvoiceID: xeroInvoiceId, SentToContact: true }] } });
}

export async function getOnlineInvoiceUrl(env, xeroInvoiceId) {
  const data = await xeroFetch(env, "/Invoices/" + encodeURIComponent(xeroInvoiceId) + "/OnlineInvoice");
  return data.OnlineInvoices?.[0]?.OnlineInvoiceUrl || null;
}

/** Current status of specific invoices Booma created (never lists other invoices). */
export async function getInvoicesByIds(env, ids) {
  if (!ids.length) return [];
  const data = await xeroFetch(env, "/Invoices?IDs=" + ids.map(encodeURIComponent).join(",") + "&summaryOnly=true");
  return (data.Invoices || []).filter((i) => i.Type === "ACCREC");
}

/**
 * Update 113: replace the lines on an approved invoice that has no payments (Xero keeps its number, date and contact).
 * Xero refuses this once any payment is applied – Booma makes a separate invoice for extras then.
 */
export async function updateSalesInvoiceLines(env, xeroInvoiceId, { lineItems, accountCode, taxType, tracking, reference }) {
  const d = await xeroFetch(env, "/Invoices/" + encodeURIComponent(xeroInvoiceId), {
    method: "POST",
    body: { Invoices: [{ InvoiceID: xeroInvoiceId, LineAmountTypes: "Inclusive", ...(reference !== undefined ? { Reference: reference || "" } : {}),
      LineItems: lineItems.map((l) => ({ Description: l.description, Quantity: l.quantity, UnitAmount: l.unitPrice, AccountCode: l.accountCode || accountCode, TaxType: taxType,
        ...(l.xeroItemCode ? { ItemCode: l.xeroItemCode } : {}),
        ...(tracking && tracking.name && tracking.option ? { Tracking: [{ Name: tracking.name, Option: tracking.option }] } : {}) })) }] }
  });
  const inv = (d.Invoices || [])[0];
  if (!inv) throw new HttpError(502, "Xero didn't return the changed invoice.");
  return inv;
}

/** Void an approved invoice that has no payments (e.g. raised in error). Returns Xero's invoice. */
export async function voidInvoice(env, xeroInvoiceId) {
  const d = await xeroFetch(env, "/Invoices/" + encodeURIComponent(xeroInvoiceId), { method: "POST", body: { InvoiceID: xeroInvoiceId, Status: "VOIDED" } });
  return (d.Invoices || [])[0] || null;
}

/** Accounts a payment can be recorded into: bank accounts and any account with "Enable payments to this account" ticked. */
export async function getPaymentAccounts(env) {
  const data = await xeroFetch(env, "/Accounts?where=" + encodeURIComponent('Status=="ACTIVE" AND (Type=="BANK" OR EnablePaymentsToAccount==true)'));
  return (data.Accounts || []).map((a) => ({ code: a.Code || "", id: a.AccountID, name: a.Name, type: a.Type })).filter((a) => a.code || a.id);
}

/** Records a customer payment against a sales invoice. Needs the accounting.payments permission. */
// accountId (update 73): bank accounts in Xero often have no code, so a bank transfer is recorded against the account's ID.
export async function recordInvoicePayment(env, { xeroInvoiceId, accountCode, accountId, amount, date, reference, idempotencyKey }) {
  const data = await xeroFetch(env, "/Payments", {
    method: "PUT",
    idempotencyKey,
    body: { Payments: [{ Invoice: { InvoiceID: xeroInvoiceId }, Account: accountId ? { AccountID: accountId } : { Code: accountCode }, Date: date, Amount: Math.round(amount * 100) / 100, Reference: String(reference || "").slice(0, 255) }] }
  });
  const p = data.Payments?.[0];
  if (!p?.PaymentID) throw new Error("Xero didn't return the payment.");
  return p;
}

/** The invoice as a PDF (Xero's own layout, shows payments and amount due). */
export async function getInvoicePdf(env, xeroInvoiceId) {
  const conn = await getAccess(env);
  const res = await fetch(API + "/Invoices/" + encodeURIComponent(xeroInvoiceId), { headers: { Authorization: "Bearer " + conn.access_token, "xero-tenant-id": conn.tenant_id, Accept: "application/pdf" } });
  if (!res.ok) throw new HttpError(502, "Xero couldn't provide the invoice PDF (" + res.status + ").");
  return res.arrayBuffer();
}

/** Update 84: Xero Payroll AU (payroll.xro/1.0). Needs the payroll scopes on the connection. */
export async function xeroPayroll(env, path, opts = {}) {
  return xeroFetch(env, path, { ...opts, base: PAYROLL_API });
}
/** Whether the current Xero connection was approved with the payroll permissions. */
export async function payrollConnected(env) {
  const row = await env.DB.prepare("SELECT scopes FROM xero_connection WHERE id = 1").first().catch(() => null);
  return { connected: Boolean(row), scopes: Boolean(row && /payroll\.employees/.test(row.scopes || "")) };
}


/* ---------- Update 117: Finance agent, READ-ONLY ---------- */

/** Which read-only Finance permissions the current Xero connection has. */
export async function financeAccess(env) {
  const row = await env.DB.prepare("SELECT tenant_name, scopes FROM xero_connection WHERE id = 1").first().catch(() => null);
  const have = String(row?.scopes || "").split(/\s+/);
  const has = (granular, broad) => have.includes(granular) || have.includes(granular.replace(/\.read$/, "")) || (broad && have.includes(broad));
  return {
    connected: Boolean(row), tenantName: row?.tenant_name || "",
    bills: has("accounting.invoices.read", "accounting.transactions") || have.includes("accounting.invoices"),
    spend: has("accounting.banktransactions.read", "accounting.transactions"),
    profitLoss: has("accounting.reports.profitandloss.read", "accounting.reports.read")
  };
}

/** The only way the Finance agent talks to Xero: GET requests, nothing else. */
async function financeRead(env, path) {
  return xeroFetch(env, path, { method: "GET" });
}

const xDate = (d) => { const m = /\/Date\((\d+)/.exec(String(d || "")); return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : String(d || "").slice(0, 10); };
const ymd = (iso) => iso.replace(/-/g, ",").replace(/,0/g, ",");

/** Bills (Type ACCPAY) approved and waiting to be paid. Read-only. */
export async function financeBills(env) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const q = new URLSearchParams({ where: 'Type=="ACCPAY"', Statuses: "AUTHORISED", page: String(page), summaryOnly: "true" });
    const data = await financeRead(env, "/Invoices?" + q.toString().replace(/\+/g, "%20"));
    const list = data.Invoices || [];
    for (const b of list) out.push({ supplier: b.Contact?.Name || "", number: b.InvoiceNumber || "", due: xDate(b.DueDateString || b.DueDate), amountDue: Number(b.AmountDue || 0), total: Number(b.Total || 0) });
    if (list.length < 100) break;
  }
  return out;
}

/** Spend money (Type SPEND) from a date. Only what is already in Xero's ledger. Read-only. */
export async function financeSpend(env, fromIso) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const q = new URLSearchParams({ where: 'Type=="SPEND" AND Status=="AUTHORISED" AND Date>=DateTime(' + ymd(fromIso) + ")", page: String(page) });
    const data = await financeRead(env, "/BankTransactions?" + q.toString().replace(/\+/g, "%20"));
    const list = data.BankTransactions || [];
    for (const t of list) out.push({ date: xDate(t.DateString || t.Date), payee: t.Contact?.Name || "", account: t.BankAccount?.Name || "", total: Number(t.Total || 0), reconciled: Boolean(t.IsReconciled) });
    if (list.length < 100) break;
  }
  return out;
}

/** Expense lines from the Profit and Loss report for a date range (every account coded as cost of sales or expense). Read-only. */
export async function financeProfitLoss(env, fromIso, toIso) {
  const data = await financeRead(env, "/Reports/ProfitAndLoss?" + new URLSearchParams({ fromDate: fromIso, toDate: toIso }).toString());
  const rows = data.Reports?.[0]?.Rows || [];
  const lines = []; let income = 0, expenses = 0;
  for (const sec of rows) {
    if (sec.RowType !== "Section") continue;
    const title = String(sec.Title || "");
    const isExpense = /^less\b/i.test(title) || /expense|cost of sales/i.test(title);
    for (const r of sec.Rows || []) {
      const name = r.Cells?.[0]?.Value || "", amount = Number(String(r.Cells?.[1]?.Value || "0").replace(/,/g, "")) || 0;
      if (r.RowType === "Row" && isExpense && amount) lines.push({ section: title.replace(/^less\s+/i, ""), account: name, amount });
      if (r.RowType === "SummaryRow" && /income|revenue|trading/i.test(title) && !isExpense) income += amount;
    }
  }
  expenses = lines.reduce((t, l) => t + l.amount, 0);
  lines.sort((a, b) => b.amount - a.amount);
  return { from: fromIso, to: toIso, income: Math.round(income * 100) / 100, expenses: Math.round(expenses * 100) / 100, lines };
}
