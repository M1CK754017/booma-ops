/*
 * Contacting customers and day-to-day lists:
 *  - quick SMS / email to a customer through HighLevel (logged in their conversation)
 *  - "On my way" from a job, staff-only site notes
 *  - services due (with a rebook SMS) and the chemical use register export
 */
import { HttpError, json, readJson, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { renderMessage, bodyHtml, smsParts } from "../lib/templates.js";
import { ghlFetch, sendConversationMessage } from "../lib/ghl.js";
import { requireRole } from "../lib/auth.js";
import { businessFromEnv, saveCustomer, logEvent } from "./forms.js";
import { listCalendars } from "./schedule.js";
import { siteForJob, siteContactId } from "./sites.js";

const text = (v, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const addDays = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const dmy = (s) => (isDate(s) ? s.split("-").reverse().join("/") : s || "");
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "there";

export async function customerById(env, id) {
  const c = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(id).first();
  if (!c) throw new HttpError(404, "Customer not found.");
  return c;
}

/** The local customer for a HighLevel contact, adding them if this is the first time Booma sees them. */
export async function customerForContact(env, contactId) {
  let c = await env.DB.prepare("SELECT * FROM customers WHERE ghl_contact_id = ?").bind(contactId).first();
  if (c) return c;
  const d = await ghlFetch(env, "/contacts/" + encodeURIComponent(contactId));
  const g = d.contact || d;
  const id = await saveCustomer(env, {
    id: contactId, name: text(g.contactName || [g.firstName, g.lastName].filter(Boolean).join(" ") || g.name, 200) || "Customer",
    phone: text(g.phone, 40), email: text(g.email, 150), address: [g.address1, g.city, g.state, g.postalCode].filter(Boolean).join(" ")
  });
  return customerById(env, id);
}

/** Send an SMS or email through HighLevel, so it comes from the business and is saved in their conversation. */
/** "Kind regards" + business name and phone – the email signature then replaces it with the full signature. */
export const emailClosing = (b) => `<p>Kind regards,<br>${escapeHtml(b.name)}<br>${escapeHtml(b.phone)}</p>`;

export async function sendTo(env, c, { type, message, subject }) {
  if (!c.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so messages can't be sent from here.");
  if (type === "sms") {
    if (!c.phone) throw new HttpError(400, "This customer has no mobile number in HighLevel.");
    if (!text(message)) throw new HttpError(400, "Type a message.");
    await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "SMS", message: text(message, 1000) });
  } else if (type === "email") {
    if (!c.email) throw new HttpError(400, "This customer has no email address in HighLevel.");
    if (!text(subject) || !text(message)) throw new HttpError(400, "Add a subject and a message.");
    const b = businessFromEnv(env);
    await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "Email", subject: text(subject, 200),
      html: bodyHtml(text(message, 8000), {}) + emailClosing(b) });   // update 109: bold, headings, lists, links, buttons and pictures
  } else throw new HttpError(400, "Choose SMS or email.");
}

