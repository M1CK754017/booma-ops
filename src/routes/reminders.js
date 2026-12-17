/*
 * Reminder rules (update 48): Settings › Reminders.
 *
 * Each rule: job type, when (before a planned visit / before a booked job / after a completed job / when a service
 * is due), how long (hours, days, weeks, months), send time, action (SMS, email, both, or a task), and the message.
 * runReminders() runs every hour from the cron trigger. Each rule acts once per visit/job/service (reminder_log),
 * never on a Sunday or outside 7am–7pm, at most one reminder SMS per customer per day, and stops by itself when
 * the visit is booked, the job is cancelled, or (for after-job/service-due rules) another job is already booked.
 * Reminders start paused (Settings › Reminders › Turn reminders on).
 */
import { HttpError, json, readJson, newId, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { businessFromEnv } from "./forms.js";
import { customerForContact } from "./contact.js";
import { siteById, siteContactId } from "./sites.js";
import { addDays, addMonths } from "./jobs.js";
import { scheduleRange, listUsers } from "./schedule.js";
import { confirmLink, addTask } from "./planned.js";
import { jobNumber } from "../lib/jobnumbers.js";
import { JOB_TYPES, matchesJobType } from "../lib/jobtypes.js";
import { sendSms, sendEmail, createExternalTask, textToEmailHtml } from "../lib/messaging.js";

const H = 3600e3, DAY = 864e5, GRACE = 3 * DAY;
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "");
const atLocal = (date, time) => Date.parse(`${date}T${time || "09:00"}:00+10:00`);
const localDate = (ms) => new Date(ms + 10 * H).toISOString().slice(0, 10);
const localTime = (ms) => new Date(ms + 10 * H).toISOString().slice(11, 16);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();
const fmtDay = (d) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }) : "");
const t12 = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };

export const ANCHORS = [
  ["before_planned", "Before a planned visit", "Recurring visits not booked yet"],
  ["before_job", "Before a booked job", "Confirmed jobs in the calendar"],
  ["after_job", "After a completed job", "From the service date"],
  ["service_due", "Before a service is due", "From the next-service-due date set when the job was completed"]
];
export const ACTIONS = [["sms", "SMS"], ["email", "Email"], ["sms_email", "SMS + Email"], ["task", "Task (To do)"]];
export const UNITS = ["hours", "days", "weeks", "months"];
export const FILL_INS = ["first name", "name", "service", "date", "time", "technician", "address", "job number", "confirm link", "business", "phone"];

export async function remindersOn(env) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'reminders_on'").first();
  return r?.value === "1";
}

const ruleShape = (r) => r && ({ id: r.id, name: r.name, jobType: r.job_type, recurring: r.recurring, anchor: r.anchor, offsetValue: r.offset_value, offsetUnit: r.offset_unit,
  sendTime: r.send_time, action: r.action, recipient: r.recipient, skipIfBooked: Boolean(r.skip_if_booked), ghlTask: Boolean(r.ghl_task), ghlAssignee: r.ghl_assignee || "",
  subject: r.subject || "", message: r.message, active: Boolean(r.active), sort: r.sort });

