/*
 * Planned visits and To do (update 48).
 *
 * Making a job recurring books only the first job in HighLevel. The rest of the series is kept here as planned
 * visits (nothing in HighLevel, so no notifications). The office books each one when it comes up (reminder rules
 * remind the customer and put a task on To do first); booking creates the HighLevel appointment at that point.
 * Customers can answer "That date works" / "Please call me" from the link in their reminder (/v/<code>).
 */
import { HttpError, json, html, readJson, newId, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch, addContactNote } from "../lib/ghl.js";
import { publicOrigin, tooManyMisses, recordMiss } from "../lib/links.js";
import { businessFromEnv, logoDataUri } from "./forms.js";
import { page, newCode } from "./agreements.js";
import { addDays } from "./jobs.js";
import { customerForContact } from "./contact.js";

const CODE = /^[2-9A-HJ-NP-Z]{8}$/;
const e = escapeHtml;
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const fmtDay = (d) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }) : "");
const hhmm = (min) => String(Math.floor(min / 60) % 24).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
const toMin = (t) => { const [h, m] = String(t || "08:00").split(":").map(Number); return h * 60 + (m || 0); };

export function visitShape(v) {
  if (!v) return null;
  return { id: v.id, seriesId: v.series_id, seriesIndex: v.series_index, seriesCount: v.job_count || null, frequency: v.frequency || null,
    contactId: v.contact_id, customerId: v.customer_id, customerName: v.customer_name || "", siteId: v.site_id, title: v.title, calendarId: v.calendar_id,
    technicianId: v.technician_id, date: v.date, start: v.start_time, end: hhmm(toMin(v.start_time) + (v.duration_min || 60)), durationMin: v.duration_min,
    address: v.address || "", notes: v.notes || "", status: v.status, appointmentId: v.appointment_id,
    confirmResponse: v.confirm_response || null, confirmNote: v.confirm_note || "", confirmAt: v.confirm_at || null };
}

const VISIT_SELECT = `SELECT v.*, s.job_count, s.frequency, c.name AS customer_name FROM planned_visits v
  LEFT JOIN job_series s ON s.id = v.series_id LEFT JOIN customers c ON c.id = v.customer_id`;

export async function visitById(env, id) {
  return env.DB.prepare(VISIT_SELECT + " WHERE v.id = ?").bind(id).first();
}

/** Planned (not yet booked) visits between two dates, for the schedule. */
export async function plannedInRange(env, from, to) {
  const { results } = await env.DB.prepare(VISIT_SELECT + " WHERE v.status = 'planned' AND v.date BETWEEN ? AND ? ORDER BY v.date, v.start_time").bind(from, to).all();
  return results;
}

