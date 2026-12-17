/* Job schedule: a read-only calendar of HighLevel appointments, across every calendar and technician. */

import { HttpError, json } from "../lib/http.js";
import { leaveForSchedule } from "./hr2.js";
import { saveTermiteJob, cleanBuilding, cleanTermiteType } from "./termitejobs.js";
import { ghlFetch } from "../lib/ghl.js";
import { requireRole } from "../lib/auth.js";
import { readJson } from "../lib/http.js";
import { moveOpportunity, setOpportunityValue } from "../lib/pipeline.js";
import { createAgreement } from "./agreements.js";
import { createAdvice } from "./advice.js";
import { ensureJobNumbers, jobNumberFor } from "../lib/jobnumbers.js";
import { saveSiteFromBooking } from "./sites.js";
import { plannedInRange, markVisitBooked } from "./planned.js";
import { markAllocated } from "./allocate.js";

const BRISBANE_OFFSET_MS = 10 * 60 * 60 * 1000; // Queensland has no daylight saving
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const dayStartMs = (d) => Date.parse(d + "T00:00:00+10:00");
const text = (v) => (typeof v === "string" ? v.trim() : "");

function parseTime(v) {
  if (v == null || v === "") return NaN;
  if (typeof v === "number") return v;
  let ms = Date.parse(v);
  // "2026-11-17 09:00:00" (no zone) is Brisbane local time
  if (Number.isNaN(ms) || !/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(v))) ms = Date.parse(String(v).replace(" ", "T").replace(/([zZ]|[+-]\d{2}:?\d{2})$/, "") + "+10:00");
  return ms;
}
const localParts = (ms) => {
  const iso = new Date(ms + BRISBANE_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};

export async function listCalendars(env) {
  try {
    const data = await ghlFetch(env, "/calendars/?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID), { version: "2021-04-15" });
    const list = (data.calendars || []).filter((c) => c && c.id && c.isActive !== false).map((c) => {
      // Team calendars (round robin, collective, etc.) need a team member on every appointment.
      const team = (Array.isArray(c.teamMembers) ? c.teamMembers : []).map((m) => text(m && (m.userId || m.id))).filter(Boolean);
      return { id: c.id, name: text(c.name) || "Calendar", team, needsTechnician: team.length > 0, isDefault: c.id === env.GHL_CALENDAR_ID };
    });
    if (list.length) return list.slice(0, 15);
  } catch (err) {
    console.error("Calendar list unavailable, using the default calendar", String(err?.message || err));
  }
  if (!env.GHL_CALENDAR_ID) throw new HttpError(502, "HighLevel didn't return any calendars.");
  return [{ id: env.GHL_CALENDAR_ID, name: "Jobs", team: [], needsTechnician: false, isDefault: true }];
}

/** HighLevel's "assignedUserId is missing" in words a person can act on. */
export function friendlyGhlError(err, calendarName) {
  const msg = String(err?.message || "");
  if (/assignedUserId|team member/i.test(msg)) {
    return new HttpError(400, "Choose a technician. " + (calendarName ? "The “" + calendarName + "” calendar" : "This calendar") +
      " in HighLevel needs a team member on every job, and the technician must be one of that calendar's team members.");
  }
  return err;
}

export async function listUsers(env) {
  try {
    const data = await ghlFetch(env, "/users/?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID));
    return (data.users || []).map((u) => ({ id: u.id, name: text(u.name) || [u.firstName, u.lastName].filter(Boolean).join(" ") || "Technician", email: text(u.email).toLowerCase() }));
  } catch (err) {
    console.error("HighLevel users unavailable", String(err?.message || err));
    return null; // names unknown: fall back to calendar names
  }
}

// ---------- technician colours (update 49) ----------
export const TECH_PALETTE = ["#159447", "#2563eb", "#d97706", "#9333ea", "#dc2626", "#0891b2", "#be185d", "#4d7c0f", "#7c3aed", "#ea580c", "#0f766e", "#64748b"];
/** A "technician" that really means nobody yet: no id, or HighLevel's "To Be Allocated" placeholder user/calendar. */
export const isPlaceholderTech = (id, name) => !id || /to be allocated|unallocated|unassigned|^tba$|not allocated/i.test(String(name || ""));
export async function techColors(env) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'tech_colors'").first().catch(() => null);
  try { return JSON.parse(r?.value || "{}") || {}; } catch { return {}; }
}
/** Give every technician without a colour the next free one, and keep it (colours never shift as staff change). */
export async function ensureTechColors(env, techs) {
  const map = await techColors(env);
  let changed = false;
  for (const t of techs) {
    if (isPlaceholderTech(t.id, t.name) || map[t.id]) continue;
    const used = new Set(Object.values(map));
    map[t.id] = TECH_PALETTE.find((c) => !used.has(c)) || TECH_PALETTE[Object.keys(map).length % TECH_PALETTE.length];
    changed = true;
  }
  if (changed) await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('tech_colors', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(map)).run().catch(() => {});
  return map;
}
const initialsOf = (name) => String(name || "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

/** Every job on one day (all calendars), for clash checks. */
export async function dayJobs(env, date, calendars) {
  const startMs = dayStartMs(date), endMs = startMs + 24 * 60 * 60 * 1000 - 1;
  const results = await Promise.allSettled(calendars.map((c) =>
    ghlFetch(env, "/calendars/events?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID) + "&calendarId=" + encodeURIComponent(c.id) +
      "&startTime=" + startMs + "&endTime=" + endMs, { version: "2021-04-15" })));
  const out = [], seen = new Set();
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const e of r.value.events || r.value.appointments || []) {
      if (!e || !e.id || seen.has(e.id) || e.deleted) continue;
      seen.add(e.id);
      const status = text(e.appointmentStatus || e.status).toLowerCase();
      if (/cancel|invalid|no.?show/.test(status)) continue;
      const st = parseTime(e.startTime), en = parseTime(e.endTime);
      if (Number.isNaN(st)) continue;
      out.push({ id: e.id, userId: text(e.assignedUserId), startMs: st, endMs: Number.isNaN(en) ? st + 3600000 : en });
    }
  }
  return out;
}

/**
 * Where a job goes on a day: at the asked time, or, if the technician already has a job then,
 * straight after their jobs that run into that time ("next in sequence for that day").
 */
export function placeAfterClashes(jobs, techId, startMs, durationMs) {
  if (!techId) return { startMs, moved: false };
  const mine = jobs.filter((j) => j.userId === techId).sort((a, b) => a.startMs - b.startMs);
  let t = startMs, moved = false;
  for (let guard = 0; guard < 40; guard++) {
    const hit = mine.find((j) => j.startMs < t + durationMs && j.endMs > t);
    if (!hit) break;
    t = Math.max(...mine.filter((j) => j.startMs < t + durationMs && j.endMs > t).map((j) => j.endMs));
    moved = true;
  }
  return { startMs: t, moved };
}

export const isoLocal = (ms) => new Date(ms + BRISBANE_OFFSET_MS).toISOString().slice(0, 19) + "+10:00";
export const hhmm = (ms) => localParts(ms).time;

/** Create a HighLevel appointment. Status "new" shows in HighLevel as not confirmed. */
export async function createAppointment(env, { calendarId, contactId, startMs, endMs, title, address, notes, technicianId, status, calendarName }) {
  const body = {
    calendarId, locationId: env.GHL_LOCATION_ID, contactId, startTime: isoLocal(startMs), endTime: isoLocal(endMs),
    title: String(title || "Job").slice(0, 200), appointmentStatus: status || "confirmed", address: String(address || "").slice(0, 300),
    notes: String(notes || "").slice(0, 1000), ignoreFreeSlotValidation: true, ignoreDateRange: true, toNotify: false
  };
  if (technicianId && !String(technicianId).startsWith("cal:")) body.assignedUserId = technicianId;
  try {
    const created = await ghlFetch(env, "/calendars/events/appointments", { method: "POST", body, version: "2021-04-15" });
    return created.id || created.appointment?.id || null;
  } catch (err) { throw friendlyGhlError(err, calendarName); }
}

/** Move the customer's opportunity; never stops the booking if HighLevel refuses. */
/** Update 94: "$1,234.50", "1234.5" or 1234.5 → 1234.5; "" → null. Refuses negatives and silly amounts. */
export function parseJobValue(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 1e7) throw new HttpError(400, "Enter the job value as an amount, e.g. 250 or 1,250.50.");
  return Math.round(n * 100) / 100;
}

