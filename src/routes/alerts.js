/*
 * Update 99: (1) the 24-hour draft alert – a report still in draft a day after it was started becomes a To do task for the
 * office (chemical-use records need finishing promptly), and the task closes itself once the report is submitted or voided;
 * (2) the numbers on the phone's More tiles (GET /api/tiles).
 */
import { json, newId, nowIso } from "../lib/http.js";
import { getTemplate } from "../forms/engine.js";
import { sopsToSignCount } from "./sops.js";
import { hrToDoCount, licencesNeedingAttention } from "./hr.js";
import { leaveToApproveCount } from "./hr2.js";
import { hazchemProblemCount } from "./hazchem.js";
import { incidentsNeedingNotice } from "./incidents.js";

export const DRAFT_ALERT_HOURS = 24;
const LOOK_BACK_DAYS = 14; // drafts older than this when the alert first runs aren't turned into tasks (no flood of old ones)
const isManager = (u) => u && (u.role === "admin" || u.role === "office");

const clientOf = (data) => String(data.recipientCompany || data.clientName || data.builderName || data.siteAddress || "").trim();

/** Drafts started more than 24 hours ago (and not more than 14 days ago for new alerts). */
async function lateDrafts(env, now, { technicianId } = {}) {
  const cutoff = new Date(now.getTime() - DRAFT_ALERT_HOURS * 3600e3).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.template_key, s.technician_id, s.customer_id, s.appointment_id, s.data, s.created_at, u.name AS technician_name, c.name AS customer_name
       FROM form_submissions s LEFT JOIN users u ON u.id = s.technician_id LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.status = 'draft' AND s.archived_at IS NULL AND s.created_at <= ?` + (technicianId ? " AND s.technician_id = ?" : "") +
    " ORDER BY s.created_at").bind(...[cutoff, technicianId].filter(Boolean)).all();
  return results;
}

export async function lateDraftCount(env, user, now = new Date()) {
  return (await lateDrafts(env, now, { technicianId: isManager(user) ? null : user.id })).length;
}

/** Hourly (from the cron): make a To do task for each late draft once, and close tasks whose report is now done. */
export async function draftAlerts(env, now = new Date()) {
  let made = 0, closed = 0;
  const since = new Date(now.getTime() - LOOK_BACK_DAYS * 864e5).toISOString();
  const fmt = (iso) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  for (const d of await lateDrafts(env, now)) {
    const key = "draft24:" + d.id;
    if (await env.DB.prepare("SELECT key FROM hr_reminders WHERE key = ?").bind(key).first()) continue;
    if (d.created_at < since) continue;
    let data = {}; try { data = JSON.parse(d.data || "{}"); } catch { /* blank */ }
    const tpl = getTemplate(d.template_key), what = (tpl && (tpl.shortTitle || tpl.title)) || "Report";
    const client = d.customer_name || clientOf(data);
    const id = newId("tsk_");
    await env.DB.prepare("INSERT INTO tasks (id, title, detail, customer_id, appointment_id, due_date, status) VALUES (?, ?, ?, ?, ?, ?, 'open')").bind(
      id, `Report not finished: ${what}${client ? " – " + client : ""}`.slice(0, 200),
      `${d.technician_name || "The technician"} started it ${fmt(d.created_at)} and it's still a draft. Finish and submit it so the treatment ` +
      `record (products, rates, areas) is complete and the customer gets their report. Open it from Reports › In progress. This task closes itself once it's submitted.`,
      d.customer_id || null, d.appointment_id || null, new Date(now.getTime() + 10 * 3600e3).toISOString().slice(0, 10)).run();
    await env.DB.prepare("INSERT INTO hr_reminders (key, task_id, at) VALUES (?, ?, ?)").bind(key, id, nowIso()).run();
    made++;
  }
  // close the task once the report has been submitted, voided or archived
  const { results: open } = await env.DB.prepare(
    `SELECT r.task_id FROM hr_reminders r JOIN tasks t ON t.id = r.task_id
       LEFT JOIN form_submissions s ON s.id = substr(r.key, 9)
      WHERE r.key LIKE 'draft24:%' AND t.status = 'open' AND (s.id IS NULL OR s.status != 'draft' OR s.archived_at IS NOT NULL)`).all();
  for (const t of open) {
    await env.DB.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = 'booma' WHERE id = ? AND status = 'open'").bind(nowIso(), t.task_id).run();
    closed++;
  }
  return { made, closed };
}

export function registerAlertRoutes(router) {
  // Numbers for the tiles on the phone's More page. Each is best-effort: a failure just shows no number.
  router.get("/api/tiles", async ({ env, user }) => {
    const safe = (p) => p.catch(() => 0);
    const n = (sql, ...a) => safe(env.DB.prepare(sql).bind(...a).first().then((r) => (r && r.n) || 0));
    const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
    const out = { success: true, reportsLate: await safe(lateDraftCount(env, user)), sopsToSign: user.realUser ? 0 : await safe(sopsToSignCount(env, user)), hrToDo: await safe(hrToDoCount(env, user)) };
    if (isManager(user)) {
      out.todo = await n("SELECT COUNT(*) AS n FROM tasks WHERE status = 'open' AND (due_date IS NULL OR due_date <= ?)", today);
      out.invoicesOverdue = await n("SELECT COUNT(*) AS n FROM invoices WHERE status = 'awaiting_payment' AND due_date < ?", today);
      out.quotesOpen = await n("SELECT COUNT(*) AS n FROM quotes WHERE status = 'sent'");
      out.hazchem = await safe(hazchemProblemCount(env));
      out.incidents = await safe(incidentsNeedingNotice(env)); // update 101: incidents with a notice still to give // update 100: products missing an SDS/label or with an old SDS
    }
    if (user.role === "admin") {
      out.social = await n("SELECT COUNT(*) AS n FROM social_media WHERE status IN ('new','ready')");
      const lic = await safe(licencesNeedingAttention(env, 30)); out.hr = (Array.isArray(lic) ? lic.length : 0) + (await safe(leaveToApproveCount(env)));
    }
    return json(out);
  });
}