/** Customers with jobs booked in HighLevel over the next 4 months (so they aren't counted as due). */
export async function bookedContacts(env, today) {
  const booked = new Set(), bookedAt = new Map(), siteOf = new Map(), ids = [];
  let checked = true;
  try {
    const startMs = Date.parse(today + "T00:00:00+10:00"), endMs = startMs + 120 * 864e5;
    const cals = await listCalendars(env);
    const res = await Promise.allSettled(cals.map((cal) => ghlFetch(env, "/calendars/events?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID) +
      "&calendarId=" + encodeURIComponent(cal.id) + "&startTime=" + startMs + "&endTime=" + endMs, { version: "2021-04-15" })));
    for (const r of res) {
      if (r.status !== "fulfilled") { checked = false; continue; }
      for (const e of r.value.events || []) if (e.contactId && !/cancel|invalid|noshow/i.test(String(e.appointmentStatus || ""))) { booked.add(e.contactId); ids.push(e.id); }
    }
    // Which site each booked job is at (update 41), so a booking at the bakery doesn't hide the house being due.
    for (let i = 0; i < ids.length; i += 90) {
      const chunk = ids.slice(i, i + 90);
      const { results } = await env.DB.prepare(`SELECT appointment_id, site_id FROM job_records WHERE site_id IS NOT NULL AND appointment_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk).all();
      for (const x of results) siteOf.set(x.appointment_id, x.site_id);
    }
    for (const r of res) if (r.status === "fulfilled") for (const e of r.value.events || []) {
      if (!e.contactId || /cancel|invalid|noshow/i.test(String(e.appointmentStatus || ""))) continue;
      if (!bookedAt.has(e.contactId)) bookedAt.set(e.contactId, new Set());
      bookedAt.get(e.contactId).add(siteOf.get(e.id) || "");
    }
  } catch (err) { checked = false; }
  return { booked, checked, bookedAt };
}

/** Latest completed job per customer with a next service date up to `days` ahead (overdue included), less those already booked. */
export async function servicesDue(env, days, known) {
  const today = brisbaneToday();
  const { results } = await env.DB.prepare(
    `SELECT r.contact_id, r.next_due, r.completed_on, r.service_type, c.id AS customer_id, c.name, c.phone, c.email, COALESCE(st.address, c.address) AS address, c.rebook_sent_at,
            r.site_id, st.name AS site_name, st.is_primary AS site_primary
       FROM job_records r JOIN customers c ON c.ghl_contact_id = r.contact_id LEFT JOIN customer_sites st ON st.id = r.site_id
      WHERE r.completed_at IS NOT NULL AND r.next_due IS NOT NULL
        AND r.completed_at = (SELECT MAX(x.completed_at) FROM job_records x WHERE x.contact_id = r.contact_id AND x.completed_at IS NOT NULL
                              AND COALESCE(x.site_id, '') = COALESCE(r.site_id, ''))
        AND NOT EXISTS (SELECT 1 FROM form_submissions fs WHERE fs.company_id IS NOT NULL AND (fs.id = r.submission_id OR fs.appointment_id = r.appointment_id))
        AND c.owner_company_id IS NULL -- update 121: a company's customers are never sent "service due" texts by Booma
        AND r.next_due <= ? ORDER BY r.next_due`
  ).bind(addDays(today, days)).all();
  const { booked, checked, bookedAt } = known || await bookedContacts(env, today);
  // Booked = a job for this customer at this site, or a job with no site recorded (older bookings).
  const isBooked = (r) => {
    if (!booked.has(r.contact_id)) return false;
    const at = bookedAt && bookedAt.get(r.contact_id);
    return !at || at.has("") || at.has(r.site_id || "") || (!r.site_id && at.size > 0);
  };
  const due = results.filter((r) => !isBooked(r)).map((r) => ({
    customerId: r.customer_id, contactId: r.contact_id, name: r.name, phone: r.phone, email: r.email, address: r.address,
    nextDue: r.next_due, lastService: r.completed_on, serviceType: r.service_type, overdue: r.next_due < today, rebookSentAt: r.rebook_sent_at,
    siteId: r.site_id || null, siteName: r.site_id && !r.site_primary ? r.site_name : null
  }));
  return { due, checked, booked };
}

/** Numbers for the home screen's Customer nurture card. Lapsed = more than 90 days past due and not booked. */
export async function nurtureCounts(env) {
  const today = brisbaneToday(), month = today.slice(0, 7);
  const known = await bookedContacts(env, today);
  const { due, checked } = await servicesDue(env, 60, known);
  const lapsedBefore = addDays(today, -90), in30 = addDays(today, 30);
  const { results: termite } = await env.DB.prepare(
    `SELECT r.contact_id, r.next_due FROM job_records r
      WHERE r.completed_at IS NOT NULL AND r.next_due IS NOT NULL AND lower(r.service_type) LIKE '%termite%'
        AND r.completed_at = (SELECT MAX(x.completed_at) FROM job_records x WHERE x.contact_id = r.contact_id AND x.completed_at IS NOT NULL AND lower(x.service_type) LIKE '%termite%')
        AND NOT EXISTS (SELECT 1 FROM form_submissions fs WHERE fs.company_id IS NOT NULL AND (fs.id = r.submission_id OR fs.appointment_id = r.appointment_id))
        AND r.next_due BETWEEN ? AND ?`
  ).bind(lapsedBefore, addDays(today, 90)).all();
  return {
    due30: due.filter((d) => d.nextDue >= lapsedBefore && d.nextDue <= in30).length,
    due60: due.filter((d) => d.nextDue > in30).length,
    lapsed: due.filter((d) => d.nextDue < lapsedBefore).length,
    dueThisMonth: due.filter((d) => d.nextDue >= lapsedBefore && d.nextDue.slice(0, 7) <= month).length,
    termiteDue90: termite.filter((t) => !known.booked.has(t.contact_id)).length,
    bookedChecked: checked
  };
}

export function registerContactRoutes(router) {
  // ----- quick contact -----
  router.post("/api/customers/:id/message", async ({ env, params, request, user }) => {
    const c = await customerById(env, params.id), b = await readJson(request);
    await sendTo(env, c, { type: b.type, message: b.message, subject: b.subject });
    await logEvent(env, { submissionId: null, userId: user.id, type: "customer.message", detail: { customerId: c.id, type: b.type } });
    return json({ success: true });
  });

  // Ready-made messages, already filled in with the customer's first name, the business and the sender.
  router.get("/api/customers/:id/message-templates", async ({ env, params, user }) => {
    const c = await customerById(env, params.id), b = businessFromEnv(env), fn = firstName(c.name), me = firstName(user.name);
    const sms = [
      ["Running late", `Hi ${fn}, it's ${me} from ${b.name}. I'm running a little behind and will be with you as soon as I can. Sorry for the wait.`],
      ["Can't get access", `Hi ${fn}, it's ${me} from ${b.name}. I'm at the property but can't get access. Please call ${b.phone} or reply here.`],
      ["Service reminder", `Hi ${fn}, a reminder from ${b.name} that your pest service is coming up. Reply here or call ${b.phone} if you need to change the time.`],
      ["Please call us", `Hi ${fn}, it's ${me} from ${b.name}. Could you please call us on ${b.phone} when you have a moment? Thanks.`],
      ["Thank you", `Hi ${fn}, thanks for choosing ${b.name} today. If you notice any pest activity or have any questions, reply here or call ${b.phone}.`]
    ].map(([label, text]) => ({ label, text }));
    const email = [
      ["General", `A message from ${b.name}`, `Hi ${fn},\n\n`],
      ["Service reminder", "Your upcoming pest service", `Hi ${fn},\n\nThis is a reminder that your pest service with ${b.name} is coming up. If you need to change the time, reply to this email or call us on ${b.phone}.`],
      ["Please call us", `Please call ${b.name}`, `Hi ${fn},\n\nCould you please give us a call on ${b.phone} when you have a moment?`],
      ["Thank you", `Thanks for choosing ${b.name}`, `Hi ${fn},\n\nThanks for choosing ${b.name}. If you notice any pest activity or have any questions, just reply to this email or call ${b.phone}.`]
    ].map(([label, subject, text]) => ({ label, subject, text }));
    return json({ success: true, sms, email, phone: c.phone || null, email_address: c.email || null });
  });

  router.put("/api/customers/:id/site-notes", async ({ env, params, request }) => {
    const c = await customerById(env, params.id), b = await readJson(request);
    await env.DB.prepare("UPDATE customers SET site_notes = ?, site_notes_updated_at = ? WHERE id = ?").bind(text(b.notes, 2000) || null, nowIso(), c.id).run();
    await env.DB.prepare("UPDATE customer_sites SET notes = ?, notes_updated_at = ? WHERE customer_id = ? AND is_primary = 1").bind(text(b.notes, 2000) || null, nowIso(), c.id).run();
    return json({ success: true, siteNotes: text(b.notes, 2000) || null });
  });

  // The customer behind a job (for site notes, call, SMS and directions in the job window).
  router.get("/api/customers/by-contact/:contactId", async ({ env, params, url }) => {
    const c = await customerForContact(env, params.contactId);
    // ?job=: the job's site (update 41), so the job window shows that site's notes and site contact.
    const site = url.searchParams.get("job") ? await siteForJob(env, url.searchParams.get("job")) : null;
    const siteInfo = site && site.customer_id === c.id ? { id: site.id, name: site.name, address: site.address, primary: Boolean(site.is_primary), contactName: site.contact_name || "",
      contactRole: site.contact_role || "", contactPhone: site.contact_phone || "" } : null;
    return json({ success: true, customer: { id: c.id, name: c.name, phone: c.phone, email: c.email, address: c.address, ghlContactId: c.ghl_contact_id,
      siteNotes: (siteInfo ? site.notes : c.site_notes) || null, site: siteInfo } });
  });

  // "On my way": SMS from the business number with the technician's name and an arrival estimate.
  // On my way (update 63 wording) and, from update 70, Running late and the technician's own words – one way to text the
  // customer about a job. Goes to the site contact when the job's site has one.
  async function jobUpdate(env, user, jobId, b, kind) {
    const mins = parseInt(b.minutes, 10);
    if (!text(b.contactId)) throw new HttpError(400, "This job has no customer.");
    if (kind !== "custom" && !(mins >= 5 && mins <= 240)) throw new HttpError(400, "Choose how many minutes.");
    const own = kind === "custom" ? text(b.message, 600) : "";
    if (kind === "custom" && own.length < 2) throw new HttpError(400, "Type the message.");
    const c = await customerForContact(env, text(b.contactId, 100)), biz = businessFromEnv(env);
    const eta = new Date(Date.now() + 36e6 + (mins || 0) * 60000);
    const at = `${((eta.getUTCHours() + 11) % 12) + 1}:${String(eta.getUTCMinutes()).padStart(2, "0")}${eta.getUTCHours() < 12 ? "am" : "pm"}`;
    const site = await siteForJob(env, jobId);
    const words = (to, place) => kind === "custom" ? Promise.resolve(own)
      : renderMessage(env, kind === "late" ? "job.late" : "job.onmyway", { "first name": firstName(to || "there"), name: to || "", business: biz.name, phone: biz.phone,
          technician: firstName(user.name), minutes: String(mins), time: at, place: place || "" }).then((m) => m.sms);
    if (site && site.contact_phone) {
      const message = await words(site.contact_name, site.name && site.name !== "Main" ? site.name : site.address);
      await sendConversationMessage(env, { contactId: await siteContactId(env, site), type: "SMS", message });
      return json({ success: true, message, to: site.contact_name || site.contact_phone });
    }
    const message = await words(c.name, "");
    await sendTo(env, c, { type: "sms", message });
    return json({ success: true, message, to: c.name });
  }
  router.post("/api/schedule/:id/on-my-way", async ({ env, request, params, user }) => jobUpdate(env, user, params.id, await readJson(request), "onmyway"));
  router.post("/api/schedule/:id/text-customer", async ({ env, request, params, user }) => {
    const b = await readJson(request);
    if (!["onmyway", "late", "custom"].includes(b.kind)) throw new HttpError(400, "Choose a message.");
    return jobUpdate(env, user, params.id, b, b.kind);
  });

  // ----- services due -----
  router.get("/api/services-due", async ({ env, url }) => {
    const days = Math.min(Math.max(parseInt(url.searchParams.get("days"), 10) || 30, 0), 120);
    const r = await servicesDue(env, days);
    return json({ success: true, days, due: r.due, bookedChecked: r.checked, note: "Based on jobs completed in Booma Operations." });
  });

  router.post("/api/customers/:id/rebook", async ({ env, params, request }) => {
    const c = await customerById(env, params.id), b = await readJson(request), biz = businessFromEnv(env);
    // Wording: Settings › Message templates › "Time to rebook" (update 63)
    const due = (b.nextDue && b.nextDue < brisbaneToday() ? "overdue" : "coming up") + (isDate(b.nextDue) ? ` (due ${dmy(b.nextDue)})` : "");
    const msg = await renderMessage(env, "service.rebook", { "first name": firstName(c.name), name: c.name || "", business: biz.name, phone: biz.phone, "service due": due });
    if (b.preview) return json({ success: true, preview: { name: c.name, from: biz.name, to: c.phone || "", sms: msg.sms, ...smsParts(msg.sms || "") } }); // update 109: nothing sent
    if (b.type === "email" && !text(b.message)) {
      if (!c.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so messages can't be sent from here.");
      if (!c.email) throw new HttpError(400, "This customer has no email address in HighLevel.");
      await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "Email", subject: msg.subject, html: msg.html + `<p>Kind regards,<br>${escapeHtml(biz.name)}<br>${escapeHtml(biz.phone)}</p>` });
    } else {
      await sendTo(env, c, { type: b.type === "email" ? "email" : "sms", message: text(b.message, 1000) || msg.sms, subject: msg.subject });
    }
    await env.DB.prepare("UPDATE customers SET rebook_sent_at = ? WHERE id = ?").bind(nowIso(), c.id).run();
    return json({ success: true });
  });

  // ----- chemical use register -----
  async function registerRows(env, from, to) {
    const { results } = await env.DB.prepare(
      `SELECT a.applied_on, s.report_number, c.name AS customer, a.site_address, a.product_name, a.active_constituent, a.apvma_number, a.area, a.situation, a.treatment, a.target_pests, a.where_treated, a.rate,
              a.total_applied, a.unit, a.wind_direction, a.wind_speed_kph, a.temperature_c, u.name AS technician, u.licence_numbers
         FROM chemical_applications a JOIN form_submissions s ON s.id = a.submission_id
         LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = a.technician_id
        WHERE a.applied_on BETWEEN ? AND ? AND s.status = 'submitted' AND s.archived_at IS NULL
        ORDER BY a.applied_on, s.report_number, a.id`
    ).bind(from, to).all();
    return results;
  }
  const range = (url) => {
    const today = brisbaneToday();
    const from = isDate(url.searchParams.get("from")) ? url.searchParams.get("from") : today.slice(0, 8) + "01";
    const to = isDate(url.searchParams.get("to")) ? url.searchParams.get("to") : today;
    if (from > to) throw new HttpError(400, "The start date must be before the end date.");
    return { from, to };
  };
  router.get("/api/chemical-register", async ({ env, url }) => {
    const { from, to } = range(url), rows = await registerRows(env, from, to);
    const totals = {};
    for (const r of rows) { const k = r.product_name + "|" + (r.unit || ""); totals[k] = (totals[k] || 0) + Number(r.total_applied || 0); }
    return json({ success: true, from, to, count: rows.length, rows: rows.slice(0, 200),
      totals: Object.entries(totals).map(([k, v]) => ({ product: k.split("|")[0], unit: k.split("|")[1], total: Math.round(v * 1000) / 1000 })).sort((a, b) => a.product.localeCompare(b.product)) });
  });
  router.get("/api/chemical-register.csv", async ({ env, url }) => {
    const { from, to } = range(url), rows = await registerRows(env, from, to);
    const cols = [["Date", (r) => dmy(r.applied_on)], ["Report", "report_number"], ["Customer", "customer"], ["Site address", "site_address"], ["Product", "product_name"],
      ["Active constituent", "active_constituent"], ["APVMA number", "apvma_number"], ["Area", "area"], ["Surface / situation", "situation"], ["Treatment", "treatment"], ["Target pests", "target_pests"], ["Where treated", "where_treated"], ["Rate", "rate"], ["Total applied", "total_applied"], ["Unit", "unit"],
      ["Wind direction", "wind_direction"], ["Wind speed (km/h)", "wind_speed_kph"], ["Temperature (°C)", "temperature_c"], ["Technician", "technician"], ["Licence", "licence_numbers"]];
    const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = "﻿" + [cols.map((c) => c[0]).join(","), ...rows.map((r) => cols.map(([, k]) => cell(typeof k === "function" ? k(r) : r[k])).join(","))].join("\r\n") + "\r\n";
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="Chemical register ${from} to ${to}.csv"` } });
  });
}
