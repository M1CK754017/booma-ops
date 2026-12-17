/*
 * Update 126: work orders – job sheets a company sends (e.g. Conquest's ServicePRO PDFs).
 *
 * importWorkOrder() keeps the PDFs (R2 workorders/…), reads every job sheet page (lib/jobsheets.js) and matches the
 * company's invoices to the jobs. Nothing is created in HighLevel or Booma until someone checks a job and taps Create:
 * createWorkOrderJob() then adds (or reuses) the customer as the company's customer and books the job.
 * A sheet sent again with the same job number is never set up twice: same time → "Already set up", new time → "Changed".
 */
import { HttpError, newId, nowIso } from "./http.js";
import { pdfPages } from "./pdftext.js";
import { readJobSheets, isJobSheetPage, splitAddress, phoneOf } from "./jobsheets.js";
import { ghlFetch } from "./ghl.js";

const ACTIVE = ["new", "changed"];
const safeName = (n) => String(n || "file.pdf").replace(/[^\w.\- ]+/g, "_").slice(-80) || "file.pdf";
const digits = (s) => String(s || "").replace(/\D/g, "");
const core = (p) => digits(p).slice(-9);
const BRISBANE = 10 * 3600e3;
const isoLocal = (ms) => new Date(ms + BRISBANE).toISOString().slice(0, 19) + "+10:00";
const parse = (j) => { try { return JSON.parse(j.data); } catch { return {}; } };