/** Make planned visits for series jobs 2..n (index 1 onwards). */
export async function planSeries(env, s, dates, { siteId = null, customerId = null, fromIndex = 1 } = {}) {
  if (!customerId && !s.customer_id && s.contact_id) { try { customerId = (await customerForContact(env, s.contact_id))?.id || null; } catch (err) { console.error("Planned visit customer lookup failed", String(err?.message || err)); } }
  const stmts = [];
  for (let i = fromIndex; i < dates.length; i++) {
    stmts.push(env.DB.prepare(`INSERT INTO planned_visits (id, series_id, series_index, contact_id, customer_id, site_id, title, calendar_id, technician_id, date, start_time, duration_min, address, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(newId("pv"), s.id, i, s.contact_id, customerId || s.customer_id || null, siteId, s.title || "Job", s.calendar_id || null,
      s.technician_id || null, dates[i].date || dates[i], dates[i].start || s.start_time || "08:00", s.duration_min || 60, s.address || null, s.notes || null));
  }
  for (let k = 0; k < stmts.length; k += 50) await env.DB.batch(stmts.slice(k, k + 50));
  return stmts.length;
}

/** After the booking form books a planned visit: link the new HighLevel job to its series. */
export async function markVisitBooked(env, plannedId, appointmentId, user) {
  const v = await visitById(env, plannedId);
  if (!v) return null;
  await env.DB.batch([
    env.DB.prepare("UPDATE planned_visits SET status = 'booked', appointment_id = ?, booked_at = ?, booked_by = ?, updated_at = ? WHERE id = ?").bind(appointmentId, nowIso(), user?.id || null, nowIso(), v.id),
    env.DB.prepare("UPDATE job_records SET series_id = COALESCE(series_id, ?), series_index = COALESCE(series_index, ?), site_id = COALESCE(site_id, ?) WHERE appointment_id = ?").bind(v.series_id, v.series_index, v.site_id, appointmentId),
    env.DB.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = ? WHERE planned_id = ? AND status = 'open'").bind(nowIso(), user?.id || null, v.id)
  ]);
  return v;
}

/** The customer's "does that date suit?" link for a planned visit (made on first use). */
export async function confirmLink(env, origin, v) {
  let code = v.confirm_code;
  if (!code) {
    for (let i = 0; i < 5 && !code; i++) {
      const c = newCode();
      const r = await env.DB.prepare("UPDATE planned_visits SET confirm_code = ? WHERE id = ? AND confirm_code IS NULL").bind(c, v.id).run().catch(() => ({ meta: { changes: 0 } }));
      if (r.meta.changes) code = c;
      else code = (await env.DB.prepare("SELECT confirm_code FROM planned_visits WHERE id = ?").bind(v.id).first())?.confirm_code || null;
    }
  }
  return code ? `${publicOrigin(env, origin)}/v/${code}` : "";
}

export async function addTask(env, t) {
  const id = newId("task");
  await env.DB.prepare(`INSERT INTO tasks (id, title, detail, customer_id, contact_id, planned_id, appointment_id, rule_id, due_date, ghl_task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, clip(t.title, 200) || "Task", clip(t.detail || "", 2000) || null, t.customerId || null, t.contactId || null, t.plannedId || null, t.appointmentId || null, t.ruleId || null,
      isDate(t.dueDate) ? t.dueDate : null, t.ghlTaskId || null).run();
  return id;
}

// ---------- the customer's confirm page ----------
export function registerPublicPlannedRoutes(router) {
  const find = async (env, code, request) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const v = CODE.test(String(code)) ? await env.DB.prepare(VISIT_SELECT + " WHERE v.confirm_code = ?").bind(code).first() : null;
    if (!v || v.status === "cancelled" || v.status === "skipped") { if (!v) await recordMiss(env, request); throw new HttpError(404, "This link is no longer valid. Please call us."); }
    return v;
  };
  const body = (env, v, code, notice) => {
    const b = businessFromEnv(env), first = String(v.customer_name || "").split(" ")[0];
    const done = v.confirm_response;
    return `<h1>Your ${e(v.title.replace(/\s*[-–]\s*[^-–]*$/, "") || "service")}</h1>
      ${notice ? `<div class="box ok">${notice}</div>` : ""}
      <div class="box"><p>${first ? "Hi " + e(first) + ", y" : "Y"}our next visit is ${v.status === "booked" ? "booked for" : "planned for around"} <strong>${e(fmtDay(v.date))}</strong>${v.address ? " at " + e(v.address) : ""}.</p>
      ${v.status === "booked" ? "<p>It's booked in. We'll see you then.</p>" : done ? `<p>Thanks, we have your answer: <strong>${done === "works" ? "that date works" : "please call me"}</strong>. ${done === "works" ? "We'll confirm the time with you." : "We'll call you soon."}</p>` : ""}
      </div>
      ${v.status === "planned" && !done ? `<form class="box" method="post" action="/v/${e(code)}">
        <h2>Does that date suit?</h2>
        <label class="fld">Anything we should know? (optional)<input type="text" name="note" maxlength="300" placeholder="e.g. mornings are best, or the week after"></label>
        <p><button class="btn" type="submit" name="answer" value="works">That date works</button> <button class="btn ghost" type="submit" name="answer" value="call">Please call me</button></p>
      </form>` : ""}
      <p class="muted">${e(b.name)} · ${e(b.phone)}</p>`;
  };
  router.get("/v/:code", async ({ env, url, params, request }) => {
    const v = await find(env, params.code, request);
    return html(page(env, await logoDataUri(env, url.origin), "Your next visit", body(env, v, params.code, url.searchParams.get("m") === "thanks" ? "<strong>Thank you.</strong>" : "")));
  });
  router.post("/v/:code", async ({ env, params, request }) => {
    const v = await find(env, params.code, request);
    const f = Object.fromEntries(new URLSearchParams(await request.text()));
    const answer = f.answer === "works" ? "works" : f.answer === "call" ? "call" : null;
    const back = new Response(null, { status: 303, headers: { Location: "/v/" + params.code + "?m=thanks" } });
    if (!answer || v.confirm_response || v.status !== "planned") return back;
    const note = clip(f.note, 300);
    const r = await env.DB.prepare("UPDATE planned_visits SET confirm_response = ?, confirm_note = ?, confirm_at = ?, updated_at = ? WHERE id = ? AND confirm_response IS NULL").bind(answer, note || null, nowIso(), nowIso(), v.id).run();
    if (!r.meta.changes) return back;
    const name = v.customer_name || "Customer", first = name.split(" ")[0];
    await addTask(env, { title: answer === "works" ? `${first} says ${fmtDay(v.date)} works: book it` : `Call ${first} about their visit (planned ${fmtDay(v.date)})`,
      detail: note ? "Their note: " + note : "", customerId: v.customer_id, contactId: v.contact_id, plannedId: v.id, dueDate: brisbaneToday() });
    try { await addContactNote(env, v.contact_id, `Planned visit ${v.date} (${v.title}): customer answered "${answer === "works" ? "That date works" : "Please call me"}"${note ? ". Note: " + note : ""}.`); }
    catch (err) { console.error("Visit note failed", String(err?.message || err)); }
    return back;
  });
}

// ---------- staff API ----------
export function registerPlannedRoutes(router) {
  router.get("/api/planned/:id", async ({ env, params }) => {
    const v = await visitById(env, params.id);
    if (!v) throw new HttpError(404, "Planned visit not found.");
    return json({ success: true, visit: visitShape(v) });
  });

  router.post("/api/planned/:id/skip", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const r = await env.DB.prepare("UPDATE planned_visits SET status = 'skipped', updated_at = ? WHERE id = ? AND status = 'planned'").bind(nowIso(), params.id).run();
    if (!r.meta.changes) throw new HttpError(409, "That visit isn't planned any more.");
    await env.DB.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = ? WHERE planned_id = ? AND status = 'open'").bind(nowIso(), user.id, params.id).run();
    return json({ success: true });
  });

  // Move a planned visit (date/time/technician) without booking it.
  router.put("/api/planned/:id", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request), v = await visitById(env, params.id);
    if (!v || v.status !== "planned") throw new HttpError(409, "That visit isn't planned any more.");
    const date = isDate(b.date) ? b.date : v.date, start = /^([01]\d|2[0-3]):[0-5]\d$/.test(b.start || "") ? b.start : v.start_time;
    await env.DB.prepare("UPDATE planned_visits SET date = ?, start_time = ?, technician_id = ?, updated_at = ? WHERE id = ?")
      .bind(date, start, b.technicianId !== undefined ? clip(b.technicianId, 100) || null : v.technician_id, nowIso(), v.id).run();
    return json({ success: true, visit: visitShape(await visitById(env, v.id)) });
  });

  // To do: open tasks, and planned visits coming up (next 30 days, or overdue) that still need booking.
  router.get("/api/todo", async ({ env }) => {
    const today = brisbaneToday();
    const { results: tasks } = await env.DB.prepare(`SELECT t.*, c.name AS customer_name FROM tasks t LEFT JOIN customers c ON c.id = t.customer_id
      WHERE t.status = 'open' ORDER BY COALESCE(t.due_date, substr(t.created_at, 1, 10)), t.created_at LIMIT 300`).all();
    const { results: visits } = await env.DB.prepare(VISIT_SELECT + " WHERE v.status = 'planned' AND v.date <= ? ORDER BY v.date LIMIT 300").bind(addDays(today, 30)).all();
    return json({ success: true, today, tasks: tasks.map((t) => ({ id: t.id, title: t.title, detail: t.detail || "", customerId: t.customer_id, customerName: t.customer_name || "",
      plannedId: t.planned_id, appointmentId: t.appointment_id, dueDate: t.due_date, createdAt: t.created_at })), visits: visits.map(visitShape) });
  });
  router.post("/api/tasks", async ({ env, request }) => {
    const b = await readJson(request);
    if (!clip(b.title, 200)) throw new HttpError(400, "Type the task.");
    return json({ success: true, id: await addTask(env, { title: b.title, detail: b.detail, customerId: clip(b.customerId, 60) || null, dueDate: b.dueDate }) }, 201);
  });
  router.post("/api/tasks/:id/done", async ({ env, params, user }) => {
    const r = await env.DB.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = ? WHERE id = ? AND status = 'open'").bind(nowIso(), user.id, params.id).run();
    if (!r.meta.changes) throw new HttpError(404, "Task not found or already done.");
    const t = await env.DB.prepare("SELECT ghl_task_id, contact_id FROM tasks WHERE id = ?").bind(params.id).first();
    if (t?.ghl_task_id && t.contact_id) {
      try { await ghlFetch(env, `/contacts/${encodeURIComponent(t.contact_id)}/tasks/${encodeURIComponent(t.ghl_task_id)}/completed`, { method: "PUT", body: { completed: true } }); }
      catch (err) { console.error("HighLevel task complete failed", String(err?.message || err)); }
    }
    return json({ success: true });
  });

  // Customer page: their planned visits.
  router.get("/api/customers/:id/planned", async ({ env, params }) => {
    const { results } = await env.DB.prepare(VISIT_SELECT + " WHERE v.customer_id = ? AND v.status = 'planned' ORDER BY v.date LIMIT 100").bind(params.id).all();
    return json({ success: true, visits: results.map(visitShape) });
  });
}
