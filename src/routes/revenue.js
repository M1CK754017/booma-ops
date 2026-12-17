/*
 * Update 119: revenue accounts.
 *  - Every invoice line has a revenue account: its price list item's sales account (update 105), or one chosen on the line.
 *    Once the price list carries sales accounts, the invoice screen won't send a line to Xero without one (no more silent 200).
 *  - Revenue by account: what was invoiced to each revenue account, month by month (from Booma's invoices – nothing is read
 *    from Xero except the account names).
 * The default account (Settings › Invoicing, 200) is unchanged – Michael, 16 Dec 2026: leave 200/201 alone for now.
 */
import { HttpError, json, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { getAccounts, connectionStatus } from "../lib/xero.js";
import { cleanAccount } from "../lib/items.js";
import { settings } from "./invoices.js";

const LIVE = "status NOT IN ('voided','pending','draft') AND archived_at IS NULL";
const money = (n) => Math.round(Number(n) * 100) / 100;

/** True once any price list item has a sales account – from then on every invoice line needs an account. */
export async function revenueAccountsSet(env) {
  const r = await env.DB.prepare("SELECT 1 AS x FROM services WHERE active = 1 AND sales_account IS NOT NULL AND sales_account != '' LIMIT 1").first();
  return Boolean(r);
}

/** Xero's revenue account names (read-only), kept for 12 hours – read again sooner if the price list uses an account not in the copy. */
async function xeroRevenueNames(env, need = []) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'xero_revenue_accounts'").first().catch(() => null);
  const cached = row ? (() => { try { return JSON.parse(row.value); } catch { return null; } })() : null;
  const fresh = cached && cached.at && Date.now() - Date.parse(cached.at) < 12 * 3600e3 && cached.accounts.length && need.every((c) => cached.accounts.some((a) => a.code === c));
  if (fresh) return cached.accounts;
  try {
    if (!(await connectionStatus(env)).connected) return cached ? cached.accounts : [];
    const accounts = (await getAccounts(env)).filter((a) => (a.cls === "REVENUE" || ["REVENUE", "SALES", "OTHERINCOME"].includes(a.type)) && (!a.status || a.status === "ACTIVE")).map((a) => ({ code: a.code, name: a.name }));
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('xero_revenue_accounts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ at: nowIso(), accounts })).run();
    return accounts;
  } catch (err) {
    console.error("Xero accounts not read", String(err?.message || err));
    return cached ? cached.accounts : [];
  }
}

/** The accounts a line can be put on: Xero's revenue accounts plus any account the price list uses. */
export async function revenueAccounts(env) {
  const { results } = await env.DB.prepare("SELECT sales_account AS code, COUNT(*) AS items FROM services WHERE active = 1 AND sales_account IS NOT NULL AND sales_account != '' GROUP BY sales_account").all();
  const xero = await xeroRevenueNames(env, results.map((r) => r.code));
  const byCode = new Map(xero.map((a) => [a.code, { code: a.code, name: a.name, inXero: true, items: 0 }]));
  for (const r of results) {
    const a = byCode.get(r.code) || { code: r.code, name: "", inXero: false, items: 0 };
    a.items = r.items; byCode.set(r.code, a);
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

const monthsBack = (n) => {
  const d = new Date(Date.now() + 10 * 3600e3); // Brisbane
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); out.push(m.toISOString().slice(0, 7)); }
  return out;
};

/** What each invoice line was put on, as it went to Xero: its own account, else the default. */
export async function revenueByAccount(env, { months = 12 } = {}) {
  const ms = monthsBack(Math.min(Math.max(months, 1), 24));
  const cfg = await settings(env);
  const { results } = await env.DB.prepare(`SELECT id, invoice_number, issued_on, line_items, status FROM invoices WHERE ${LIVE} AND issued_on >= ?`).bind(ms[0] + "-01").all();
  const { results: svc } = await env.DB.prepare("SELECT item_code, sales_account FROM services WHERE item_code IS NOT NULL").all();
  const itemAcc = new Map(svc.map((s) => [s.item_code, s.sales_account]));
  const rows = new Map(); // account → {months:{}, total, lines, invoices:Set}
  let defaultLines = 0;
  const defaultExamples = [];
  for (const inv of results) {
    const month = String(inv.issued_on || "").slice(0, 7);
    if (!ms.includes(month)) continue;
    let lines = [];
    try { lines = JSON.parse(inv.line_items || "[]"); } catch { /* skip */ }
    for (const l of lines) {
      const acc = cleanAccount(l.accountCode) || (l.itemCode && itemAcc.get(l.itemCode)) || cfg.salesAccount;
      const amt = money((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0));
      const r = rows.get(acc) || { code: acc, months: {}, total: 0, lines: 0, invoices: new Set() };
      r.months[month] = money((r.months[month] || 0) + amt); r.total = money(r.total + amt); r.lines++; r.invoices.add(inv.id);
      rows.set(acc, r);
      if (acc === cfg.salesAccount && !cleanAccount(l.accountCode)) {
        defaultLines++;
        if (defaultExamples.length < 8) defaultExamples.push({ invoiceId: inv.id, number: inv.invoice_number || "", description: l.description || "", amount: amt });
      }
    }
  }
  const names = new Map((await revenueAccounts(env)).map((a) => [a.code, a.name]));
  const accounts = [...rows.values()].map((r) => ({ code: r.code, name: names.get(r.code) || (r.code === cfg.salesAccount ? "Default sales account" : ""),
    isDefault: r.code === cfg.salesAccount, months: r.months, total: r.total, lines: r.lines, invoices: r.invoices.size }))
    .sort((a, b) => b.total - a.total);
  const totals = Object.fromEntries(ms.map((m) => [m, money(accounts.reduce((s, a) => s + (a.months[m] || 0), 0))]));
  return { months: ms, accounts, totals, total: money(accounts.reduce((s, a) => s + a.total, 0)), defaultAccount: cfg.salesAccount, defaultLines, defaultExamples,
    priceListHasAccounts: await revenueAccountsSet(env) };
}

export function registerRevenueRoutes(router) {
  router.get("/api/revenue-accounts", async ({ env }) => json({ success: true, accounts: await revenueAccounts(env), required: await revenueAccountsSet(env) }));
  router.get("/api/reports/revenue", async ({ env, user, url }) => {
    requireRole(user, "admin", "office");
    const months = Number(url.searchParams.get("months")) || 12;
    if (![3, 6, 12, 24].includes(months)) throw new HttpError(400, "Choose 3, 6, 12 or 24 months.");
    return json({ success: true, ...(await revenueByAccount(env, { months })) });
  });
}