export async function tryPipeline(env, args) {
  try { const r = await moveOpportunity(env, args); return { ok: true, action: r.action }; }
  catch (err) { console.error("Pipeline step failed", String(err?.message || err)); return { ok: false, message: String(err?.message || err) }; }
}

/** Every job between two dates (Brisbane), with technician names and what Booma knows about each. Used by the schedule and job sheets. */
/**
 * Update 112: adds customerId and customerName (the Booma customer for the job's HighLevel contact) so the customer's name
 * can open their page. Jobs whose contact isn't in Booma keep only contactId (opened through #/customer/ghl/<id>).
 */
export async function attachCustomers(env, jobs) {
  const ids = [...new Set((jobs || []).filter((j) => j && j.contactId && !j.customerId).map((j) => j.contactId))];
  const map = new Map();
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    try {
      const { results } = await env.DB.prepare(`SELECT c.id, c.name, c.ghl_contact_id, co.name AS owner_name FROM customers c LEFT JOIN companies co ON co.id = c.owner_company_id WHERE c.ghl_contact_id IN (${part.map(() => "?").join(",")})`).bind(...part).all();
      for (const c of results) map.set(c.ghl_contact_id, c);
    } catch (err) { console.error("Customer names not added to jobs", String(err?.message || err)); }
  }
  for (const j of jobs || []) {
    const c = j && map.get(j.contactId);
    if (c) { j.customerId = c.id; if (!j.customerName) j.customerName = c.name; if (c.owner_name) j.ownerName = c.owner_name; } // update 121: a company's customer
  }
  return jobs;
}

