/*
 * Update 120: Finance for Booma Pest Control only (Michael, 16 Dec 2026: "only the income and expenses for Booma Pest Control and not
 * Booma Strategic Holdings or Booma Environmental Services"; "keep track of income to date for the FY and GST liabilities").
 *
 * All three businesses are in one Xero organisation under one ABN. Michael separates them with a tracking category. So the figures here
 * are worked out from Xero's own transactions – sales invoices, credit notes, bills, spend and receive money – line by line:
 *   - a line tagged with the Pest Control option counts; a line tagged with another option is another business's;
 *   - an untagged SALES line counts as Pest Control when Booma made it (BPC- number) or its account belongs to a Pest Control price-list
 *     item (division "Booma Pest Control", e.g. 1000–1012) – shown as "assumed";
 *   - any other untagged line isn't counted for Pest Control and is listed under "Not tagged" so it can be fixed in Xero.
 * Income/expenses are ex GST and only use revenue and expense accounts (asset purchases, loans, GST payments etc. are left out).
 * GST uses every line with tax: Pest Control's share, and the whole ABN (what the ATO is owed), on Xero's own BAS basis (cash or
 * accruals) and period, read from Xero's organisation settings. Estimates to plan with – the accountant/BAS agent confirms the BAS.
 * Read-only: every Xero call is a GET (financeGet). Nothing goes to AI. Results are kept 15 minutes (app_settings.finance_bpc_cache).
 */
import { xeroFetch } from "./xero.js";