function ruleFields(b) {
  const f = {
    name: clip(b.name, 80), job_type: JOB_TYPES.some((t) => t[0] === b.jobType) ? b.jobType : "all",
    recurring: ["any", "recurring", "one-off"].includes(b.recurring) ? b.recurring : "any",
    anchor: ANCHORS.some((a) => a[0] === b.anchor) ? b.anchor : null, offset_value: parseInt(b.offsetValue, 10),
    offset_unit: UNITS.includes(b.offsetUnit) ? b.offsetUnit : "days", send_time: isTime(b.sendTime) ? b.sendTime : "09:00",
    action: ACTIONS.some((a) => a[0] === b.action) ? b.action : "sms", recipient: b.recipient === "site" ? "site" : "customer",
    skip_if_booked: b.skipIfBooked === false ? 0 : 1, ghl_task: b.ghlTask ? 1 : 0, ghl_assignee: clip(b.ghlAssignee, 100) || null,
    subject: clip(b.subject, 200) || null, message: clip(b.message, 1500), active: b.active === false ? 0 : 1
  };
  if (!f.name) throw new HttpError(400, "Give the reminder a name.");
  if (!f.anchor) throw new HttpError(400, "Choose when the reminder goes out.");
  if (!(f.offset_value >= 0 && f.offset_value <= (f.offset_unit === "hours" ? 720 : f.offset_unit === "months" ? 36 : 400))) throw new HttpError(400, "Enter how long before or after.");
  if (f.offset_unit === "hours" && f.anchor !== "before_job") throw new HttpError(400, "Hours only work for “Before a booked job”. Use days, weeks or months.");
  if (f.offset_unit === "hours" && f.offset_value > 720) throw new HttpError(400, "Hours can be up to 720 (30 days).");
  if (f.anchor === "before_job" && f.offset_unit !== "hours" && (f.offset_unit === "months" || (f.offset_unit === "weeks" && f.offset_value > 4) || (f.offset_unit === "days" && f.offset_value > 30)))
    throw new HttpError(400, "“Before a booked job” can be up to 30 days before.");
  const [hh] = f.send_time.split(":").map(Number);
  if (hh < 7 || hh >= 19) throw new HttpError(400, "Choose a send time between 7am and 7pm.");
  if (!f.message) throw new HttpError(400, "Type the message.");
  if ((f.action === "email" || f.action === "sms_email") && !f.subject) throw new HttpError(400, "Add an email subject.");
  return f;
}

/** When a rule acts for a date (day/week/month rules: at the send time; never on a Sunday). */
function dueAtFor(rule, anchorDate, anchorTime, before) {
  const n = rule.offset_value, u = rule.offset_unit;
  if (u === "hours") {
    // keep hour-based reminders inside 7am–7pm and off Sundays (a Monday 8am job's "24 hours before" goes Saturday 8am)
    let t = atLocal(anchorDate, anchorTime) - n * H, d = localDate(t), hm = localTime(t);
    if (hm < "07:00") hm = "07:00"; else if (hm >= "19:00") hm = "18:00";
    if (dow(d) === 0) d = addDays(d, -1);
    return atLocal(d, hm);
  }
  const sign = before ? -1 : 1;
  let d = u === "months" ? addMonths(anchorDate, sign * n) : addDays(anchorDate, sign * n * (u === "weeks" ? 7 : 1));
  if (dow(d) === 0) d = addDays(d, before ? -1 : 1);   // Sunday → Saturday before, Monday after
  return atLocal(d, rule.send_time);
}