export async function scheduleRange(env, from, to, { planned = false } = {}) {
    if (!isDate(from) || !isDate(to) || to < from) throw new HttpError(400, "Choose a valid date range.");
    const startMs = dayStartMs(from), endMs = dayStartMs(to) + 24 * 60 * 60 * 1000 - 1;
    if (endMs - startMs > 46 * 24 * 60 * 60 * 1000) throw new HttpError(400, "The schedule can show up to six weeks at a time.");

    const [calendars, users] = await Promise.all([listCalendars(env), listUsers(env)]);
    const userNames = new Map((users || []).map((u) => [u.id, u.name]));
    // Calendar team members HighLevel didn't include in the user list (e.g. agency-level users): look each up so they can be chosen.
    const missing = [...new Set(calendars.flatMap((c) => c.team || []))].filter((id) => !userNames.has(id)).slice(0, 20);
    const extra = await Promise.all(missing.map(async (id) => {
      try {
        const d = await ghlFetch(env, "/users/" + encodeURIComponent(id));
        const u = d.user || d;
        return { id, name: text(u.name) || [u.firstName, u.lastName].filter(Boolean).join(" ") || "Team member" };
      } catch (err) {
        return { id, name: "Team member " + id.slice(-4) };
      }
    }));
    extra.forEach((u) => { if (users !== null) userNames.set(u.id, u.name); });
    const staff = (users || []).concat(extra).sort((a, b) => a.name.localeCompare(b.name));
    const results = await Promise.allSettled(calendars.map((c) =>
      ghlFetch(env, "/calendars/events?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID) + "&calendarId=" + encodeURIComponent(c.id) +
        "&startTime=" + startMs + "&endTime=" + endMs, { version: "2021-04-15" })));
    if (results.every((r) => r.status === "rejected")) throw results[0].reason;

    const jobs = [], seen = new Set(), techs = new Map();
    results.forEach((r, i) => {
      if (r.status !== "fulfilled") return;
      for (const e of r.value.events || r.value.appointments || []) {
        if (!e || !e.id || seen.has(e.id) || e.deleted) continue;
        const s = parseTime(e.startTime), en = parseTime(e.endTime);
        if (Number.isNaN(s) || s < startMs || s > endMs) continue;
        seen.add(e.id);
        const status = text(e.appointmentStatus || e.appoinmentStatus || e.status).toLowerCase() || "confirmed";
        const userId = text(e.assignedUserId);
        // Technician = the HighLevel user the appointment is assigned to; if names can't be read, the calendar stands in.
        const techId = users === null ? "cal:" + calendars[i].id : userId;
        const techName = users === null ? calendars[i].name : userId ? userNames.get(userId) || "Technician" : "Unassigned";
        techs.set(techId, techName);
        const st = localParts(s), et = Number.isNaN(en) ? null : localParts(en);
        jobs.push({
          id: e.id, title: text(e.title) || "Job", date: st.date, start: st.time, end: et ? et.time : "", startMs: s,
          status, cancelled: /cancel|invalid|no.?show/.test(status),
          contactId: text(e.contactId), address: text(e.address), notes: text(e.notes).slice(0, 1000),
          technicianId: techId, technician: techName, calendar: calendars[i].name, calendarId: calendars[i].id
        });
      }
    });
    jobs.sort((a, b) => a.startMs - b.startMs);
    // Job numbers (update 45): every job gets one the first time Booma sees it. Never stops the schedule loading.
    try { const nums = await ensureJobNumbers(env, jobs); jobs.forEach((j) => { j.jobNumber = nums.get(j.id) || ""; }); }
    catch (err) { console.error("Job numbers failed", String(err?.message || err)); }
    // What Booma knows: completed, follow-up, part of a recurring series.
    if (jobs.length) {
      const ids = jobs.map((j) => j.id), recs = new Map();
      for (let k = 0; k < ids.length; k += 90) {
        const chunk = ids.slice(k, k + 90);
        const { results: rows } = await env.DB.prepare(
          `SELECT r.appointment_id, r.kind, r.series_id, r.series_index, r.completed_at, r.followup_due, s.job_count, s.frequency, r.job_value_cents, r.job_value_note
             FROM job_records r LEFT JOIN job_series s ON s.id = r.series_id WHERE r.appointment_id IN (${chunk.map(() => "?").join(",")})`
        ).bind(...chunk).all();
        rows.forEach((x) => recs.set(x.appointment_id, x));
      }
      // Invoice state for each job: linked directly, through its report, or a draft.
      const money = new Map(), invoiced = new Map(); // update 94: invoiced total per job
      for (let k = 0; k < ids.length; k += 90) {
        const chunk = ids.slice(k, k + 90), qs = chunk.map(() => "?").join(",");
        const { results: inv } = await env.DB.prepare(
          `SELECT COALESCE(i.appointment_id, r.appointment_id) AS appt, i.status, i.total FROM invoices i
             LEFT JOIN job_records r ON r.submission_id = i.submission_id AND i.submission_id IS NOT NULL
            WHERE i.status IN ('awaiting_payment','paid') AND i.archived_at IS NULL AND (i.appointment_id IN (${qs}) OR r.appointment_id IN (${qs}))`
        ).bind(...chunk, ...chunk).all();
        inv.forEach((x) => { if (money.get(x.appt) !== "paid") money.set(x.appt, x.status); invoiced.set(x.appt, (invoiced.get(x.appt) || 0) + Number(x.total || 0)); });
        const { results: dr } = await env.DB.prepare(
          `SELECT COALESCE(d.appointment_id, r.appointment_id) AS appt FROM invoice_drafts d
             LEFT JOIN job_records r ON r.submission_id = d.submission_id AND d.submission_id IS NOT NULL
            WHERE d.appointment_id IN (${qs}) OR r.appointment_id IN (${qs})`
        ).bind(...chunk, ...chunk).all();
        dr.forEach((x) => { if (!money.has(x.appt)) money.set(x.appt, "draft"); });
      }
      for (const j of jobs) {
        const x = recs.get(j.id);
        j.completed = !!(x && x.completed_at) || j.status === "showed";
        j.invoice = money.get(j.id) || (j.completed ? "none" : null); // none, draft, awaiting_payment, paid
        if (invoiced.has(j.id)) j.invoicedTotal = Math.round(invoiced.get(j.id) * 100) / 100;
        if (!x) continue;
        if (x.job_value_cents != null) { j.value = x.job_value_cents / 100; j.valueNote = x.job_value_note || ""; } // update 94
        j.kind = x.kind; j.followupDue = x.followup_due || null;
        if (x.series_id) { j.seriesId = x.series_id; j.seriesIndex = x.series_index; j.seriesCount = x.job_count; j.frequency = x.frequency; }
      }
    }
    // Planned visits (update 48): recurring visits not booked in HighLevel yet. Only the schedule screen asks for them.
    if (planned) {
      try {
        for (const v of await plannedInRange(env, from, to)) {
          const techId = users === null ? "cal:" + (v.calendar_id || "") : v.technician_id || "";
          const techName = users === null ? (calendars.find((c) => c.id === v.calendar_id) || {}).name || "Planned" : v.technician_id ? userNames.get(v.technician_id) || "Technician" : "Unassigned";
          techs.set(techId, techName);
          const [h, m] = String(v.start_time || "08:00").split(":").map(Number), endMin = h * 60 + (m || 0) + (v.duration_min || 60);
          jobs.push({ id: "pv_" + v.id, plannedId: v.id, planned: true, title: v.title || "Planned visit", date: v.date, start: v.start_time,
            end: String(Math.floor(endMin / 60) % 24).padStart(2, "0") + ":" + String(endMin % 60).padStart(2, "0"), startMs: Date.parse(`${v.date}T${v.start_time}:00+10:00`),
            status: "planned", cancelled: false, contactId: v.contact_id, customerId: v.customer_id, customerName: v.customer_name || "", address: v.address || "", notes: v.notes || "",
            technicianId: techId, technician: techName, calendar: (calendars.find((c) => c.id === v.calendar_id) || {}).name || "", calendarId: v.calendar_id || "",
            seriesId: v.series_id, seriesIndex: v.series_index, seriesCount: v.job_count, frequency: v.frequency, siteId: v.site_id,
            confirmResponse: v.confirm_response || null, confirmNote: v.confirm_note || "" });
        }
        jobs.sort((a, b) => a.startMs - b.startMs);
      } catch (err) { console.error("Planned visits failed", String(err?.message || err)); }
    }
    // Update 49: fixed colours, initials, and "To Be Allocated" / no technician marked as unassigned (sorted last).
    let colors = {};
    try { colors = await ensureTechColors(env, [...techs].map(([id, name]) => ({ id, name })).concat((staff || []).map((u) => ({ id: u.id, name: u.name })))); } catch (err) { console.error("Tech colours failed", String(err?.message || err)); }
    const technicians = [...techs].map(([id, name]) => {
      const unassigned = isPlaceholderTech(id, name);
      return { id, name, unassigned, color: unassigned ? "#94a3b8" : colors[id] || TECH_PALETTE[0], initials: unassigned ? "?" : initialsOf(name) };
    }).sort((a, b) => (a.unassigned !== b.unassigned ? (a.unassigned ? 1 : -1) : a.name.localeCompare(b.name)));
    const techInfo = new Map(technicians.map((t) => [t.id, t]));
    for (const j of jobs) { const t = techInfo.get(j.technicianId); j.unassigned = t ? t.unassigned : true; }
    const leave = await leaveForSchedule(env, from, to).catch(() => []); // update 83: approved leave shows as "On leave"
    return { success: true, from, to, jobs, technicians, staff, calendars, calendarsFailed: results.filter((r) => r.status === "rejected").length, leave };
}

