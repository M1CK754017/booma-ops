/*
 * Update 117: the AI team – Barry (Chief of Staff) and the agent screens. Owner (admin) only.
 *
 * Barry v1 is READ-ONLY. He gathers counts Booma already has and points to the right screen.
 * He sends nothing, changes no customer, job, quote or invoice, and calls no AI.
 * The Finance agent reads Xero (GET only, see src/lib/xero.js financeRead) and shows what it sees.
 * The only thing written here is the owner's on/off switch for each agent (app_settings 'ai_agents').
 * No migrations, no scheduled jobs, no new keys.
 * Update 120: Finance counts Booma Pest Control only (src/lib/financebpc.js) – still GET-only; it also writes its division choice and a 15-minute cache.
 */

import { inboxCounts } from "../lib/inbox.js";
import { HttpError, json, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { homeData } from "./home.js";
import { financeAccess } from "../lib/xero.js";
import { readLedger, ledgerLines, businessSummary, bpcBillsOwing, pickDivision } from "../lib/financebpc.js";

const r2x = (n) => Math.round(Number(n || 0) * 100) / 100;
/** The month-by-month, expense-account, spend and regular-payment views for Pest Control, from the Xero lines. */
function deriveViews(lines, periods, today) {
  const isBpc = (l) => l.biz === "bpc" || l.biz === "assumed";
  const pl = (l) => isBpc(l) && (l.side === "in" ? l.cls === "REVENUE" : l.cls === "EXPENSE");
  const months = periods.map((pp, k) => {
    const ls = lines.filter((l) => pl(l) && l.date >= pp[0] && l.date <= pp[1]);
    const income = r2x(ls.filter((l) => l.side === "in").reduce((t, l) => t + l.net, 0)), expenses = r2x(ls.filter((l) => l.side === "out").reduce((t, l) => t + l.net, 0));
    return { from: pp[0], to: pp[1], partial: k === 3, income, expenses, net: r2x(income - expenses) };
  });
  const accounts = {};
  for (const l of lines) {
    if (!pl(l) || l.side !== "out") continue;
    const k = periods.findIndex((pp) => l.date >= pp[0] && l.date <= pp[1]); if (k < 0) continue;
    const name = l.accountName || l.account || "Other";
    (accounts[name] = accounts[name] || { account: name, section: "Expenses", amounts: [0, 0, 0, 0] }).amounts[k] += l.net;
  }
  const rows = Object.values(accounts).map((a) => ({ ...a, amounts: a.amounts.map(r2x), avg: r2x((a.amounts[0] + a.amounts[1] + a.amounts[2]) / 3) })).sort((a, b) => b.avg - a.avg);
  const spendLines = lines.filter((l) => l.kind === "spend" && isBpc(l));
  const thisMonth = spendLines.filter((x) => x.date >= periods[3][0]);
  const spend = { count: new Set(thisMonth.map((x) => x.id)).size, total: r2x(thisMonth.reduce((t, x) => t + x.net + x.tax, 0)),
    recent: thisMonth.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8).map((x) => ({ date: x.date, payee: x.contact, account: x.accountName, total: r2x(x.net + x.tax) })) };
  const by = {};
  for (const x of spendLines) { const k = (x.contact || "").trim(); if (!k) continue; const mi = periods.findIndex((pp) => x.date >= pp[0] && x.date <= pp[1]); if (mi < 0 || mi > 2) continue; (by[k] = by[k] || [0, 0, 0])[mi] += x.net + x.tax; }
  const regular = Object.entries(by).filter(([, v]) => v.every((t) => t > 0)).map(([payee, v]) => ({ payee, monthly: r2x((v[0] + v[1] + v[2]) / 3) })).sort((a, b) => b.monthly - a.monthly).slice(0, 15);
  return { months, rows, spend, regular };
}