export function fillIn(text, v) {
  return String(text || "").replace(/\{\s*([a-z _]+?)\s*\}/gi, (m, k) => {
    const key = k.toLowerCase().replace(/_/g, " ");
    return Object.prototype.hasOwnProperty.call(v, key) ? String(v[key] ?? "") : m;
  }).replace(/[ \t]+([.,!?])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
}
const serviceName = (title, customerName) => {
  let s = String(title || "service");
  if (customerName) s = s.replace(new RegExp("\\s*[-–·:]\\s*" + customerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "i"), "");
  s = s.replace(/\s*[-–]\s*[A-Z][^-–]*$/, "").trim() || "service";
  return /service|inspection|treatment|check|control|baiting/i.test(s) ? s.toLowerCase() : s.toLowerCase() + " service";
};

/**
 * Everything each active rule would act on. mode "run": due now (within the last 3 days) and not done yet.
 * mode "preview": coming up in the next `days` days.
 */
export async function candidates(env, rules, { now, mode, days = 60, contactId = null }) {
  const today = localDate(now), out = [];
  const windowOk = (dueAt) => (mode === "run" ? dueAt <= now && dueAt > now - GRACE : dueAt > now && dueAt <= now + days * DAY);
  const need = (a) => rules.some((r) => r.anchor === a);

  // later bookings per contact (for "skip if another job is booked")
  const laterBooked = async (contactId, afterDate) => {
    const a = await env.DB.prepare("SELECT 1 FROM job_records WHERE contact_id = ? AND job_date > ? AND completed_at IS NULL LIMIT 1").bind(contactId, afterDate).first();
    const b = await env.DB.prepare("SELECT 1 FROM job_records WHERE contact_id = ? AND completed_on > ? LIMIT 1").bind(contactId, afterDate).first();
    const c = await env.DB.prepare("SELECT 1 FROM planned_visits WHERE contact_id = ? AND status = 'planned' LIMIT 1").bind(contactId).first();
    return Boolean(a || b || c);
  };

  if (need("before_planned")) {
    const { results } = await env.DB.prepare(`SELECT v.*, c.name AS customer_name FROM planned_visits v LEFT JOIN customers c ON c.id = v.customer_id
      WHERE v.status = 'planned' AND v.date BETWEEN ? AND ?${contactId ? " AND v.contact_id = ?" : ""}`).bind(addDays(today, -3), addDays(today, 430), ...(contactId ? [contactId] : [])).all();
    for (const r of rules.filter((x) => x.anchor === "before_planned")) {
      if (r.recurring === "one-off") continue;
      for (const v of results) {
        if (!matchesJobType(r.job_type, v.title)) continue;
        const dueAt = dueAtFor(r, v.date, v.start_time, true);
        if (!windowOk(dueAt)) continue;
        out.push({ rule: r, key: "pv:" + v.id, dueAt, contactId: v.contact_id, customerId: v.customer_id, customerName: v.customer_name || "", siteId: v.site_id,
          plannedId: v.id, visit: v, title: v.title, date: v.date, time: v.start_time, technicianId: v.technician_id, address: v.address || "" });
      }
    }
  }

  if (need("before_job")) {
    const rs = rules.filter((x) => x.anchor === "before_job");
    const maxDays = Math.min(40, Math.max(...rs.map((r) => (r.offset_unit === "hours" ? Math.ceil(r.offset_value / 24) : r.offset_unit === "weeks" ? r.offset_value * 7 : r.offset_value))) + 2);
    const sr = await scheduleRange(env, addDays(today, -1), addDays(today, mode === "run" ? maxDays : Math.min(44, maxDays + days)));
    const techName = new Map(sr.technicians.map((t) => [t.id, t.name]));
    for (const r of rs) {
      for (const j of sr.jobs) {
        if (j.cancelled || j.status !== "confirmed" || j.completed || !j.contactId) continue;
        if (contactId && j.contactId !== contactId) continue; // update 125: one customer's look-ahead
        if (!matchesJobType(r.job_type, j.title + " " + j.calendar)) continue;
        if (r.recurring === "recurring" && !j.seriesId) continue;
        if (r.recurring === "one-off" && j.seriesId) continue;
        const dueAt = dueAtFor(r, j.date, j.start, true);
        if (!windowOk(dueAt) || dueAt >= j.startMs) continue;
        // a job booked after its reminder time (e.g. booked this morning for this afternoon) doesn't get one
        if (mode === "run") { const rec = await env.DB.prepare("SELECT created_at FROM job_records WHERE appointment_id = ?").bind(j.id).first(); if (rec && Date.parse(rec.created_at) > dueAt) continue; }
        out.push({ rule: r, key: "job:" + j.id, dueAt, contactId: j.contactId, appointmentId: j.id, title: j.title, date: j.date, time: j.start,
          technicianName: techName.get(j.technicianId) || j.technician || "", address: j.address || "", jobNumber: j.jobNumber || "" });
      }
    }
  }

  if (need("after_job") || need("service_due")) {
    const { results } = await env.DB.prepare(`SELECT r.*, c.id AS cust_id, c.name AS customer_name FROM job_records r LEFT JOIN customers c ON c.ghl_contact_id = r.contact_id
      WHERE r.completed_at IS NOT NULL AND r.completed_on >= ?${contactId ? " AND r.contact_id = ?" : ""}`).bind(addDays(today, -1200), ...(contactId ? [contactId] : [])).all();
    // only the latest completed job per customer per job type counts for "service due"
    for (const r of rules.filter((x) => x.anchor === "after_job" || x.anchor === "service_due")) {
      const seen = new Set();
      const rows = [...results].sort((a, b) => String(b.completed_on).localeCompare(String(a.completed_on)));
      for (const j of rows) {
        const text = (j.title || "") + " " + (j.service_type || "");
        if (!matchesJobType(r.job_type, text)) continue;
        if (r.recurring === "recurring" && !j.series_id) continue;
        if (r.recurring === "one-off" && j.series_id) continue;
        let dueAt, key;
        if (r.anchor === "after_job") { dueAt = dueAtFor(r, j.completed_on, null, false); key = "done:" + j.appointment_id; }
        else {
          if (!j.next_due || seen.has(j.contact_id)) continue;
          seen.add(j.contact_id);
          dueAt = dueAtFor(r, j.next_due, null, true); key = "due:" + j.contact_id + ":" + j.next_due;
        }
        if (!windowOk(dueAt)) continue;
        if (r.skip_if_booked && await laterBooked(j.contact_id, j.completed_on)) continue;
        out.push({ rule: r, key, dueAt, contactId: j.contact_id, customerId: j.cust_id, customerName: j.customer_name || "", siteId: j.site_id, appointmentId: j.appointment_id,
          title: j.title || j.service_type || "service", date: r.anchor === "service_due" ? j.next_due : j.completed_on, time: "", jobNumber: jobNumber(j.job_seq) });
      }
    }
  }
  return out.sort((a, b) => a.dueAt - b.dueAt);
}

export async function fillsFor(env, origin, c, customer) {
  const biz = businessFromEnv(env);
  let link = "";
  if (c.visit && /\{\s*confirm[ _]link\s*\}/i.test((c.rule.message || "") + (c.rule.subject || ""))) link = await confirmLink(env, origin, c.visit);
  else if (c.plannedId && !c.visit) link = origin.replace(/\/+$/, "") + "/v/XXXXXXXX";   // preview: the real link is made when it's sent
  let tech = c.technicianName || "";
  if (!tech && c.technicianId) { try { tech = ((await listUsers(env)) || []).find((u) => u.id === c.technicianId)?.name || ""; } catch { /* no name */ } }
  return {
    "first name": String(customer.name || c.customerName || "").split(" ")[0] || "there", name: customer.name || c.customerName || "",
    service: serviceName(c.title, customer.name || c.customerName), date: fmtDay(c.date), time: t12(c.time), technician: tech.split(" ")[0] || "our technician",
    address: c.address || customer.address || "", "job number": c.jobNumber || "", "confirm link": link, business: biz.name || "Booma Pest Control", phone: biz.phone || ""
  };
}

/** Act on one candidate. Returns { status, detail }. */
async function act(env, origin, c, { test = null } = {}) {
  const r = c.rule;
  const customer = test ? test.customer : c.customerId ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(c.customerId).first() || await customerForContact(env, c.contactId) : await customerForContact(env, c.contactId);
  if (!customer) return { status: "skipped", detail: "Customer not found" };
  // Update 121/126: a company's customer (e.g. Conquest's) gets no texts or emails from Booma at all – the company deals with them
  // (Michael, 18 Dec 2026). To do tasks for the office still happen.
  if (customer.owner_company_id && r.action !== "task") return { status: "skipped", detail: "Belongs to a company – the company contacts them" };
  const v = await fillsFor(env, origin, c, customer);
  const text = fillIn(r.message, v), subject = fillIn(r.subject || "", v);
  if (r.action === "task") {
    if (test) return { status: "sent", detail: "Task: " + text };
    let ghlTaskId = null;
    if (r.ghl_task) { try { ghlTaskId = await createExternalTask(env, { contactId: c.contactId, title: text.slice(0, 200), body: text, dueAt: new Date(c.dueAt).toISOString(), assignedTo: r.ghl_assignee || undefined }); } catch (err) { console.error("HighLevel task failed", String(err?.message || err)); } }
    await addTask(env, { title: text.slice(0, 200), detail: text.length > 200 ? text : "", customerId: customer.id, contactId: c.contactId, plannedId: c.plannedId, appointmentId: c.appointmentId, ruleId: r.id, dueDate: localDate(c.dueAt), ghlTaskId });
    return { status: "sent", detail: "Task added" };
  }
  // who it goes to
  let to = test ? test.contactId : customer.ghl_contact_id || c.contactId, phone = customer.phone, email = customer.email;
  if (!test && r.recipient === "site" && c.siteId) {
    const site = await siteById(env, c.siteId);
    if (site && site.contact_name && (site.contact_phone || site.contact_email)) { to = await siteContactId(env, site); phone = site.contact_phone; email = site.contact_email; v["first name"] = site.contact_name.split(" ")[0]; }
  }
  if (!to) return { status: "skipped", detail: "Not linked to HighLevel" };
  const sent = [];
  if ((r.action === "sms" || r.action === "sms_email") && (phone || test)) { await sendSms(env, { contactId: to, text: fillIn(r.message, v) }); sent.push("SMS"); }
  if ((r.action === "email" || r.action === "sms_email") && (email || test)) {
    const b = businessFromEnv(env);
    await sendEmail(env, { contactId: to, subject: fillIn(r.subject || "", v), html: textToEmailHtml(fillIn(r.message, v)) + `<p>Kind regards,<br>${b.name}<br>${b.phone}</p>` });
    sent.push("email");
  }
  return sent.length ? { status: "sent", detail: sent.join(" + ") } : { status: "skipped", detail: "No mobile or email" };
}

/** The hourly run. */
export async function runReminders(env, origin, { now = Date.now() } = {}) {
  if (!(await remindersOn(env))) return { paused: true };
  const { results: rules } = await env.DB.prepare("SELECT * FROM reminder_rules WHERE active = 1 ORDER BY sort").all();
  if (!rules.length) return { rules: 0 };
  const list = await candidates(env, rules, { now, mode: "run" });
  const todayStart = new Date(Date.parse(localDate(now) + "T00:00:00+10:00")).toISOString();
  const hourNow = Number(localTime(now).slice(0, 2));
  let sent = 0, skipped = 0, failed = 0, held = 0;
  for (const c of list) {
    // quiet hours: only 7am–7pm, never Sunday (hour-based reminders wait until 7am)
    if (hourNow < 7 || hourNow >= 19 || dow(localDate(now)) === 0) { held++; continue; }
    // one reminder SMS per customer per day
    if (c.rule.action === "sms" || c.rule.action === "sms_email") {
      const already = await env.DB.prepare("SELECT 1 FROM reminder_log WHERE contact_id = ? AND status = 'sent' AND action IN ('sms','sms_email') AND sent_at >= ? LIMIT 1").bind(c.contactId, todayStart).first();
      if (already) { held++; continue; }
    }
    const id = newId("rl");
    const claim = await env.DB.prepare(`INSERT OR IGNORE INTO reminder_log (id, rule_id, target_key, customer_id, contact_id, appointment_id, planned_id, action, status, due_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sending', ?)`)
      .bind(id, c.rule.id, c.key, c.customerId || null, c.contactId, c.appointmentId || null, c.plannedId || null, c.rule.action, new Date(c.dueAt).toISOString()).run();
    if (!claim.meta.changes) continue;   // already done (or another run is doing it)
    try {
      const r = await act(env, origin, c);
      const cust = c.customerId || (await env.DB.prepare("SELECT id FROM customers WHERE ghl_contact_id = ?").bind(c.contactId).first())?.id || null;
      await env.DB.prepare("UPDATE reminder_log SET status = ?, detail = ?, customer_id = ?, sent_at = ? WHERE id = ?").bind(r.status, r.detail, cust, nowIso(), id).run();
      if (r.status === "sent") sent++; else skipped++;
    } catch (err) {
      failed++;
      await env.DB.prepare("UPDATE reminder_log SET status = 'failed', detail = ? WHERE id = ?").bind(String(err?.message || err).slice(0, 300), id).run();
      console.error("Reminder failed", c.rule.name, c.key, String(err?.message || err));
    }
  }
  return { sent, skipped, failed, held, considered: list.length };
}

// ---------- Settings › Reminders ----------
export function registerReminderRoutes(router) {
  router.get("/api/settings/reminders", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare("SELECT * FROM reminder_rules ORDER BY sort, created_at").all();
    let staff = [];
    try { staff = ((await listUsers(env)) || []).map((u) => ({ id: u.id, name: u.name })); } catch { /* HighLevel users unavailable */ }
    return json({ success: true, on: await remindersOn(env), rules: results.map(ruleShape), jobTypes: JOB_TYPES, anchors: ANCHORS, actions: ACTIONS, units: UNITS, fillIns: FILL_INS, staff });
  });
  router.put("/api/settings/reminders/on", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const on = (await readJson(request)).on === true;
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('reminders_on', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(on ? "1" : "0").run();
    // Turning on doesn't catch up on old reminders: anything due before now is marked as skipped.
    if (on) {
      const { results: rules } = await env.DB.prepare("SELECT * FROM reminder_rules WHERE active = 1").all();
      const past = await candidates(env, rules, { now: Date.now(), mode: "run" });
      for (const c of past) await env.DB.prepare(`INSERT OR IGNORE INTO reminder_log (id, rule_id, target_key, contact_id, action, status, detail, due_at) VALUES (?, ?, ?, ?, ?, 'skipped', 'Due before reminders were turned on', ?)`)
        .bind(newId("rl"), c.rule.id, c.key, c.contactId, c.rule.action, new Date(c.dueAt).toISOString()).run();
    }
    return json({ success: true, on });
  });
  router.post("/api/settings/reminders", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const f = ruleFields(await readJson(request)), id = newId("rr");
    const sort = ((await env.DB.prepare("SELECT MAX(sort) AS m FROM reminder_rules").first())?.m || 0) + 10;
    await env.DB.prepare(`INSERT INTO reminder_rules (id, name, job_type, recurring, anchor, offset_value, offset_unit, send_time, action, recipient, skip_if_booked, ghl_task, ghl_assignee, subject, message, active, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, f.name, f.job_type, f.recurring, f.anchor, f.offset_value, f.offset_unit, f.send_time, f.action, f.recipient,
      f.skip_if_booked, f.ghl_task, f.ghl_assignee, f.subject, f.message, f.active, sort).run();
    await skipPast(env, id);
    return json({ success: true, rule: ruleShape(await env.DB.prepare("SELECT * FROM reminder_rules WHERE id = ?").bind(id).first()) }, 201);
  });
  router.put("/api/settings/reminders/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin");
    const f = ruleFields(await readJson(request));
    const r = await env.DB.prepare(`UPDATE reminder_rules SET name = ?, job_type = ?, recurring = ?, anchor = ?, offset_value = ?, offset_unit = ?, send_time = ?, action = ?, recipient = ?, skip_if_booked = ?,
      ghl_task = ?, ghl_assignee = ?, subject = ?, message = ?, active = ?, updated_at = ? WHERE id = ?`).bind(f.name, f.job_type, f.recurring, f.anchor, f.offset_value, f.offset_unit, f.send_time, f.action,
      f.recipient, f.skip_if_booked, f.ghl_task, f.ghl_assignee, f.subject, f.message, f.active, nowIso(), params.id).run();
    if (!r.meta.changes) throw new HttpError(404, "Reminder not found.");
    await skipPast(env, params.id);
    return json({ success: true, rule: ruleShape(await env.DB.prepare("SELECT * FROM reminder_rules WHERE id = ?").bind(params.id).first()) });
  });
  router.delete("/api/settings/reminders/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    await env.DB.prepare("DELETE FROM reminder_rules WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });

  // Who a rule will reach next (next 60 days), with the message each would get.
  router.get("/api/settings/reminders/:id/preview", async ({ env, params, url, user }) => {
    requireRole(user, "admin", "office");
    const r = await env.DB.prepare("SELECT * FROM reminder_rules WHERE id = ?").bind(params.id).first();
    if (!r) throw new HttpError(404, "Reminder not found.");
    const list = (await candidates(env, [r], { now: Date.now(), mode: "preview", days: 60 })).slice(0, 10);
    const out = [];
    for (const c of list) {
      const cust = c.customerId ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(c.customerId).first() : await env.DB.prepare("SELECT * FROM customers WHERE ghl_contact_id = ?").bind(c.contactId).first();
      const v = await fillsFor(env, url.origin, { ...c, visit: null }, cust || { name: c.customerName });
      out.push({ when: new Date(c.dueAt).toISOString(), customer: (cust && cust.name) || c.customerName || "Customer", for: c.title, date: c.date, message: fillIn(r.message, v) });
    }
    return json({ success: true, upcoming: out });
  });

  // "Send me a test": to the signed-in user's own HighLevel contact, filled in with example details.
  router.post("/api/settings/reminders/:id/test", async ({ env, params, url, user }) => {
    requireRole(user, "admin", "office");
    const r = await env.DB.prepare("SELECT * FROM reminder_rules WHERE id = ?").bind(params.id).first();
    if (!r) throw new HttpError(404, "Reminder not found.");
    const me = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
    if (r.action !== "task" && !me.ghl_contact_id) throw new HttpError(409, "Your user isn't linked to a HighLevel contact yet. Email yourself a job sheet once (Schedule › Job sheets), then try again.");
    const sample = { rule: r, title: "General pest – Example", date: addDays(brisbaneToday(), 7), time: "09:00", technicianName: me.name, address: "1 Example St, Sandgate", jobNumber: jobNumber(26000) };
    const res = await act(env, url.origin, sample, { test: { contactId: me.ghl_contact_id, customer: { name: me.name, phone: me.phone || "x", email: me.email } } });
    return json({ success: true, result: res });
  });

  // Reminder history for a customer (customer page).
  router.get("/api/customers/:id/reminders", async ({ env, params }) => {
    const { results } = await env.DB.prepare(`SELECT l.*, r.name AS rule_name FROM reminder_log l LEFT JOIN reminder_rules r ON r.id = l.rule_id
      WHERE l.customer_id = ? AND l.status IN ('sent','failed') ORDER BY l.sent_at DESC LIMIT 100`).bind(params.id).all();
    return json({ success: true, reminders: results.map((l) => ({ rule: l.rule_name || "Reminder", status: l.status, detail: l.detail, at: l.sent_at })) });
  });
}

/** A new or changed rule doesn't send for things that were already due: mark those as skipped. */
async function skipPast(env, ruleId) {
  const r = await env.DB.prepare("SELECT * FROM reminder_rules WHERE id = ? AND active = 1").bind(ruleId).first();
  if (!r) return;
  try {
    const past = await candidates(env, [r], { now: Date.now(), mode: "run" });
    for (const c of past) await env.DB.prepare(`INSERT OR IGNORE INTO reminder_log (id, rule_id, target_key, contact_id, action, status, detail, due_at) VALUES (?, ?, ?, ?, ?, 'skipped', 'Due before the rule was saved', ?)`)
      .bind(newId("rl"), r.id, c.key, c.contactId, r.action, new Date(c.dueAt).toISOString()).run();
  } catch (err) { console.error("Reminder skip-past failed", String(err?.message || err)); }
}
