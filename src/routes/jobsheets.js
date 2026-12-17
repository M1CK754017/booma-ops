/*
 * Job sheets (update 32): a technician's jobs for a day or week, to view on screen, print or save as PDF, and emailed to
 * each technician at 6pm (Brisbane) for the next day. Emails go through HighLevel: each technician gets a HighLevel
 * contact tagged "booma-staff" (made automatically from their Booma user).
 */
import { jobNumber } from "../lib/jobnumbers.js";
import { HttpError, json, html, readJson, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { siteForJob } from "./sites.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch, sendConversationMessage } from "../lib/ghl.js";
import { scheduleRange } from "./schedule.js";
import { customerForContact } from "./contact.js";
import { businessFromEnv, logoDataUri } from "./forms.js";
import { getTemplate } from "../forms/engine.js";
import { jobSheetHtml, longDate, t12 } from "../forms/jobsheet.js";
import { htmlToPdf, pdfAvailable } from "../lib/pdf.js";
import { addDays } from "./jobs.js";
import { publicOrigin } from "../lib/links.js";
import { adviceSummary } from "../forms/service-advice.js";

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const money2 = (n) => Math.round(Number(n) * 100) / 100;
const fmt = (n) => "$" + Number(n).toFixed(2);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();

/** today / tomorrow / a date / the week (Mon–Sun) containing the date. */
export function sheetRange(kind, date) {
  const today = brisbaneToday();
  if (kind === "tomorrow") { const d = addDays(today, 1); return [d, d]; }
  if (kind === "week") { const d = isDate(date) ? date : today, mon = addDays(d, -((dow(d) + 6) % 7)); return [mon, addDays(mon, 6)]; }
  const d = kind === "date" && isDate(date) ? date : today;
  return [d, d];
}

/** Links Booma users to HighLevel team members with the same email (once). */
export async function linkStaff(env, staff) {
  if (!staff || !staff.length) return;
  const { results } = await env.DB.prepare("SELECT id, email FROM users WHERE ghl_user_id IS NULL AND active = 1").all();
  for (const u of results) {
    const m = staff.find((s) => s.email && s.email === String(u.email).toLowerCase());
    if (m) await env.DB.prepare("UPDATE users SET ghl_user_id = ? WHERE id = ? AND ghl_user_id IS NULL").bind(m.id, u.id).run();
  }
}

/** Everything a job page needs, from Booma's records. Never prints site notes, only whether there are any. */
async function enrich(env, j) {
  const c = j.contactId ? await customerForContact(env, j.contactId).catch(() => null) : null;
  const rec = await env.DB.prepare("SELECT * FROM job_records WHERE appointment_id = ?").bind(j.id).first();
  // Scope: the accepted quote (less any deposit), otherwise a price-list item named in the job title.
  let scope = [];
  if (rec && rec.quote_id) {
    const q = await env.DB.prepare("SELECT options, accepted_option, deposit_invoice_id FROM quotes WHERE id = ? AND archived_at IS NULL").bind(rec.quote_id).first();
    const opt = q && q.accepted_option != null ? JSON.parse(q.options || "[]")[q.accepted_option] : null;
    if (opt) {
      scope = opt.lineItems.map((l) => ({ description: l.description, quantity: Number(l.quantity) || 1, unitPrice: Number(l.unitPrice) || 0 }));
      if (q.deposit_invoice_id) {
        const dep = await env.DB.prepare("SELECT invoice_number, total FROM invoices WHERE id = ? AND status != 'voided' AND archived_at IS NULL").bind(q.deposit_invoice_id).first();
        if (dep) scope.push({ description: `Less deposit (${dep.invoice_number || "deposit invoice"})`, quantity: 1, unitPrice: -Number(dep.total) });
      }
    }
  }
  if (!scope.length && j.title) {
    const { results: svc } = await env.DB.prepare("SELECT name, description, unit_price FROM services WHERE active = 1 AND unit_price IS NOT NULL").all();
    const t = j.title.toLowerCase(), hit = svc.filter((x) => t.includes(String(x.name).toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
    if (hit) scope = [{ description: hit.description || hit.name, quantity: 1, unitPrice: Number(hit.unit_price) }];
  }
  // To collect: what's owing on the job's invoices; if not invoiced yet, the scope total.
  const { results: invs } = await env.DB.prepare(
    `SELECT invoice_number, status, amount_due FROM invoices WHERE status IN ('awaiting_payment','paid') AND archived_at IS NULL
      AND (appointment_id = ? OR (? IS NOT NULL AND submission_id = ?))`).bind(j.id, rec?.submission_id || null, rec?.submission_id || null).all();
  let collect = null, collectNote = "";
  if (invs.length) {
    collect = money2(invs.reduce((s, i) => s + (i.status === "awaiting_payment" ? Number(i.amount_due) : 0), 0));
    collectNote = collect > 0 ? invs.filter((i) => i.status === "awaiting_payment").map((i) => (i.invoice_number || "Invoice") + " · awaiting payment").join(", ") : "Paid";
  } else if (scope.length) {
    collect = money2(scope.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
    collectNote = "Not invoiced yet";
  } else collectNote = "No price on file: check with the office";
  // Last service and bait stations, from Booma's reports for this customer.
  let lastService = "", lastRec = "", stations = null, stationsFrom = "";
  if (c) {
    const last = await env.DB.prepare(`SELECT report_number, template_key, data FROM form_submissions WHERE customer_id = ? AND status = 'submitted' AND archived_at IS NULL ORDER BY submitted_at DESC LIMIT 1`).bind(c.id).first();
    if (last) {
      const d = JSON.parse(last.data || "{}"), tpl = getTemplate(last.template_key);
      const when = d.serviceDate || d.inspectionDate || "";
      lastService = [tpl ? tpl.title : "Report", when ? new Date(when + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : ""].filter(Boolean).join(" · ") + ` (${last.report_number || ""})`;
      lastRec = String(d.technicianComments || d.recommendationsText || "").replace(/\s+/g, " ").trim().slice(0, 220);
    }
    const st = await env.DB.prepare(`SELECT report_number, data, json_extract(data, '$.serviceDate') AS service_date FROM form_submissions WHERE customer_id = ? AND status = 'submitted' AND archived_at IS NULL
        AND json_array_length(json_extract(data, '$.baitStations')) > 0 ORDER BY submitted_at DESC LIMIT 1`).bind(c.id).first();
    if (st) {
      stations = (JSON.parse(st.data).baitStations || []).map((r) => ({ number: String(r.number || "").slice(0, 40), location: String(r.location || "").slice(0, 120), stationType: String(r.stationType || "").slice(0, 60) })).filter((r) => r.number || r.location);
      stationsFrom = `${st.report_number || ""}${st.service_date ? " · " + st.service_date.split("-").reverse().join("/") : ""}`;
    }
  }
  const site = await siteForJob(env, j.id).catch(() => null);
  // Pre-service advice (update 46): whether the customer answered, and what the technician should know.
  const adv = await env.DB.prepare("SELECT status, answers FROM service_advice WHERE appointment_id = ? AND status IN ('sent','acknowledged') ORDER BY CASE status WHEN 'acknowledged' THEN 0 ELSE 1 END, created_at DESC LIMIT 1").bind(j.id).first().catch(() => null);
  const advice = adv ? (adv.status === "acknowledged" ? "Acknowledged" + (adviceSummary(JSON.parse(adv.answers || "{}")) ? " · " + adviceSummary(JSON.parse(adv.answers || "{}")) : "") : "Sent, not acknowledged") : "";
  return { id: j.id, jobNumber: j.jobNumber || (rec && rec.job_seq ? jobNumber(rec.job_seq) : ""), date: j.date, start: j.start, end: j.end, title: j.title, service: j.calendar || "", confirmed: j.status !== "new", notes: j.notes,
    name: c?.name || j.title, phone: c?.phone || "", address: j.address || site?.address || c?.address || "",
    siteName: site && !site.is_primary ? site.name : "", siteContact: site && site.contact_name ? [site.contact_name, site.contact_role].filter(Boolean).join(", ") : "",
    siteContactPhone: (site && site.contact_phone) || "",
    hasSiteNotes: Boolean(site ? String(site.notes || "").trim() : c && String(c.site_notes || "").trim()),
    scope, collect, collectNote, lastService, lastRec, stations, stationsFrom, advice };
}

/** Sections (one per technician per day) for a date range. tech: a HighLevel user id, or "all". */
export async function sheetSections(env, from, to, tech) {
  const sr = await scheduleRange(env, from, to);
  await linkStaff(env, sr.staff);
  const jobs = sr.jobs.filter((j) => !j.cancelled && (tech === "all" || j.technicianId === tech));
  const names = new Map(sr.technicians.map((t) => [t.id, t.name]));
  const groups = new Map();
  for (const j of jobs) { const k = j.technicianId + "|" + j.date; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(j); }
  const keys = [...groups.keys()].sort((a, b) => { const [ta, da] = a.split("|"), [tb, db] = b.split("|"); return (names.get(ta) || "").localeCompare(names.get(tb) || "") || da.localeCompare(db); });
  const sections = [];
  for (const k of keys) {
    const [techId, date] = k.split("|"), list = groups.get(k);
    sections.push({ techId, techName: names.get(techId) || "Unassigned", date, jobs: await Promise.all(list.map((j) => enrich(env, j))) });
  }
  if (!sections.length) {
    const nm = tech === "all" ? "All technicians" : names.get(tech) || (sr.staff.find((s) => s.id === tech) || {}).name || "Technician";
    sections.push({ techId: tech, techName: nm, date: from, jobs: [] });
  }
  return { sections, staff: sr.staff };
}

// Signed links so HighLevel can fetch the PDF to attach it (valid 3 days).
async function hmac(env, v) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("jobsheet:" + v)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
async function sheetToken(env, tech, from, to) { const exp = Math.floor(Date.now() / 1000) + 3 * 86400; const p = `${tech}.${from}.${to}.${exp}`; return `${p}.${await hmac(env, p)}`; }
async function readToken(env, token) {
  const parts = String(token).split("."); if (parts.length !== 5) return null;
  const [tech, from, to, exp, sig] = parts;
  if (!isDate(from) || !isDate(to) || Number(exp) < Date.now() / 1000) return null;
  return sig === (await hmac(env, `${tech}.${from}.${to}.${exp}`)) ? { tech, from, to } : null;
}

async function buildHtml(env, origin, sections, toolbar) {
  const base = publicOrigin(env, origin);
  return jobSheetHtml({ business: businessFromEnv(env), logo: await logoDataUri(env, origin), sections, toolbar,
    jobLink: (j) => `${base}/forms/#/schedule/day/${j.date}?job=${encodeURIComponent(j.id)}` });
}
async function buildPdf(env, origin, sections) {
  if (!pdfAvailable(env)) throw new HttpError(501, "PDF making isn't set up (Browser Rendering). Use View & print instead.");
  return htmlToPdf(env, await buildHtml(env, origin, sections), { margin: { top: "12mm", bottom: "14mm", left: "12mm", right: "12mm" } });
}
const fileName = (sections, from, to) => `Job sheet ${sections[0].techName.replace(/[^A-Za-z0-9 ]/g, "")} ${from}${to !== from ? " to " + to : ""}.pdf`;

/** Which technician a request is for. Technicians only ever get their own. */
async function techFor(env, user, asked) {
  if (["admin", "office"].includes(user.role)) return asked || "all";
  const me = await env.DB.prepare("SELECT ghl_user_id FROM users WHERE id = ?").bind(user.id).first();
  if (!me?.ghl_user_id) throw new HttpError(409, "Your Booma user isn't linked to a HighLevel technician yet. Ask your admin to link it in Settings > Users.");
  return me.ghl_user_id;
}

/** Emails one technician their sheet (PDF attached) through HighLevel. */
export async function emailSheet(env, origin, booma, from, to, { skipEmpty = false } = {}) {
  if (!booma.ghl_user_id) throw new HttpError(409, `${booma.name} isn't linked to a HighLevel technician.`);
  const { sections } = await sheetSections(env, from, to, booma.ghl_user_id);
  const jobs = sections.reduce((s, x) => s + x.jobs.length, 0);
  if (!jobs && skipEmpty) return { jobs: 0, skipped: true };
  let contactId = booma.ghl_contact_id;
  if (!contactId) {
    const [first, ...rest] = String(booma.name).split(" ");
    const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, email: booma.email, firstName: first, lastName: rest.join(" "), phone: booma.phone || undefined, tags: ["booma-staff"], source: "Booma Operations (staff)" } });
    contactId = r.contact?.id || r.id;
    if (!contactId) throw new HttpError(502, "HighLevel didn't return a contact for " + booma.name + ".");
    await env.DB.prepare("UPDATE users SET ghl_contact_id = ? WHERE id = ?").bind(contactId, booma.id).run();
  }

  const base = publicOrigin(env, origin), name = fileName(sections, from, to).replace(/\s+/g, "-");
  const when = from === to ? longDate(from) : `${longDate(from)} to ${longDate(to)}`;
  const first = String(booma.name).split(" ")[0];
  await sendConversationMessage(env, { contactId, type: "Email", subject: `Your job sheet: ${when} (${jobs} job${jobs === 1 ? "" : "s"})`,
    attachments: jobs ? [`${base}/sheet/${await sheetToken(env, booma.ghl_user_id, from, to)}/${encodeURIComponent(name)}`] : [],
    html: `<p>Hi ${escapeHtml(first)},</p>` + (jobs
      ? `<p>Your job sheet for <strong>${escapeHtml(when)}</strong> is attached: ${jobs} job${jobs === 1 ? "" : "s"}${sections[0].jobs[0] ? ", first at " + escapeHtml(t12(sections[0].jobs[0].start)) : ""}.</p><p>Check Booma Operations for site notes (gate and alarm codes) and any changes.</p>`
      : `<p>You have no jobs booked for ${escapeHtml(when)}.</p>`) + `<p><a href="${escapeHtml(base)}/forms/#/schedule/day/${from}">Open the schedule in Booma Operations</a></p>` });
  return { jobs, contactId };
}

/** 6pm Brisbane: email tomorrow's sheet to every linked, active technician who has jobs. Each is sent once. */
export async function sendEveningSheets(env, origin) {
  const s = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'jobsheet_auto'").first();
  if (s?.value === "off") return { skipped: true };
  const day = addDays(brisbaneToday(), 1);
  const sr = await scheduleRange(env, day, day);
  await linkStaff(env, sr.staff);
  const busy = new Set(sr.jobs.filter((j) => !j.cancelled).map((j) => j.technicianId));
  const { results: users } = await env.DB.prepare("SELECT * FROM users WHERE active = 1 AND ghl_user_id IS NOT NULL").all();
  const out = [];
  for (const u of users) {
    if (!busy.has(u.ghl_user_id)) continue;
    const claim = await env.DB.prepare("INSERT OR IGNORE INTO jobsheet_sends (user_id, sheet_date) VALUES (?, ?)").bind(u.id, day).run();
    if (!claim.meta.changes) continue; // already sent
    try { const r = await emailSheet(env, origin, u, day, day); await env.DB.prepare("UPDATE jobsheet_sends SET jobs = ? WHERE user_id = ? AND sheet_date = ?").bind(r.jobs, u.id, day).run(); out.push({ user: u.name, jobs: r.jobs }); }
    catch (err) { await env.DB.prepare("UPDATE jobsheet_sends SET error = ? WHERE user_id = ? AND sheet_date = ?").bind(String(err?.message || err).slice(0, 300), u.id, day).run(); out.push({ user: u.name, error: String(err?.message || err) }); }
  }
  return { day, sent: out };
}

export function registerPublicJobSheetRoutes(router) {
  // The PDF HighLevel attaches to the evening email.
  router.get("/sheet/:token/:name", async ({ env, url, params }) => {
    const t = await readToken(env, params.token);
    if (!t) throw new HttpError(404, "This job sheet link has expired.");
    const { sections } = await sheetSections(env, t.from, t.to, t.tech);
    return new Response(await buildPdf(env, url.origin, sections), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName(sections, t.from, t.to)}"`, "Cache-Control": "private, no-store" } });
  });
}

export function registerJobSheetRoutes(router) {
  // View (an HTML page with a Print / Save PDF bar – update 72: share sheet on phones, new tab on computers), or ?format=pdf.
  router.get("/jobsheet", async ({ env, url, user }) => {
    const [from, to] = sheetRange(url.searchParams.get("range") || "date", url.searchParams.get("date"));
    const tech = await techFor(env, user, url.searchParams.get("tech"));
    const { sections } = await sheetSections(env, from, to, tech);
    if (url.searchParams.get("format") === "pdf") {
      return new Response(await buildPdf(env, url.origin, sections), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileName(sections, from, to)}"`, "Cache-Control": "private, no-store" } });
    }
    const pdfUrl = url.pathname + url.search + (url.search ? "&" : "?") + "format=pdf";
    const toolbar = `<div class="toolbar"><a href="/forms/#/schedule">‹ Schedule</a><span>Job sheet · ${escapeHtml(from === to ? longDate(from) : longDate(from) + " – " + longDate(to))}</span>${pdfAvailable(env)
      ? `<button type="button" data-print-pdf="${escapeHtml(pdfUrl)}" data-name="${escapeHtml(fileName(sections, from, to))}">Print / Save PDF</button></div><script src="/forms/print-pdf.js"></script>`
      : `<button onclick="window.print()">Print</button></div>`}`;
    return html(await buildHtml(env, url.origin, sections, toolbar));
  });

  // Email a job sheet now (admin/office for anyone; technicians to themselves).
  router.post("/api/jobsheet/send", async ({ env, url, request, user }) => {
    const b = await readJson(request);
    const [from, to] = sheetRange(b.range || "date", b.date);
    const tech = await techFor(env, user, b.tech);
    const { results } = tech === "all"
      ? await env.DB.prepare("SELECT * FROM users WHERE active = 1 AND ghl_user_id IS NOT NULL").all()
      : await env.DB.prepare("SELECT * FROM users WHERE active = 1 AND ghl_user_id = ?").bind(tech).all();
    if (!results.length) throw new HttpError(409, "That technician doesn't have a Booma user linked to HighLevel yet. Link them in Settings > Users.");
    const sent = [];
    for (const u of results) sent.push({ name: u.name, ...(await emailSheet(env, url.origin, u, from, to, { skipEmpty: tech === "all" })) });
    return json({ success: true, sent, from, to });
  });

  router.get("/api/settings/jobsheets", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const s = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'jobsheet_auto'").first();
    const { results } = await env.DB.prepare("SELECT s.sheet_date, s.sent_at, s.jobs, s.error, u.name FROM jobsheet_sends s JOIN users u ON u.id = s.user_id ORDER BY s.sent_at DESC LIMIT 20").all();
    return json({ success: true, auto: s?.value !== "off", recent: results });
  });
  router.put("/api/settings/jobsheets", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('jobsheet_auto', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(b.auto ? "on" : "off").run();
    return json({ success: true, auto: !!b.auto });
  });
}