/** Update 120: read Xero (GET only), work out Booma Pest Control's figures, keep them 15 minutes (figures only, not Xero's lines). */
async function bpcFinance(env, today, periods, refresh) {
  const earliest = periods[0][0];
  const cacheRow = refresh ? null : await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'finance_bpc_cache'").first().catch(() => null);
  if (cacheRow) { try { const c = JSON.parse(cacheRow.value); if (c.today === today && Date.now() - Date.parse(c.cachedAt) < 15 * 60e3) return c; } catch { /* re-read */ } }
  const savedRow = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key IN ('finance_division', 'xero_tracking_category', 'xero_tracking_option')").all();
  const st = Object.fromEntries(savedRow.results.map((r) => [r.key, r.value]));
  let saved = null; try { saved = JSON.parse(st.finance_division || "null"); } catch { /* none */ }
  if (!saved && st.xero_tracking_category && st.xero_tracking_option) saved = { category: st.xero_tracking_category, option: st.xero_tracking_option };
  // Start from the earlier of the financial year start and three months back (for the month-by-month view)
  const fyStart = (() => { const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); return (m >= 7 ? y : y - 1) + "-07-01"; })();
  const from = earliest < fyStart ? earliest : fyStart;
  const ledger = await readLedger(env, from);
  const division = pickDivision(ledger.categories, saved);
  const { results: svc } = await env.DB.prepare("SELECT DISTINCT sales_account FROM services WHERE active = 1 AND sales_account IS NOT NULL AND sales_account != '' AND LOWER(COALESCE(division, '')) LIKE '%pest%'").all();
  const lines = ledgerLines(ledger, { division, bpcAccounts: svc.map((r) => r.sales_account) });
  const summary = businessSummary(lines, { today, org: ledger.org, division });
  const out = { today, cachedAt: new Date().toISOString(), summary, views: deriveViews(lines, periods, today), billsOwing: bpcBillsOwing(ledger, division),
    divisionChoices: (ledger.categories || []).filter((c) => !c.Status || c.Status === "ACTIVE").map((c) => ({ category: c.Name, options: (c.Options || []).filter((o) => !o.Status || o.Status === "ACTIVE").map((o) => o.Name) })) };
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('finance_bpc_cache', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(out)).run().catch(() => {});
  return out;
}

export const AGENT_KEYS = ["barry", "finance", "support", "inbox", "lead", "operations", "marketing", "ads", "website", "video", "watcher"];

async function agentSettings(env) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'ai_agents'").first().catch(() => null);
  try { const v = JSON.parse(r?.value || "{}"); return { paused: v.paused && typeof v.paused === "object" ? v.paused : {} }; } catch { return { paused: {} }; }
}

/** What each agent is waiting on you for. Counts only. */
async function waitingCounts(env) {
  const n = async (sql) => (await env.DB.prepare(sql).first().catch(() => null))?.n || 0;
  const [photos, videos, sopDrafts] = await Promise.all([
    n("SELECT COUNT(*) AS n FROM social_media WHERE status IN ('new','ready') AND kind = 'photo'"),
    n("SELECT COUNT(*) AS n FROM social_media WHERE status IN ('new','ready') AND kind = 'video'"),
    // An SOP or policy whose draft was saved after its last published version (or that has never been published).
    n(`SELECT COUNT(*) AS n FROM sops s WHERE s.archived_at IS NULL AND s.draft_updated_at IS NOT NULL
         AND s.draft_updated_at > COALESCE((SELECT MAX(published_at) FROM sop_versions v WHERE v.sop_id = s.id), '')`)
  ]);
  const inbox = await inboxCounts(env).catch(() => ({ leads: 0, waiting: 0 })); // update 122
  const { workOrderCounts } = await import("../lib/workorders.js"); // update 126: job sheets to set up
  const wo = await workOrderCounts(env).catch(() => ({ jobs: 0 }));
  return { marketing: photos, video: videos, operations: sopDrafts + wo.jobs, workOrders: wo.jobs, support: inbox.waiting, inbox: inbox.waiting, lead: inbox.leads };
}

const monthStart = (iso) => iso.slice(0, 8) + "01";
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const $ = (n) => "$" + Math.round(Number(n || 0)).toLocaleString("en-AU");

