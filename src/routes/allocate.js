/*
 * To be allocated (update 49): the tray beside the schedule.
 *
 * Four kinds of work waiting for a date, time or technician:
 *   job    – added with "+ Job to allocate" (Booma only, nothing in HighLevel yet)
 *   nobody – booked jobs with no technician (or on HighLevel's "To Be Allocated" user/calendar)
 *   quote  – accepted quotes that haven't been booked
 *   visit  – recurring visits (planned) coming up in the next 30 days
 * Dragging one onto the schedule opens a quick confirm box; booking uses the normal booking route
 * (allocateId / quoteId / plannedId link it back), and a "nobody" job is moved/assigned in place.
 */
import { HttpError, json, readJson, newId, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { customerForContact } from "./contact.js";
import { scheduleRange, listUsers, techColors, ensureTechColors, TECH_PALETTE, isPlaceholderTech } from "./schedule.js";
import { addDays } from "./jobs.js";

const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");

export async function markAllocated(env, id, appointmentId) {
  await env.DB.prepare("UPDATE jobs_to_allocate SET status = 'booked', appointment_id = ?, updated_at = ? WHERE id = ? AND status = 'open'").bind(appointmentId, nowIso(), id).run();
}

export function registerAllocateRoutes(router) {
  router.get("/api/allocate", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const today = brisbaneToday(), items = [];
    const { results: jobs } = await env.DB.prepare(`SELECT a.*, c.name AS customer_name FROM jobs_to_allocate a LEFT JOIN customers c ON c.id = a.customer_id
      WHERE a.status = 'open' ORDER BY COALESCE(a.needed_by, '9999'), a.created_at`).all();
    for (const a of jobs) items.push({ kind: "job", id: a.id, title: a.title, customerName: a.customer_name || "", customerId: a.customer_id, contactId: a.contact_id, siteId: a.site_id,
      durationMin: a.duration_min, address: a.address || "", notes: a.notes || "", neededBy: a.needed_by, technicianId: a.technician_id || "" });

    let nobodyFailed = false;
    try {
      const sr = await scheduleRange(env, today, addDays(today, 45));
      for (const j of sr.jobs) {
        if (!j.unassigned || j.cancelled || j.completed) continue;
        const dur = Math.max(15, Math.round((Date.parse(`${j.date}T${j.end}:00+10:00`) - j.startMs) / 60000) || 60);
        items.push({ kind: "nobody", id: j.id, title: j.title, customerName: "", contactId: j.contactId, durationMin: dur, address: j.address || "", date: j.date, start: j.start,
          status: j.status, calendarId: j.calendarId, jobNumber: j.jobNumber || "" });
      }
    } catch (err) { nobodyFailed = true; console.error("Allocate: schedule unavailable", String(err?.message || err)); }

    const { results: quotes } = await env.DB.prepare(`SELECT q.id, q.quote_number, q.title, q.accepted_at, q.site_id, c.id AS customer_id, c.name AS customer_name, c.ghl_contact_id, c.address,
        (SELECT address FROM customer_sites s WHERE s.id = q.site_id) AS site_address
      FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.status = 'accepted' AND q.booked_at IS NULL ORDER BY q.accepted_at`).all();
    for (const q of quotes) if (q.ghl_contact_id) items.push({ kind: "quote", id: q.id, title: q.title || "Job from quote " + q.quote_number, quoteNumber: q.quote_number, customerName: q.customer_name,
      customerId: q.customer_id, contactId: q.ghl_contact_id, siteId: q.site_id, durationMin: 60, address: q.site_address || q.address || "", acceptedAt: q.accepted_at });

    const { results: visits } = await env.DB.prepare(`SELECT v.*, c.name AS customer_name, s.job_count FROM planned_visits v LEFT JOIN customers c ON c.id = v.customer_id
      LEFT JOIN job_series s ON s.id = v.series_id WHERE v.status = 'planned' AND v.date <= ? ORDER BY v.date LIMIT 200`).bind(addDays(today, 30)).all();
    for (const v of visits) items.push({ kind: "visit", id: v.id, title: v.title, customerName: v.customer_name || "", customerId: v.customer_id, contactId: v.contact_id, siteId: v.site_id,
      durationMin: v.duration_min || 60, address: v.address || "", date: v.date, start: v.start_time, technicianId: v.technician_id || "", calendarId: v.calendar_id || "",
      seriesIndex: v.series_index, seriesCount: v.job_count, confirmResponse: v.confirm_response || null });

    return json({ success: true, today, items, nobodyFailed });
  });

  // "+ Job to allocate": customer, job, length, notes, needed by (optional), preferred technician (optional).
  router.post("/api/allocate", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const contactId = clip(b.contactId, 100), title = clip(b.title, 200);
    if (!contactId) throw new HttpError(400, "Choose the customer.");
    if (!title) throw new HttpError(400, "Say what the job is.");
    const dur = b.durationMin === undefined || b.durationMin === "" ? 60 : parseInt(b.durationMin, 10);
    if (!(dur >= 15 && dur <= 600)) throw new HttpError(400, "Choose how long the job takes.");
    if (b.neededBy && !isDate(b.neededBy)) throw new HttpError(400, "Check the needed-by date.");
    const c = await customerForContact(env, contactId).catch(() => null);
    let address = clip(b.address, 300), siteId = clip(b.siteId, 60) || null;
    if (siteId && c) { const s = await env.DB.prepare("SELECT address FROM customer_sites WHERE id = ? AND customer_id = ?").bind(siteId, c.id).first(); if (!s) siteId = null; else if (!address) address = s.address; }
    if (!address && c) address = c.address || "";
    const id = newId("alloc");
    await env.DB.prepare(`INSERT INTO jobs_to_allocate (id, customer_id, contact_id, site_id, title, duration_min, address, notes, needed_by, technician_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, c?.id || null, contactId, siteId, title, dur, address || null, clip(b.notes, 1000) || null, b.neededBy || null, clip(b.technicianId, 100) || null, user.id).run();
    return json({ success: true, id }, 201);
  });

  router.delete("/api/allocate/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const r = await env.DB.prepare("UPDATE jobs_to_allocate SET status = 'removed', updated_at = ? WHERE id = ? AND status = 'open'").bind(nowIso(), params.id).run();
    if (!r.meta.changes) throw new HttpError(404, "That job isn't waiting to be allocated.");
    return json({ success: true });
  });

  // Technician colours (Settings › Users).
  router.get("/api/settings/tech-colors", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const staff = ((await listUsers(env).catch(() => null)) || []).filter((u) => !isPlaceholderTech(u.id, u.name));
    const map = await ensureTechColors(env, staff);
    return json({ success: true, palette: TECH_PALETTE, technicians: staff.map((u) => ({ id: u.id, name: u.name, color: map[u.id] })) });
  });
  router.put("/api/settings/tech-colors", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), map = await techColors(env);
    for (const [id, color] of Object.entries(b.colors || {})) {
      if (!/^#[0-9a-f]{6}$/i.test(String(color))) throw new HttpError(400, "Choose a colour from the list.");
      map[clip(id, 100)] = String(color).toLowerCase();
    }
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('tech_colors', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(map)).run();
    return json({ success: true, colors: map });
  });
}