export function registerScheduleRoutes(router) {
  router.get("/api/schedule", async ({ env, url }) => {
    const r = await scheduleRange(env, url.searchParams.get("from"), url.searchParams.get("to"), { planned: url.searchParams.get("planned") !== "0" });
    if (r && Array.isArray(r.jobs)) await attachCustomers(env, r.jobs);
    return json(r);
  });

  // Book a new job. It is created as a HighLevel appointment, so it also shows in HighLevel and the classic dashboard.
  router.post("/api/schedule", async ({ env, request, user, url }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "");
    if (!text(b.contactId)) throw new HttpError(400, "Choose the customer.");
    if (!text(b.title)) throw new HttpError(400, "Give the job a title.");
    if (!isDate(b.date) || !isTime(b.start)) throw new HttpError(400, "Enter the job's date and start time.");
    if (b.building) cleanBuilding(b.building); // a bad certifier/owner email stops the booking before anything is made in HighLevel
    if (b.termiteType && !cleanTermiteType(b.termiteType)) throw new HttpError(400, "Choose installation, pre-construction or active termites.");
    const calendarId = text(b.calendarId) || env.GHL_CALENDAR_ID;
    if (!calendarId) throw new HttpError(400, "Choose a calendar.");
    const cal = (await listCalendars(env)).find((c) => c.id === calendarId);
    const techId = text(b.technicianId).startsWith("cal:") ? "" : text(b.technicianId);
    if (cal && cal.needsTechnician && !techId) throw friendlyGhlError(new Error("assignedUserId"), cal.name);
    if (cal && cal.needsTechnician && !cal.team.includes(techId)) {
      throw new HttpError(400, "That technician isn't a team member on the “" + cal.name + "” calendar in HighLevel. Choose another technician or calendar, or add them to the calendar's team in HighLevel.");
    }
    const startMs = Date.parse(`${b.date}T${b.start}:00+10:00`);
    const endMs = isTime(b.end) ? Date.parse(`${b.date}T${b.end}:00+10:00`) : startMs + 60 * 60 * 1000;
    if (endMs <= startMs) throw new HttpError(400, "The finish time must be after the start time.");
    const status = b.status === "new" ? "new" : "confirmed";
    // Site and site contact (update 45): a new site, or changed site contact details, are saved to the customer's site for future jobs.
    let siteId = text(b.siteId) || null;
    if (b.site && typeof b.site === "object") siteId = (await saveSiteFromBooking(env, text(b.contactId), siteId, b.site)) || siteId;
    const id = await createAppointment(env, { calendarId, contactId: text(b.contactId), startMs, endMs, title: text(b.title), address: text(b.address),
      notes: text(b.notes), technicianId: techId, status, calendarName: cal && cal.name });
    if (id) await env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, job_date, quote_id, site_id, title) VALUES (?, ?, ?, ?, ?, ?)").bind(id, text(b.contactId), b.date, text(b.quoteId) || null, siteId, text(b.title).slice(0, 200)).run();
    // Update 108: noted for the home activity timeline (jobs Booma merely sees in HighLevel aren't "booked" by anyone here)
    if (id) await env.DB.prepare("INSERT INTO job_events (job_id, user_id, type, detail) VALUES (NULL, ?, 'job.booked', ?)")
      .bind(user.id, JSON.stringify({ appointmentId: id, date: b.date, start: b.start, title: text(b.title), contactId: text(b.contactId) })).run().catch((err) => console.error("job.booked not noted", String(err?.message || err)));
    // Termite job type + building details (update 57)
    if (id && (b.termiteType || b.building)) {
      try { await saveTermiteJob(env, id, { contactId: text(b.contactId), termiteType: b.termiteType || null, building: b.building || undefined }); }
      catch (err) { console.error("termite job details not saved", err); }
    }
    // Update 94: the job's value (incl. GST), if given when booking
    const jobValue = parseJobValue(b.jobValue);
    if (id && jobValue != null) await env.DB.prepare("UPDATE job_records SET job_value_cents = ?, job_value_note = ?, job_value_by = ?, job_value_at = ? WHERE appointment_id = ?")
      .bind(Math.round(jobValue * 100), text(b.jobValueNote).slice(0, 200) || null, user.id, new Date().toISOString(), id).run();
    const jobNumber = id ? await jobNumberFor(env, id) : "";
    // Booking a planned visit (update 48): it becomes this job, keeps its place in the series, and its tasks are done.
    if (id && text(b.plannedId)) await markVisitBooked(env, text(b.plannedId), id, user);
    if (id && text(b.allocateId)) await markAllocated(env, text(b.allocateId), id);   // update 49: from the "To be allocated" tray
    let quoteValue = 0;
    if (text(b.quoteId)) {
      // the termite plan for the accepted option goes with the job (paperwork › "As treated" plan)
      if (id) {
        const acc = await env.DB.prepare("SELECT options, accepted_option FROM quotes WHERE id = ?").bind(text(b.quoteId)).first();
        let planId = null; try { planId = acc && acc.accepted_option != null ? JSON.parse(acc.options)[acc.accepted_option]?.planId : null; } catch { planId = null; }
        if (planId) await env.DB.prepare("UPDATE termite_plans SET appointment_id = ? WHERE id = ? AND appointment_id IS NULL").bind(id, planId).run();
      }
      await env.DB.prepare("UPDATE quotes SET booked_at = ?, updated_at = ? WHERE id = ? AND status IN ('accepted','invoiced')").bind(new Date().toISOString(), new Date().toISOString(), text(b.quoteId)).run();
      quoteValue = Number((await env.DB.prepare("SELECT accepted_total FROM quotes WHERE id = ?").bind(text(b.quoteId)).first())?.accepted_total) || 0;
    }
    // A confirmed booking moves the customer's opportunity to "Booked - Job Confirmed".
    const pipeline = status === "confirmed" && b.movePipeline !== false
      ? await tryPipeline(env, { contactId: text(b.contactId), stage: "booked", name: text(b.title), value: jobValue || quoteValue }) : null;
    if (id && jobValue) { try { await setOpportunityValue(env, { contactId: text(b.contactId), value: jobValue, name: text(b.title) }); } catch (err) { console.error("Opportunity value not set", String(err?.message || err)); } }
    // Termite inspections: send the pre-inspection agreement straight away (update 42). Never fails the booking.
    let agreement = null, agreementError = null;
    if (id && b.agreement && typeof b.agreement === "object") {
      try {
        agreement = (await createAgreement(env, url.origin, user, { contactId: text(b.contactId), appointmentId: id, siteId: siteId || undefined, inspectionDate: b.date,
          price: b.agreement.price, specialConditions: b.agreement.specialConditions, send: true })).agreement;
      } catch (err) { agreementError = String(err?.message || err); console.error("Agreement on booking failed", agreementError); }
    }
    // Pest jobs: send the pre-service advice (update 46). Never fails the booking.
    let advice = null, adviceError = null;
    if (id && b.advice && typeof b.advice === "object") {
      try {
        advice = (await createAdvice(env, url.origin, user, { contactId: text(b.contactId), appointmentId: id, siteId: siteId || undefined, serviceDate: b.date, title: text(b.title), kind: b.advice.kind, send: true })).advice;
      } catch (err) { adviceError = String(err?.message || err); console.error("Advice on booking failed", adviceError); }
    }
    return json({ success: true, id, jobNumber, siteId, advice, adviceError, date: b.date, start: b.start, end: hhmm(endMs), pipeline, agreement, agreementError }, 201);
  });

  // Edit or move a job. The change is made in HighLevel, which stays the one source of truth.
  // ---- Update 94: a job's value (incl. GST), set or changed any time; also put on the HighLevel opportunity ----
  router.put("/api/schedule/:id/value", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const value = parseJobValue(b.value), note = text(b.note).slice(0, 200) || null;
    const jr = await env.DB.prepare("SELECT contact_id, title FROM job_records WHERE appointment_id = ?").bind(params.id).first();
    const contactId = (jr && jr.contact_id) || text(b.contactId);
    if (!contactId) throw new HttpError(400, "That job wasn't found.");
    if (jr && jr.contact_id && text(b.contactId) && text(b.contactId) !== jr.contact_id) throw new HttpError(409, "That job is for a different customer.");
    if (!jr) await env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, title) VALUES (?, ?, ?)").bind(params.id, contactId, text(b.title) || null).run();
    await env.DB.prepare("UPDATE job_records SET job_value_cents = ?, job_value_note = ?, job_value_by = ?, job_value_at = ? WHERE appointment_id = ?")
      .bind(value == null ? null : Math.round(value * 100), value == null ? null : note, user.id, new Date().toISOString(), params.id).run();
    let ghl = null;
    if (value != null && b.updateHighLevel !== false) {
      try { ghl = await setOpportunityValue(env, { contactId, value, name: text(b.title) || (jr && jr.title) || "" }); }
      catch (err) { ghl = { action: "failed", message: "HighLevel wasn't updated: " + String(err?.message || err).slice(0, 200) }; }
    }
    return json({ success: true, value, note: value == null ? null : note, ghl });
  });

  router.put("/api/schedule/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const body = { ignoreFreeSlotValidation: true, ignoreDateRange: true, toNotify: false };
    if (b.date !== undefined || b.start !== undefined || b.end !== undefined) {
      const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "");
      if (!isDate(b.date) || !isTime(b.start)) throw new HttpError(400, "Enter the job's date and start time.");
      const end = isTime(b.end) ? b.end : null;
      const startMs = Date.parse(`${b.date}T${b.start}:00+10:00`);
      let endMs = end ? Date.parse(`${b.date}T${end}:00+10:00`) : startMs + 60 * 60 * 1000;
      if (endMs <= startMs) throw new HttpError(400, "The finish time must be after the start time.");
      const iso = (ms) => new Date(ms + BRISBANE_OFFSET_MS).toISOString().slice(0, 19) + "+10:00";
      body.startTime = iso(startMs); body.endTime = iso(endMs);
    }
    if (b.title !== undefined) { const t = text(b.title).slice(0, 200); if (!t) throw new HttpError(400, "Give the job a title."); body.title = t; }
    if (b.address !== undefined) body.address = text(b.address).slice(0, 300);
    if (b.technicianId !== undefined && text(b.technicianId) && !text(b.technicianId).startsWith("cal:")) body.assignedUserId = text(b.technicianId);
    if (b.status !== undefined) {
      if (!["new", "confirmed", "showed", "noshow", "cancelled"].includes(b.status)) throw new HttpError(400, "Choose a valid status.");
      body.appointmentStatus = b.status;
    }
    if (Object.keys(body).length === 3) throw new HttpError(400, "Nothing to change.");
    try { await ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(params.id), { method: "PUT", body, version: "2021-04-15" }); }
    catch (err) { throw friendlyGhlError(err); }
    if (body.startTime) await env.DB.prepare("UPDATE job_records SET job_date = ? WHERE appointment_id = ?").bind(b.date, params.id).run();
    if (body.title) await env.DB.prepare("UPDATE job_records SET title = ? WHERE appointment_id = ?").bind(body.title, params.id).run();
    // Confirming a job (e.g. after speaking with the customer) moves them to "Booked - Job Confirmed".
    const pipeline = b.status === "confirmed" && text(b.contactId) ? await tryPipeline(env, { contactId: text(b.contactId), stage: "booked", name: text(b.title) || "Pest control job" }) : null;
    return json({ success: true, pipeline });
  });
}