export function registerAgentRoutes(router) {
  // The short link: boomapests.com/chief-of-staff (the sign-in page brings you back here first).
  router.get("/chief-of-staff", async ({ user }) => {
    requireRole(user, "admin");
    return new Response(null, { status: 302, headers: { Location: "/forms/#/ai-team/barry", "Cache-Control": "no-store" } });
  });

  // The org chart: who is on, and what each is waiting on you for.
  router.get("/api/agents", async ({ env, user }) => {
    requireRole(user, "admin");
    const [s, waiting, xero] = await Promise.all([agentSettings(env), waitingCounts(env), financeAccess(env).catch(() => ({ connected: false }))]);
    return json({ success: true, paused: s.paused, waiting, xero });
  });

  // Barry: today's priorities (the same numbers as the home screen) and the round-up from every agent.
  router.get("/api/barry", async ({ env, user }) => {
    requireRole(user, "admin");
    const s = await agentSettings(env);
    if (s.paused.barry) return json({ success: true, paused: true, checkedAt: new Date().toISOString() });
    const [home, waiting] = await Promise.all([homeData(env, user), waitingCounts(env)]);
    return json({ success: true, paused: false, checkedAt: new Date().toISOString(), home, waiting });
  });

  // Finance: money in and money out, and where money may be leaking. Read-only – every Xero call here is a GET.
  // The "leaks" are plain rules anyone can check (no AI): an expense that jumped, bills overdue, regular payments, unbilled work.
  router.get("/api/agents/finance", async ({ env, user, url }) => {
    requireRole(user, "admin");
    const s = await agentSettings(env), access = await financeAccess(env);
    const out = { success: true, paused: Boolean(s.paused.finance), access, checkedAt: new Date().toISOString() };
    if (out.paused) return json(out);
    const today = brisbaneToday(), weekAhead = new Date(Date.parse(today + "T00:00:00Z") + 7 * 864e5).toISOString().slice(0, 10);
    const tryIt = async (fn) => { try { return { ok: true, data: await fn() }; } catch (e) { return { ok: false, message: e.message || "Couldn't read Xero." }; } };
    // Booma's own side: work done but not billed, and money customers owe.
    const home = await homeData(env, user).catch(() => null);
    if (home) out.booma = { jobsNotInvoiced: home.attention.jobsNotInvoiced || 0, uninvoicedReports: home.attention.uninvoicedReports || 0,
      overdueCount: home.attention.overdueInvoices || 0, overdueTotal: home.attention.overdueTotal || 0, owing: home.money?.owing || 0,
      draftInvoicesTotal: home.attention.draftInvoicesTotal || 0, draftInvoices: home.attention.draftInvoices || 0 };
    if (!access.connected) return json(out);

    // Four periods: the three full months before this one, then this month so far.
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    const periods = [3, 2, 1].map((k) => [new Date(Date.UTC(y, m - 1 - k, 1)).toISOString().slice(0, 10), new Date(Date.UTC(y, m - k, 0)).toISOString().slice(0, 10)]).concat([[monthStart(today), today]]);
    const flags = [];
    // Update 120: Booma Pest Control only – worked out from Xero's own transactions (GET only), cached 15 minutes.
    let biz;
    try { biz = await bpcFinance(env, today, periods, url.searchParams.get("refresh") === "1"); }
    catch (e) { out.business = { error: e.message || "Couldn't read Xero." }; }
    if (biz) {
      const { summary, views, billsOwing, divisionChoices, cachedAt } = biz;
      out.business = summary; out.divisionChoices = divisionChoices; out.cachedAt = cachedAt;
      if (!summary.division) out.business.needDivision = true;
      // Bills owing (Pest Control's, plus any with no division – flagged)
      const list = billsOwing;
      const overdue = list.filter((b) => b.due && b.due < today), soon = list.filter((b) => b.due && b.due >= today && b.due <= weekAhead);
      out.bills = { count: list.length, total: r2(list.reduce((t, b) => t + b.amountDue, 0)), untagged: list.filter((b) => b.untagged).length,
        overdueCount: overdue.length, overdueTotal: r2(overdue.reduce((t, b) => t + b.amountDue, 0)),
        dueWeekCount: soon.length, dueWeekTotal: r2(soon.reduce((t, b) => t + b.amountDue, 0)),
        next: overdue.concat(soon).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 8) };
      if (overdue.length) flags.push({ kind: "bills", level: "warn", text: overdue.length + (overdue.length === 1 ? " bill is" : " bills are") + " overdue", amount: out.bills.overdueTotal, why: "Late bills can bring fees or stop supply." });
      // Money in and out, last three full months and this month so far (ex GST, Pest Control only)
      const { months, rows } = views;
      out.profitLoss = { months, accounts: rows.slice(0, 25), bpcOnly: true };
      for (const a of rows) {
        const before = (a.amounts[0] + a.amounts[1]) / 2, last = a.amounts[2];
        if (last - before >= 200 && last >= before * 1.3) flags.push({ kind: "jump", level: "warn", text: a.account + " went up last month", amount: r2(last - before), why: "Last month " + $(last) + ", about " + $(before) + " a month before that." });
      }
      const lm = months[2];
      if (lm.net < 0 && (lm.income || lm.expenses)) flags.push({ kind: "loss", level: "danger", text: "Last month cost more than it brought in", amount: r2(-lm.net), why: "Income " + $(lm.income) + ", expenses " + $(lm.expenses) + " (Booma Pest Control, ex GST)." });
      out.spend = views.spend; out.regular = views.regular;
      const regularTotal = r2(out.regular.reduce((t, x) => t + x.monthly, 0));
      if (out.regular.length) flags.push({ kind: "regular", level: "info", text: out.regular.length + " regular payments, about " + $(regularTotal) + " a month", amount: null, sortAmount: regularTotal, why: "Check each one is still needed and on the best price." });
      // GST and tagging reminders
      const g = summary.gst;
      if (g.abn.current.net > 0) flags.push({ kind: "gst", level: "info", text: "Put aside about " + $(g.abn.current.net) + " for GST (" + g.period.label + ")", amount: g.abn.current.net, why: "Whole ABN so far this BAS period, due " + new Date(g.period.due + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) + ". An estimate – your BAS agent confirms it." });
      if (summary.untagged.count) flags.push({ kind: "untagged", level: "warn", text: summary.untagged.count + " Xero lines this year have no division", amount: r2(summary.untagged.expenses + summary.untagged.income), why: "They aren't counted for Booma Pest Control until they're tagged in Xero." });
    }
    if (out.booma) {
      if (out.booma.jobsNotInvoiced) flags.push({ kind: "unbilled", level: "danger", text: out.booma.jobsNotInvoiced + " completed " + (out.booma.jobsNotInvoiced === 1 ? "job" : "jobs") + " not invoiced", amount: null, why: "Work done that hasn't been billed.", href: "#/jobs/uninvoiced" });
      if (out.booma.overdueCount) flags.push({ kind: "owed", level: "warn", text: out.booma.overdueCount + " customer " + (out.booma.overdueCount === 1 ? "invoice" : "invoices") + " overdue", amount: out.booma.overdueTotal, why: "Money you're owed that's late.", href: "#/invoices/overdue" });
    }
    const rank = { danger: 0, warn: 1, info: 2 };
    out.flags = flags.sort((a, b) => rank[a.level] - rank[b.level] || (b.amount || b.sortAmount || 0) - (a.amount || a.sortAmount || 0));
    return json(out);
  });

  // Update 120: which Xero tracking option is Booma Pest Control (saved in Booma; nothing is written to Xero).
  router.put("/api/agents/finance/division", async ({ env, user, request }) => {
    requireRole(user, "admin");
    const b = await request.json().catch(() => ({}));
    const category = String(b.category || "").slice(0, 100), option = String(b.option || "").slice(0, 100);
    if (!category || !option) throw new HttpError(400, "Choose the tracking category and the Booma Pest Control option.");
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('finance_division', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ category, option })).run();
    await env.DB.prepare("DELETE FROM app_settings WHERE key = 'finance_bpc_cache'").run();
    return json({ success: true, division: { category, option } });
  });

  // The owner's on/off switch for an agent (and, update 120, the Finance division choice and its 15-minute cache).
  router.post("/api/agents/:key/pause", async ({ env, user, params, request }) => {
    requireRole(user, "admin");
    if (!AGENT_KEYS.includes(params.key)) throw new HttpError(404, "No such agent.");
    const b = await request.json().catch(() => ({}));
    const s = await agentSettings(env);
    if (b.paused) s.paused[params.key] = true; else delete s.paused[params.key];
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('ai_agents', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ paused: s.paused })).run();
    return json({ success: true, paused: s.paused });
  });
}