/** Keeps the files, reads the sheets, works out what's new. Returns { id, jobs, invoices } or null if nothing in it was useful. */
export async function importWorkOrder(env, { companyId = null, source = "email", inboxMessageId = null, subject = "", receivedAt = null, files = [], userId = null }) {
  if (inboxMessageId) {
    const had = await env.DB.prepare("SELECT id FROM work_orders WHERE inbox_message_id = ?").bind(inboxMessageId).first();
    if (had) return { id: had.id, existing: true };
  }
  const woId = newId("wo_");
  const read = [];
  for (const [n, f] of files.entries()) {
    if (!f || !f.bytes || !f.bytes.length) continue;
    const fid = newId("wof_"), key = `workorders/${woId}/${n + 1}-${safeName(f.name)}`;
    let pages = [], readable = 1;
    try { pages = await pdfPages(f.bytes); } catch { readable = 0; }
    const sheet = pages.some(isJobSheetPage);
    const text = pages.map((p) => p.lines.map((l) => l.text).join("\n"));
    const kind = sheet ? "jobsheet" : text.some((t) => /\b(tax\s+)?invoice\b/i.test(t)) ? "invoice" : "other";
    if (pages.length && !pages.some((p) => p.items.length)) readable = 0; // a scan: no text to read
    read.push({ fid, key, name: f.name, bytes: f.bytes, pages, text, kind, readable });
  }
  const jobs = [];
  for (const f of read.filter((x) => x.kind === "jobsheet")) for (const j of readJobSheets(f.pages)) jobs.push({ ...j, fid: f.fid });
  const invoices = read.filter((x) => x.kind === "invoice");
  // match invoice pages to jobs: by the job number, else surname + street number
  const match = (t, j) => {
    const num = String(j.jobNumber || "").split("/")[0];
    if (num && num.length >= 4 && new RegExp("\\b" + num + "\\b").test(t)) return true;
    const street = (String(j.address?.street || "").match(/^\d+[a-z]?/i) || [""])[0];
    const surname = String(j.lastName || "").split(" ").pop().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return Boolean(surname && street && new RegExp("\\b" + surname + "\\b", "i").test(t) && new RegExp("\\b" + street + "\\b").test(t));
  };
  for (const inv of invoices) inv.text.forEach((t, i) => { for (const j of jobs) if (match(t, j)) (j.invoice ||= { fid: inv.fid, pages: [] }).pages.push(i + 1); });

  // invoices for jobs set up earlier (no job sheet in this email)
  let lateInvoices = 0;
  if (!jobs.length && invoices.length && companyId) {
    const { results: prev } = await env.DB.prepare("SELECT id, data FROM work_order_jobs WHERE company_id = ? AND status IN ('new','created','changed') AND invoice_file_id IS NULL ORDER BY created_at DESC LIMIT 300").bind(companyId).all();
    for (const inv of invoices) inv.text.forEach((t, i) => { for (const p of prev) { const d = parse(p); if (match(t, d)) { (p.invoice ||= { fid: inv.fid, pages: [] }).pages.push(i + 1); } } });
    const hit = prev.filter((p) => p.invoice);
    if (!hit.length) return null;
    await saveFiles(env, woId, read.filter((x) => hit.some((p) => p.invoice.fid === x.fid)));
    await env.DB.prepare("INSERT INTO work_orders (id, company_id, source, inbox_message_id, subject, received_at, status, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'done', ?, ?, ?)")
      .bind(woId, companyId, source, inboxMessageId, String(subject).slice(0, 300), receivedAt || nowIso(), "Invoices for jobs already set up", userId, nowIso()).run();
    for (const p of hit) await env.DB.prepare("UPDATE work_order_jobs SET invoice_file_id = ?, invoice_pages = ? WHERE id = ?").bind(p.invoice.fid, p.invoice.pages.join(","), p.id).run();
    lateInvoices = hit.length;
    return { id: woId, jobs: 0, invoices: lateInvoices };
  }
  if (!jobs.length) return null;

  await saveFiles(env, woId, read);
  await env.DB.prepare("INSERT INTO work_orders (id, company_id, source, inbox_message_id, subject, received_at, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)")
    .bind(woId, companyId, source, inboxMessageId, String(subject).slice(0, 300), receivedAt || nowIso(), userId, nowIso()).run();
  for (const j of jobs) {
    let status = "new", appointmentId = null, customerId = null, contactId = null, note = null;
    const prev = j.jobNumber ? await env.DB.prepare(`SELECT * FROM work_order_jobs WHERE company_id IS ? AND job_number = ? AND status IN ('new','created','changed') ORDER BY created_at DESC LIMIT 1`).bind(companyId, j.jobNumber).first() : null;
    if (prev) {
      const pd = parse(prev);
      if (prev.status === "created") {
        appointmentId = prev.appointment_id; customerId = prev.customer_id; contactId = prev.contact_id;
        if (pd.date === j.date && pd.start === j.start && pd.end === j.end) { status = "duplicate"; note = "Already set up"; }
        else { status = "changed"; note = `Was ${pd.date} ${pd.start}–${pd.end}`; }
      } else {
        await env.DB.prepare("UPDATE work_order_jobs SET status = 'skipped', note = 'Replaced by a newer sheet', done_at = ? WHERE id = ?").bind(nowIso(), prev.id).run();
      }
    }
    const { fid, invoice, ...data } = j;
    await env.DB.prepare(`INSERT INTO work_order_jobs (id, work_order_id, company_id, job_number, file_id, page, data, status, customer_id, contact_id, appointment_id, invoice_file_id, invoice_pages, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(newId("woj_"), woId, companyId, j.jobNumber || null, fid, j.page, JSON.stringify(data), status, customerId, contactId, appointmentId,
      invoice?.fid || null, invoice ? invoice.pages.join(",") : null, note, nowIso()).run();
  }
  await closeIfDone(env, woId);
  return { id: woId, jobs: jobs.length, invoices: jobs.filter((j) => j.invoice).length };
}

async function saveFiles(env, woId, files) {
  for (const f of files) {
    if (env.FILES) await env.FILES.put(f.key, f.bytes, { httpMetadata: { contentType: "application/pdf" } });
    await env.DB.prepare("INSERT INTO work_order_files (id, work_order_id, name, r2_key, kind, pages, readable, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(f.fid, woId, String(f.name || "file.pdf").slice(0, 200), f.key, f.kind, f.pages.length || null, f.readable, nowIso()).run();
  }
}

async function closeIfDone(env, woId) {
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM work_order_jobs WHERE work_order_id = ? AND status IN ('new','changed')").bind(woId).first();
  await env.DB.prepare("UPDATE work_orders SET status = ? WHERE id = ?").bind(left.n ? "open" : "done", woId).run();
}

export async function workOrderCounts(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM work_order_jobs WHERE status IN ('new','changed')").first().catch(() => null);
  return { jobs: r?.n || 0 };
}

/** The technician for a sheet's "Michael JOHNSON": a Booma login, then a HighLevel user, by name. */
async function technicianFor(env, name) {
  const n = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!n) return "";
  const u = await env.DB.prepare("SELECT ghl_user_id FROM users WHERE active = 1 AND lower(name) = ? AND ghl_user_id IS NOT NULL").bind(n).first().catch(() => null);
  if (u?.ghl_user_id) return u.ghl_user_id;
  const { listUsers } = await import("../routes/schedule.js");
  const list = (await listUsers(env)) || [];
  return (list.find((x) => x.name.toLowerCase().replace(/\s+/g, " ") === n) || {}).id || "";
}

/** The company's customer already in Booma (same phone, or same street + suburb). */
async function ownedCustomer(env, companyId, d) {
  const { results } = await env.DB.prepare("SELECT * FROM customers WHERE owner_company_id = ? ORDER BY created_at DESC LIMIT 2000").bind(companyId).all();
  const phones = (d.phones || []).map(core).filter((p) => p.length >= 8);
  const street = String(d.address?.street || "").toLowerCase(), suburb = String(d.address?.suburb || "").toLowerCase();
  return results.find((c) => phones.includes(core(c.phone))) ||
    results.find((c) => street && suburb && String(c.address || "").toLowerCase().includes(street) && String(c.address || "").toLowerCase().includes(suburb)) || null;
}

function cleanEdits(e = {}) {
  const out = {};
  const t = (v, n) => String(v ?? "").trim().slice(0, n);
  if (/^\d{4}-\d{2}-\d{2}$/.test(e.date || "")) out.date = e.date;
  for (const k of ["start", "end"]) if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e[k] || "")) out[k] = e[k];
  for (const [k, n] of [["firstName", 80], ["lastName", 80], ["email", 150], ["instructions", 1000], ["title", 120]]) if (e[k] !== undefined) out[k] = t(e[k], n);
  if (e.phone !== undefined) { const p = phoneOf(e.phone); out.phones = p ? [p.number] : []; }
  if (e.address !== undefined && t(e.address, 200)) out.address = splitAddress(t(e.address, 200));
  if (Array.isArray(e.reports)) out.reports = e.reports.filter((k) => /^[a-z-]{3,60}$/.test(k)).slice(0, 3);
  return out;
}

/** Check-and-tap: the customer (the company's) and the booking. */
export async function createWorkOrderJob(env, user, jobId, { technicianId, edits } = {}) {
  const row = await env.DB.prepare("SELECT * FROM work_order_jobs WHERE id = ?").bind(jobId).first();
  if (!row) throw new HttpError(404, "That job isn't there any more.");
  if (row.status !== "new") throw new HttpError(409, row.status === "created" ? "That job is already set up." : "That job can't be created from here.");
  const company = row.company_id ? await env.DB.prepare("SELECT id, name FROM companies WHERE id = ?").bind(row.company_id).first() : null;
  if (!company) throw new HttpError(400, "Choose which company these jobs are for first.");
  const d = { ...parse(row), ...cleanEdits(edits) };
  if (edits && (edits.firstName !== undefined || edits.lastName !== undefined)) d.name = [d.firstName, d.lastName].filter(Boolean).join(" ");
  if (!d.date || !d.start) throw new HttpError(400, "Add the job's date and start time.");
  if (!d.firstName && !d.lastName && !d.business) throw new HttpError(400, "Add the customer's name.");
  const notes = [];

  // 1. the customer – the company's, never Booma's own
  let customer = await ownedCustomer(env, company.id, d), reused = Boolean(customer);
  if (!customer) {
    const { createCustomer } = await import("../routes/customers.js");
    const body = { firstName: d.firstName, lastName: d.lastName, phone: (d.phones || [])[0] || "", email: d.email || "", ownerCompanyId: company.id,
      address: { street: d.address?.street, suburb: d.address?.suburb, state: d.address?.state || "QLD", postcode: d.address?.postcode },
      ...(d.business ? { kind: "business", businessName: d.business } : {}) };
    let r = await createCustomer(env, user, body);
    if (r.duplicates) {
      // HighLevel already has this person (same phone/email): use that contact
      const dup = r.duplicates[0];
      const { customerForContact } = await import("../routes/contact.js");
      customer = await customerForContact(env, dup.id);
      reused = true;
      if (customer && !customer.owner_company_id) {
        const jobs = await env.DB.prepare("SELECT COUNT(*) AS n FROM job_records WHERE contact_id = ?").bind(dup.id).first();
        if (!jobs?.n) { // nobody's customer yet in Booma: becomes the company's
          await env.DB.prepare("UPDATE customers SET owner_company_id = ?, owner_set_at = ?, owner_set_by = ? WHERE id = ?").bind(company.id, nowIso(), user.id, customer.id).run();
          try { await ghlFetch(env, "/contacts/" + encodeURIComponent(dup.id) + "/tags", { method: "POST", body: { tags: ["booma-subcontract"] } }); } catch { /* tag later */ }
        } else notes.push("Already your own customer in HighLevel – left as yours (change on their page if they're " + company.name + "'s)");
      }
    } else customer = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(r.customer.id).first();
  }
  if (!customer || !customer.ghl_contact_id) throw new HttpError(502, "The customer couldn't be set up in HighLevel. Try again.");

  // 2. the booking (confirmed – the company has set the time)
  const { createAppointment, listCalendars } = await import("../routes/schedule.js");
  const tech = technicianId !== undefined && technicianId !== null && String(technicianId) !== "" ? String(technicianId) : await technicianFor(env, d.technician);
  const calendars = await listCalendars(env).catch(() => []);
  // the main booking calendar; if it isn't set, the first calendar in HighLevel (as the schedule lists them)
  const cal = calendars.find((c) => c.id === env.GHL_CALENDAR_ID) || calendars[0];
  const calendarId = env.GHL_CALENDAR_ID || (cal && cal.id);
  if (!calendarId) throw new HttpError(400, "No HighLevel calendar to book into – check Settings › Integrations.");
  if (cal && cal.needsTechnician && !tech) throw new HttpError(400, "Choose the technician – the “" + cal.name + "” calendar needs one.");
  const startMs = Date.parse(`${d.date}T${d.start}:00+10:00`);
  let endMs = d.end ? Date.parse(`${d.date}T${d.end}:00+10:00`) : startMs + 3600e3;
  if (!(endMs > startMs)) endMs = startMs + 3600e3;
  const short = company.name.split(/\s+/)[0];
  const title = `${d.title || "Job"} – ${d.name || customer.name} (${short} #${d.jobNumber || "?"})`.slice(0, 200);
  const extraPhones = (d.phones || []).slice(1);
  const noteText = [`${company.name} job ${d.jobNumber || ""}${d.type ? " · " + d.type : ""}${d.duration ? " · " + d.duration : ""}`,
    d.service ? "Service: " + d.service : "", d.instructions ? "Instructions: " + d.instructions : "", extraPhones.length ? "Other phone: " + extraPhones.join(", ") : "",
    d.fee && d.fee.total ? `${short}'s fee: $${Number(d.fee.total).toFixed(2)} incl GST` : ""].filter(Boolean).join("\n");
  const appointmentId = await createAppointment(env, { calendarId, contactId: customer.ghl_contact_id, startMs, endMs, title, address: d.address?.full || customer.address || "",
    notes: noteText, technicianId: tech, status: "confirmed", calendarName: cal && cal.name });
  if (!appointmentId) throw new HttpError(502, "HighLevel didn't confirm the booking. Check the calendar before trying again.");
  await env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, job_date, title) VALUES (?, ?, ?, ?)").bind(appointmentId, customer.ghl_contact_id, d.date, title).run();
  await env.DB.prepare("INSERT INTO job_events (job_id, user_id, type, detail) VALUES (NULL, ?, 'job.booked', ?)")
    .bind(user.id, JSON.stringify({ appointmentId, date: d.date, start: d.start, title, contactId: customer.ghl_contact_id, workOrder: row.work_order_id })).run().catch(() => {});
  await env.DB.prepare("UPDATE work_order_jobs SET status = 'created', data = ?, customer_id = ?, contact_id = ?, appointment_id = ?, note = ?, done_by = ?, done_at = ? WHERE id = ?")
    .bind(JSON.stringify(d), customer.id, customer.ghl_contact_id, appointmentId, notes.join(" · ") || null, user.id, nowIso(), row.id).run();
  await closeIfDone(env, row.work_order_id);
  return { appointmentId, customerId: customer.id, reusedCustomer: reused, technicianId: tech, note: notes.join(" · ") };
}

/** A re-sent sheet with a new time: move the booking. */
export async function applyWorkOrderChange(env, user, jobId) {
  const row = await env.DB.prepare("SELECT * FROM work_order_jobs WHERE id = ?").bind(jobId).first();
  if (!row || row.status !== "changed" || !row.appointment_id) throw new HttpError(409, "Nothing to change for that job.");
  const d = parse(row);
  const startMs = Date.parse(`${d.date}T${d.start}:00+10:00`);
  let endMs = d.end ? Date.parse(`${d.date}T${d.end}:00+10:00`) : startMs + 3600e3;
  if (!(endMs > startMs)) endMs = startMs + 3600e3;
  const { friendlyGhlError } = await import("../routes/schedule.js");
  try {
    await ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(row.appointment_id), { method: "PUT",
      body: { startTime: isoLocal(startMs), endTime: isoLocal(endMs), ignoreFreeSlotValidation: true, ignoreDateRange: true, toNotify: false }, version: "2021-04-15" });
  } catch (err) { throw friendlyGhlError(err); }
  await env.DB.prepare("UPDATE job_records SET job_date = ? WHERE appointment_id = ?").bind(d.date, row.appointment_id).run();
  // the earlier sheet's row is now history; this one is the job
  await env.DB.prepare("UPDATE work_order_jobs SET status = 'skipped', note = COALESCE(note, '') || ' · moved by a newer sheet' WHERE appointment_id = ? AND status = 'created' AND id <> ?").bind(row.appointment_id, row.id).run();
  await env.DB.prepare("UPDATE work_order_jobs SET status = 'created', note = ?, done_by = ?, done_at = ? WHERE id = ?").bind("Moved to the new time (" + (row.note || "") + ")", user.id, nowIso(), row.id).run();
  await closeIfDone(env, row.work_order_id);
  return { appointmentId: row.appointment_id };
}

export async function setWorkOrderJobStatus(env, user, jobId, to) {
  const row = await env.DB.prepare("SELECT * FROM work_order_jobs WHERE id = ?").bind(jobId).first();
  if (!row) throw new HttpError(404, "That job isn't there any more.");
  if (to === "skipped" && !ACTIVE.includes(row.status)) throw new HttpError(409, "Only a job still to set up can be skipped.");
  if (to === "new" && row.status !== "skipped") throw new HttpError(409, "Only a skipped job can be put back.");
  const back = to === "new" && row.appointment_id ? "changed" : to;
  await env.DB.prepare("UPDATE work_order_jobs SET status = ?, done_by = ?, done_at = ? WHERE id = ?").bind(back, user.id, nowIso(), row.id).run();
  await closeIfDone(env, row.work_order_id);
}

/** For the job window: the company's sheet details, which reports, and its invoice to print. */
export async function workOrderForAppointment(env, appointmentId) {
  const row = await env.DB.prepare(`SELECT j.*, c.name AS company_name FROM work_order_jobs j LEFT JOIN companies c ON c.id = j.company_id
    WHERE j.appointment_id = ? AND j.status IN ('created','duplicate') ORDER BY CASE j.status WHEN 'created' THEN 0 ELSE 1 END, j.created_at DESC LIMIT 1`).bind(appointmentId).first().catch(() => null);
  if (!row) return null;
  const d = parse(row);
  let invoice = row.invoice_file_id ? { fileId: row.invoice_file_id, pages: String(row.invoice_pages || "").split(",").filter(Boolean).map(Number) } : null;
  if (!invoice) { // an invoice that came with a later sheet for the same job
    const later = await env.DB.prepare("SELECT invoice_file_id, invoice_pages FROM work_order_jobs WHERE company_id IS ? AND job_number = ? AND invoice_file_id IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(row.company_id, row.job_number).first();
    if (later) invoice = { fileId: later.invoice_file_id, pages: String(later.invoice_pages || "").split(",").filter(Boolean).map(Number) };
  }
  return { companyName: row.company_name || "", jobNumber: row.job_number, type: d.type, duration: d.duration, service: d.service, instructions: d.instructions,
    fee: d.fee, reports: d.reports || [], sheet: row.file_id ? { fileId: row.file_id, page: row.page } : null, invoice };
}

/** Email attachments (from the Inbox) → a work order, if a known company sent job sheets. */
export async function workOrderFromEmail(env, { inboxMessageId, companyId, subject, receivedAt, attachments }) {
  const pdfs = attachments.filter((a) => /pdf/i.test(a.contentType || "") || /\.pdf$/i.test(a.name || "")).slice(0, 10);
  if (!pdfs.length) return null;
  return importWorkOrder(env, { companyId, source: "email", inboxMessageId, subject, receivedAt, files: pdfs.map((a) => ({ name: a.name, bytes: a.bytes })) });
}