const GET = (env, path) => xeroFetch(env, path, { method: "GET" });
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const xDate = (d) => { const m = /\/Date\((\d+)/.exec(String(d || "")); return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : String(d || "").slice(0, 10); };
const ymd = (iso) => iso.replace(/-/g, ",").replace(/,0/g, ",");
const enc = (q) => new URLSearchParams(q).toString().replace(/\+/g, "%20");

/** Australian financial year (1 July – 30 June) containing `today` (or Xero's own year end if it says otherwise). */
export function financialYear(today, org) {
  const endMonth = Number(org?.FinancialYearEndMonth) || 6, endDay = Number(org?.FinancialYearEndDay) || 30;
  const y = Number(today.slice(0, 4));
  const endThis = `${y}-${String(endMonth).padStart(2, "0")}-${String(endDay).padStart(2, "0")}`;
  const end = today <= endThis ? endThis : `${y + 1}-${endThis.slice(5)}`;
  const startD = new Date(Date.parse(end + "T00:00:00Z") + 864e5); startD.setUTCFullYear(startD.getUTCFullYear() - 1);
  const start = startD.toISOString().slice(0, 10);
  const label = "FY" + String(Number(end.slice(0, 4))).slice(2) + " (" + start.slice(0, 4) + "–" + end.slice(2, 4) + ")";
  return { start, end, label };
}

/** The BAS period containing `today`, from Xero's tax period setting, and when it's due (ATO standard dates for self-lodgers). */
export function basPeriod(today, org) {
  const p = String(org?.SalesTaxPeriod || "QUARTERLY1").toUpperCase();
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  if (p === "MONTHLY" || p === "ONEMONTHS") {
    const start = iso(y, m, 1), end = iso(y, m + 1, 0), due = iso(y, m + 1, 21);
    return { kind: "monthly", start, end, due, label: new Date(start + "T00:00:00Z").toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" }) };
  }
  // Quarters: Jul–Sep, Oct–Dec, Jan–Mar, Apr–Jun. Due 28 Oct, 28 Feb, 28 Apr, 28 Jul.
  const qStartMonth = [1, 4, 7, 10].filter((s) => s <= m).pop();
  const start = iso(y, qStartMonth, 1), end = iso(y, qStartMonth + 3, 0);
  const due = { 7: iso(y, 10, 28), 10: iso(y + 1, 2, 28), 1: iso(y, 4, 28), 4: iso(y, 7, 28) }[qStartMonth];
  const names = { 7: "Jul–Sep", 10: "Oct–Dec", 1: "Jan–Mar", 4: "Apr–Jun" };
  return { kind: "quarterly", start, end, due, label: names[qStartMonth] + " " + y };
}
export function previousBasPeriod(period, org) {
  const before = new Date(Date.parse(period.start + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
  return basPeriod(before, org);
}

async function paged(env, path, key, query, maxPages = 20) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await GET(env, path + "?" + enc({ ...query, page: String(page) }));
    const list = data[key] || [];
    out.push(...list);
    if (list.length < 100) break;
  }
  return out;
}

/** Everything read from Xero for the year (GET only). */
export async function readLedger(env, fromIso) {
  const since = "Date>=DateTime(" + ymd(fromIso) + ")";
  const [orgData, cats, accountsData, sales, bills, credits, bank] = await Promise.all([
    GET(env, "/Organisation"),
    GET(env, "/TrackingCategories").catch(() => ({ TrackingCategories: [] })),
    GET(env, "/Accounts"),
    paged(env, "/Invoices", "Invoices", { where: 'Type=="ACCREC" AND ' + since, Statuses: "AUTHORISED,PAID" }),
    paged(env, "/Invoices", "Invoices", { where: 'Type=="ACCPAY" AND ' + since, Statuses: "AUTHORISED,PAID" }),
    paged(env, "/CreditNotes", "CreditNotes", { where: since + ' AND (Status=="AUTHORISED" OR Status=="PAID")' }).catch(() => []),
    paged(env, "/BankTransactions", "BankTransactions", { where: '(Type=="SPEND" OR Type=="RECEIVE") AND Status=="AUTHORISED" AND ' + since })
  ]);
  return { org: (orgData.Organisations || [])[0] || {}, categories: cats.TrackingCategories || [], accounts: accountsData.Accounts || [], sales, bills, credits, bank };
}

/** Which tracking option is Pest Control: the saved choice, else the invoice tracking setting, else an option named like "Pest Control". */
export function pickDivision(categories, saved) {
  const active = (categories || []).filter((c) => !c.Status || c.Status === "ACTIVE");
  if (saved?.category && saved?.option) {
    const c = active.find((x) => x.Name === saved.category);
    if (c && (c.Options || []).some((o) => o.Name === saved.option)) return { category: c.Name, option: saved.option, how: "chosen" };
  }
  for (const c of active) {
    const o = (c.Options || []).find((x) => /pest/i.test(x.Name || "") && (!x.Status || x.Status === "ACTIVE"));
    if (o) return { category: c.Name, option: o.Name, how: "found" };
  }
  return null;
}

/** Turn Xero's documents into lines: date, money in or out, net (ex GST), GST, account, business. */
export function ledgerLines(ledger, { division, bpcAccounts = [] }) {
  const acc = new Map((ledger.accounts || []).map((a) => [a.Code, a]));
  const classOf = (code) => { const a = acc.get(code); return a ? String(a.Class || "").toUpperCase() || (/REVENUE|SALES|OTHERINCOME/.test(a.Type) ? "REVENUE" : /EXPENSE|DIRECTCOSTS|OVERHEADS|DEPRECIATN/.test(a.Type) ? "EXPENSE" : "") : ""; };
  const nameOf = (code) => acc.get(code)?.Name || "";
  const bpcAcc = new Set(bpcAccounts);
  const lines = [];
  const bizOf = (l, doc, side) => {
    const t = (l.Tracking || []).find((x) => division && x.Name === division.category);
    if (t) return t.Option === division.option ? "bpc" : "other";
    if (side === "in" && (/^BPC-/i.test(doc.number || "") || bpcAcc.has(l.AccountCode))) return "assumed";
    return "untagged";
  };
  const push = (doc, kind, side, sign) => {
    const types = String(doc.LineAmountTypes || "Exclusive");
    const total = Math.abs(Number(doc.Total || 0)) || 1;
    // Cash-basis timing: the share of the document paid on each date.
    const pays = (doc.Payments || []).map((p) => ({ date: xDate(p.DateString || p.Date), fraction: Math.min(1, Math.abs(Number(p.Amount || 0)) / total) }));
    if (doc.Allocations) for (const a of doc.Allocations) pays.push({ date: xDate(a.DateString || a.Date), fraction: Math.min(1, Math.abs(Number(a.Amount || 0)) / total) });
    for (const l of doc.LineItems || []) {
      const amount = Number(l.LineAmount || 0), tax = Number(l.TaxAmount || 0);
      const net = types === "Inclusive" ? amount - tax : amount;
      const d = { kind, side, date: doc.date, number: doc.number, contact: doc.contact, description: String(l.Description || "").slice(0, 120), account: l.AccountCode || "",
        accountName: nameOf(l.AccountCode), cls: classOf(l.AccountCode), net: r2(sign * net), tax: r2(sign * tax), taxType: l.TaxType || "", cash: kind === "spend" || kind === "receive", pays,
        id: doc.id };
      d.biz = bizOf(l, doc, side);
      lines.push(d);
    }
  };
  for (const i of ledger.sales || []) push({ ...i, id: i.InvoiceID, date: xDate(i.DateString || i.Date), number: i.InvoiceNumber || "", contact: i.Contact?.Name || "" }, "sale", "in", 1);
  for (const b of ledger.bills || []) push({ ...b, id: b.InvoiceID, date: xDate(b.DateString || b.Date), number: b.InvoiceNumber || "", contact: b.Contact?.Name || "" }, "bill", "out", 1);
  for (const c of ledger.credits || []) {
    const sale = c.Type === "ACCRECCREDIT";
    push({ ...c, id: c.CreditNoteID, date: xDate(c.DateString || c.Date), number: c.CreditNoteNumber || "", contact: c.Contact?.Name || "" }, "credit", sale ? "in" : "out", -1);
  }
  for (const t of ledger.bank || []) {
    const spend = t.Type === "SPEND";
    push({ ...t, id: t.BankTransactionID, date: xDate(t.DateString || t.Date), number: t.Reference || "", contact: t.Contact?.Name || "" }, spend ? "spend" : "receive", spend ? "out" : "in", 1);
  }
  return lines;
}

/** GST on a basis between two dates: accruals by document date; cash by payment date (bank transactions are cash already). */
function gstBetween(lines, from, to, basis, filter) {
  let collected = 0, paid = 0;
  for (const l of lines) {
    if (!filter(l) || !l.tax) continue;
    let share = 0;
    if (basis === "CASH" && !l.cash) share = l.pays.filter((p) => p.date >= from && p.date <= to).reduce((s, p) => s + p.fraction, 0);
    else share = l.date >= from && l.date <= to ? 1 : 0;
    if (!share) continue;
    if (l.side === "in") collected += l.tax * share; else paid += l.tax * share;
  }
  return { collected: r2(collected), paid: r2(paid), net: r2(collected - paid) };
}

const monthsBetween = (from, to) => {
  const out = []; let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  while (`${y}-${String(m).padStart(2, "0")}` <= to.slice(0, 7)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
};

/** The Pest Control picture for the Finance screen. */
export function businessSummary(lines, { today, org, division }) {
  const fy = financialYear(today, org), bas = basPeriod(today, org), prev = previousBasPeriod(bas, org);
  const basis = String(org?.SalesTaxBasis || "ACCRUALS").toUpperCase(); // CASH | ACCRUALS | NONE
  const isBpc = (l) => l.biz === "bpc" || l.biz === "assumed";
  const pl = (l) => (l.side === "in" ? l.cls === "REVENUE" : l.cls === "EXPENSE");
  const inFy = (l) => l.date >= fy.start && l.date <= today;
  // Financial year to date, by month (ex GST, revenue and expense accounts only)
  const months = monthsBetween(fy.start, today).map((m) => ({ month: m, income: 0, expenses: 0 }));
  const idx = new Map(months.map((x, i) => [x.month, i]));
  const byAccount = {};
  for (const l of lines) {
    if (!isBpc(l) || !pl(l) || !inFy(l)) continue;
    const mm = months[idx.get(l.date.slice(0, 7))]; if (!mm) continue;
    if (l.side === "in") mm.income += l.net; else mm.expenses += l.net;
    if (l.side === "out") { const a = (byAccount[l.account] = byAccount[l.account] || { account: l.account, name: l.accountName, months: {} }); a.months[l.date.slice(0, 7)] = (a.months[l.date.slice(0, 7)] || 0) + l.net; }
  }
  months.forEach((x) => { x.income = r2(x.income); x.expenses = r2(x.expenses); x.net = r2(x.income - x.expenses); });
  const fyIncome = r2(months.reduce((s, x) => s + x.income, 0)), fyExpenses = r2(months.reduce((s, x) => s + x.expenses, 0));
  const assumedIncome = r2(lines.filter((l) => l.biz === "assumed" && pl(l) && inFy(l)).reduce((s, l) => s + l.net, 0));
  // Not tagged (not counted for Pest Control): totals and the biggest few, to fix in Xero
  const untagged = lines.filter((l) => l.biz === "untagged" && pl(l) && inFy(l));
  const untaggedOut = untagged.filter((l) => l.side === "out"), untaggedIn = untagged.filter((l) => l.side === "in");
  const top = (arr) => arr.slice().sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 10).map((l) => ({ date: l.date, kind: l.kind, contact: l.contact, number: l.number, account: l.account, accountName: l.accountName, net: l.net }));
  // Pest Control sales lines with no GST (worth a check)
  const noGst = lines.filter((l) => isBpc(l) && l.side === "in" && l.cls === "REVENUE" && inFy(l) && !l.tax && l.net > 0);
  // GST: Pest Control's share and the whole ABN, this BAS period, the last one, and the year so far
  const all = () => true;
  const gst = {
    basis, period: bas, previous: prev,
    bpc: { current: gstBetween(lines, bas.start, bas.end, basis, isBpc), previous: gstBetween(lines, prev.start, prev.end, basis, isBpc), fy: gstBetween(lines, fy.start, today, basis, isBpc) },
    abn: { current: gstBetween(lines, bas.start, bas.end, basis, all), previous: gstBetween(lines, prev.start, prev.end, basis, all), fy: gstBetween(lines, fy.start, today, basis, all) },
    noGstLines: noGst.length, noGstTotal: r2(noGst.reduce((s, l) => s + l.net, 0)), noGstExamples: top(noGst).slice(0, 5)
  };
  const expenseAccounts = Object.values(byAccount).map((a) => ({ ...a, total: r2(Object.values(a.months).reduce((s, v) => s + v, 0)), months: Object.fromEntries(Object.entries(a.months).map(([k, v]) => [k, r2(v)])) }))
    .sort((a, b) => b.total - a.total);
  return {
    division, fy: { ...fy, to: today, income: fyIncome, expenses: fyExpenses, net: r2(fyIncome - fyExpenses), assumedIncome, months },
    expenseAccounts: expenseAccounts.slice(0, 25), gst,
    untagged: { income: r2(untaggedIn.reduce((s, l) => s + l.net, 0)), expenses: r2(untaggedOut.reduce((s, l) => s + l.net, 0)), count: untagged.length, top: top(untagged) },
    otherBusinesses: { income: r2(lines.filter((l) => l.biz === "other" && pl(l) && inFy(l) && l.side === "in").reduce((s, l) => s + l.net, 0)),
      expenses: r2(lines.filter((l) => l.biz === "other" && pl(l) && inFy(l) && l.side === "out").reduce((s, l) => s + l.net, 0)) },
    org: { name: org?.Name || "", basis, taxPeriod: org?.SalesTaxPeriod || "" }
  };
}

/** Bills still owing that are Pest Control's (any line tagged, or no division at all – flagged). */
export function bpcBillsOwing(ledger, division) {
  const out = [];
  for (const b of ledger.bills || []) {
    if (b.Status !== "AUTHORISED" || !(Number(b.AmountDue) > 0)) continue;
    const tags = (b.LineItems || []).map((l) => (l.Tracking || []).find((t) => division && t.Name === division.category)?.Option || null);
    const mine = tags.some((t) => t === division?.option), anyTag = tags.some(Boolean);
    if (!mine && anyTag) continue; // another business's bill
    out.push({ supplier: b.Contact?.Name || "", number: b.InvoiceNumber || "", due: xDate(b.DueDateString || b.DueDate), amountDue: Number(b.AmountDue || 0), total: Number(b.Total || 0), untagged: !mine });
  }
  return out;
}
