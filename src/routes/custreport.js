/*
 * Update 116: Customers report (Customers › Report). One row per customer: type, recurring or not, jobs, status, money,
 * reviews and open items – searched, filtered and sorted in the browser, downloadable as a spreadsheet, with saved views
 * and a text to the filtered list (50 at a time, like Nurture).
 * HighLevel's customer type, tags and date added are copied into Booma by "Update from HighLevel" (and nightly at 3am),
 * which also adds HighLevel contacts Booma hasn't seen yet – so the report covers everyone, not only customers opened in Booma.
 */
import { HttpError, json, readJson, nowIso, newId, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch } from "../lib/ghl.js";
import { REPORT_BILLED } from "../lib/billingstate.js";
import { suburbFrom } from "../lib/social.js";
import { businessFromEnv } from "./forms.js";
import { customerById, sendTo } from "./contact.js";
import { listCalendars } from "./schedule.js";
import { CUSTOMER_TYPES } from "./customers.js";
import { autoLeadSourceByContactStmt, getLeadSources } from "./leads.js"; // update 119
import { smsParts } from "../lib/templates.js";

const CUSTOMER_TYPE_FIELD = "hvtPe60LZgCAwn0TJ3Cs";
const NOT_CUSTOMERS = ["booma-accounts", "booma-third-party"]; // accounts-department emails, agents (updates 62, 97)
const BULK_MAX = 50;
const PAGE = 100;
const FREQ_DAYS = { weekly: 7, fortnightly: 14, monthly: 30, "2-monthly": 61, quarterly: 91, "6-monthly": 182, yearly: 365 };
const FREQ_LABEL = { weekly: "Weekly", fortnightly: "Fortnightly", monthly: "Monthly", "2-monthly": "Every 2 months", quarterly: "Quarterly", "6-monthly": "6-monthly", yearly: "Yearly" };
const addDays = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "there";
const parseJson = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

/* ---------------- HighLevel → Booma ---------------- */

function contactName(c) {
  const person = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
  return clip(c.contactName || person || c.companyName || c.email || c.phone || "", 150);
}
function contactAddress(c) {
  return clip([c.address1 || c.address, c.city, [c.state, c.postalCode].filter(Boolean).join(" ")].map((x) => String(x || "").trim()).filter(Boolean).join(", "), 300);
}

/** Read up to `maxPages` pages of HighLevel contacts from `startPage`; add new ones, refresh type/tags/dates on known ones. */
export async function syncCustomers(env, { startPage = 1, maxPages = 10 } = {}) {
  let page = Math.max(1, startPage | 0), added = 0, updated = 0, skipped = 0, total = null, done = false;
  const at = nowIso();
  for (let i = 0; i < maxPages; i++, page++) {
    const r = await ghlFetch(env, "/contacts/search", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, pageLimit: PAGE, page } });
    const list = r.contacts || [];
    if (typeof r.total === "number") total = r.total;
    // One look-up and one batch of writes per page (D1 limits how many queries one request may make).
    const ids = list.filter((c) => c && c.id).map((c) => c.id);
    const knownRows = ids.length ? (await env.DB.prepare(`SELECT id, ghl_contact_id FROM customers WHERE ghl_contact_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results : [];
    const known = new Map(knownRows.map((k) => [k.ghl_contact_id, k.id]));
    const stmts = [];
    for (const c of list) {
      if (!c || !c.id) continue;
      const tags = Array.isArray(c.tags) ? c.tags.filter((t) => typeof t === "string").map((t) => t.slice(0, 80)).slice(0, 60) : [];
      const typeVal = ((c.customFields || []).find((f) => f.id === CUSTOMER_TYPE_FIELD) || {}).value;
      const type = CUSTOMER_TYPES.includes(typeVal) ? typeVal : null;
      if (!known.has(c.id)) {
        if (tags.some((t) => NOT_CUSTOMERS.includes(t))) { skipped++; continue; }
        const name = contactName(c);
        if (!name) { skipped++; continue; }
        stmts.push(env.DB.prepare(`INSERT INTO customers (id, ghl_contact_id, name, phone, email, address, customer_type, ghl_tags, ghl_added_at, dnd, ghl_synced_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(ghl_contact_id) DO NOTHING`)
          .bind(newId("cus"), c.id, name, clip(c.phone, 40) || null, clip(c.email, 150) || null, contactAddress(c) || null, type, JSON.stringify(tags),
            clip(c.dateAdded, 40) || null, c.dnd ? 1 : 0, at));
        added++;
      } else {
        // Names and details Booma already has are left alone (Booma edits them in HighLevel itself); blanks are filled in.
        stmts.push(env.DB.prepare(`UPDATE customers SET customer_type = ?, ghl_tags = ?, ghl_added_at = COALESCE(?, ghl_added_at), dnd = ?, ghl_synced_at = ?,
            phone = COALESCE(NULLIF(phone, ''), ?), email = COALESCE(NULLIF(email, ''), ?), address = COALESCE(NULLIF(address, ''), ?) WHERE id = ?`)
          .bind(type, JSON.stringify(tags), clip(c.dateAdded, 40) || null, c.dnd ? 1 : 0, at, clip(c.phone, 40) || null, clip(c.email, 150) || null, contactAddress(c) || null, known.get(c.id)));
        updated++;
      }
      const ls = autoLeadSourceByContactStmt(env, c.id, c); // update 119: lead source from HighLevel's attribution, only when empty
      if (ls) stmts.push(ls);
    }
    if (stmts.length) await env.DB.batch(stmts);
    if (list.length < PAGE) { done = true; break; }
  }
  const state = { at, done, nextPage: done ? 1 : page, total, added, updated, skipped };
  if (done) await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('custreport_synced_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(at).run();
  return state;
}

/** 3am Brisbane each night: refresh from HighLevel (up to 3,000 contacts a night; larger lists carry on the next night). */
export async function customerSyncCron(env, now = new Date()) {
  if ((now.getUTCHours() + 10) % 24 !== 3 || !env.GHL_API_TOKEN) return { ran: false };
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'custreport_sync_page'").first().catch(() => null);
  const r = await syncCustomers(env, { startPage: Number(row?.value) || 1, maxPages: 30 });
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('custreport_sync_page', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(r.done ? 1 : r.nextPage)).run();
  return { ran: true, ...r };
}

/** Earliest booked HighLevel appointment per contact in the next 180 days (null when HighLevel couldn't be read). */
async function bookedDates(env, today) {
  const out = new Map();
  try {
    const startMs = Date.parse(today + "T00:00:00+10:00"), endMs = startMs + 180 * 864e5;
    const cals = await listCalendars(env);
    const res = await Promise.allSettled(cals.map((cal) => ghlFetch(env, "/calendars/events?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID) +
      "&calendarId=" + encodeURIComponent(cal.id) + "&startTime=" + startMs + "&endTime=" + endMs, { version: "2021-04-15" })));
    let ok = false;
    for (const r of res) {
      if (r.status !== "fulfilled") continue;
      ok = true;
      for (const e of r.value.events || []) {
        if (!e.contactId || /cancel|invalid|noshow/i.test(String(e.appointmentStatus || ""))) continue;
        const d = new Date(Date.parse(e.startTime) + 10 * 36e5).toISOString().slice(0, 10);
        if (!out.has(e.contactId) || d < out.get(e.contactId)) out.set(e.contactId, d);
      }
    }
    return ok || !cals.length ? out : null;
  } catch { return null; }
}

/* ---------------- The report ---------------- */

export async function buildCustomerReport(env, { today = brisbaneToday(), booked } = {}) {
  const all = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then((r) => r.results);
  const [custs, jobs, services, latest, visits, openJobs, series, seriesLast, invs, quotes, unbilled] = await Promise.all([
    all(`SELECT id, ghl_contact_id, name, phone, email, address, kind, is_builder, customer_type, ghl_tags, ghl_added_at, created_at, review_asked_at,
            review_left_at, dnd, lead_source, owner_company_id, (SELECT name FROM companies co WHERE co.id = customers.owner_company_id) AS owner_name FROM customers`),
    all(`SELECT contact_id, COUNT(*) AS n, MIN(d) AS first, MAX(d) AS last FROM
           (SELECT contact_id, COALESCE(completed_on, substr(completed_at, 1, 10)) AS d FROM job_records WHERE completed_at IS NOT NULL AND kind = 'job' AND contact_id IS NOT NULL)
         GROUP BY contact_id`),
    all(`SELECT contact_id, service_type, COUNT(*) AS n FROM job_records WHERE completed_at IS NOT NULL AND service_type IS NOT NULL AND service_type != '' GROUP BY contact_id, service_type`),
    all(`SELECT r.contact_id, r.next_due FROM job_records r WHERE r.completed_at IS NOT NULL AND r.completed_at =
           (SELECT MAX(x.completed_at) FROM job_records x WHERE x.contact_id = r.contact_id AND x.completed_at IS NOT NULL)`),
    all(`SELECT contact_id, MIN(date) AS d FROM planned_visits WHERE status IN ('planned','booked') AND date >= ? GROUP BY contact_id`, today),
    all(`SELECT contact_id, MIN(job_date) AS d FROM job_records WHERE completed_at IS NULL AND job_date >= ? GROUP BY contact_id`, today),
    all(`SELECT id, contact_id, frequency, title, cancelled_at FROM job_series`),
    all(`SELECT series_id, MAX(COALESCE(completed_on, substr(completed_at, 1, 10))) AS last FROM job_records WHERE series_id IS NOT NULL AND completed_at IS NOT NULL GROUP BY series_id`),
    all(`SELECT customer_id, COUNT(*) AS n, SUM(total) AS total, SUM(amount_due) AS due,
            SUM(CASE WHEN amount_due > 0 AND due_date < ? THEN amount_due ELSE 0 END) AS overdue
           FROM invoices WHERE status NOT IN ('voided','pending') AND archived_at IS NULL AND customer_id IS NOT NULL GROUP BY customer_id`, today),
    all(`SELECT customer_id, COUNT(*) AS n FROM quotes WHERE status = 'sent' AND archived_at IS NULL GROUP BY customer_id`),
    all(`SELECT s.customer_id, COUNT(*) AS n FROM form_submissions s WHERE s.status = 'submitted' AND s.archived_at IS NULL AND s.company_id IS NULL
           AND s.customer_id IS NOT NULL AND NOT ${REPORT_BILLED.replace(/\s+/g, " ")} GROUP BY s.customer_id`),
  ]);
  const by = (rows, k) => new Map(rows.map((r) => [r[k], r]));
  const J = by(jobs, "contact_id"), L = by(latest, "contact_id"), V = by(visits, "contact_id"), O = by(openJobs, "contact_id"),
    I = by(invs, "customer_id"), Q = by(quotes, "customer_id"), U = by(unbilled, "customer_id"), SL = by(seriesLast, "series_id");
  const S = new Map();
  for (const s of services) { if (!S.has(s.contact_id)) S.set(s.contact_id, []); S.get(s.contact_id).push(s); }
  const SR = new Map();
  for (const s of series) { if (!SR.has(s.contact_id)) SR.set(s.contact_id, []); SR.get(s.contact_id).push(s); }

  const rows = [];
  for (const c of custs) {
    const tags = parseJson(c.ghl_tags, []);
    if (tags.some((t) => NOT_CUSTOMERS.includes(t))) continue;
    const cid = c.ghl_contact_id || "", j = J.get(cid), inv = I.get(c.id);
    const svc = (S.get(cid) || []).sort((a, b) => b.n - a.n);
    const nextBooked = [V.get(cid)?.d, O.get(cid)?.d, booked ? booked.get(cid) : null].filter(Boolean).sort()[0] || null;

    // Recurring: a series that isn't cancelled and still has a visit coming, or was serviced within 1½ times its interval.
    let recurring = null, lostRecurring = null;
    for (const s of SR.get(cid) || []) {
      const every = FREQ_DAYS[s.frequency] || 365, last = SL.get(s.id)?.last || null;
      const live = !s.cancelled_at && (nextBooked || (last && daysBetween(last, today) <= Math.round(every * 1.5) + 14));
      const item = { frequency: FREQ_LABEL[s.frequency] || s.frequency, service: s.title || "", last };
      if (live) { if (!recurring || every < (FREQ_DAYS[recurring.key] || 999)) recurring = { ...item, key: s.frequency }; }
      else if (!lostRecurring || (last || "") > (lostRecurring.last || "")) lostRecurring = { ...item, stopped: s.cancelled_at ? s.cancelled_at.slice(0, 10) : last };
    }
    if (recurring) lostRecurring = null;

    const lastJob = j?.last || null, n = j?.n || 0, nextDue = L.get(cid)?.next_due || null;
    const since = lastJob ? daysBetween(lastJob, today) : null;
    let status;
    if (!n) status = Q.get(c.id) ? "quoted" : "never";
    else if (nextBooked) status = n === 1 && since <= 90 ? "new" : "active";
    else if (nextDue && nextDue <= addDays(today, 30)) status = "due";
    else if (since <= 365) status = n === 1 && since <= 90 ? "new" : "active";
    else if (since <= 548) status = "lapsed12";
    else if (since <= 730) status = "lapsed18";
    else status = "lapsed24";

    const invoiced = Math.round((inv?.total || 0) * 100) / 100, owing = Math.round((inv?.due || 0) * 100) / 100;
    const hasAnything = n || inv || Q.get(c.id) || U.get(c.id);
    rows.push({
      id: c.id, contactId: cid || null, name: c.name, phone: c.phone || "", email: c.email || "", address: c.address || "", suburb: suburbFrom(c.address || ""),
      kind: c.kind === "business" ? "Business" : "Home", builder: !!c.is_builder, type: c.customer_type || "", tags,
      since: (c.ghl_added_at || c.created_at || "").slice(0, 10) || null,
      jobs: n, firstJob: j?.first || null, lastJob, monthsSince: since === null ? null : Math.floor(since / 30.44),
      service: svc[0]?.service_type || "", services: svc.map((s) => s.service_type),
      recurring: !!recurring, frequency: recurring?.frequency || "", recurringService: recurring?.service || "",
      lostRecurring: lostRecurring ? { frequency: lostRecurring.frequency, service: lostRecurring.service, stopped: lostRecurring.stopped } : null,
      nextVisit: nextBooked, nextDue, status,
      invoiced, paid: Math.round((invoiced - owing) * 100) / 100, owing, overdue: Math.round((inv?.overdue || 0) * 100) / 100,
      avgJob: n || inv?.n ? Math.round((invoiced / Math.max(n, inv?.n || 0)) * 100) / 100 : 0,
      leadSource: c.lead_source || "", // update 119
      owner: c.owner_company_id ? c.owner_name || "a company" : null, // update 121: a company's customer – no marketing
      review: c.review_left_at ? "left" : c.review_asked_at ? "asked" : "no", reviewAt: (c.review_left_at || c.review_asked_at || "").slice(0, 10) || null,
      quotesOpen: Q.get(c.id)?.n || 0, unbilledReports: U.get(c.id)?.n || 0, dnd: !!c.dnd, active: !!hasAnything,
    });
  }
  return rows;
}

/* ---------------- Routes ---------------- */

const viewsKey = (user) => "custreport_views:" + user.id;

export function registerCustomerReportRoutes(router) {
  router.get("/api/customer-report", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const today = brisbaneToday();
    const booked = await bookedDates(env, today);
    const rows = await buildCustomerReport(env, { today, booked: booked || new Map() });
    const synced = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'custreport_synced_at'").first().catch(() => null);
    const views = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(viewsKey(user)).first().catch(() => null);
    return json({ success: true, today, rows, types: CUSTOMER_TYPES, leadSources: await getLeadSources(env), syncedAt: synced?.value || null, bookedChecked: !!booked, views: parseJson(views?.value, []), bulkMax: BULK_MAX });
  });

  // "Update from HighLevel": the browser calls this page by page until done.
  router.post("/api/customer-report/sync", async ({ env, user, request }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    if (!env.GHL_API_TOKEN) throw new HttpError(400, "HighLevel isn't connected (Settings › Business › Integrations).");
    return json({ success: true, ...(await syncCustomers(env, { startPage: Number(b.page) || 1, maxPages: 5 })) });
  });

  // Saved views: name + the filters, per person.
  router.put("/api/customer-report/views", async ({ env, user, request }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const views = (Array.isArray(b.views) ? b.views : []).slice(0, 30).map((v) => ({ name: clip(v.name, 60), filters: v.filters && typeof v.filters === "object" ? v.filters : {} }))
      .filter((v) => v.name);
    const value = JSON.stringify(views);
    if (value.length > 20000) throw new HttpError(400, "Too many saved views.");
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(viewsKey(user), value).run();
    return json({ success: true, views });
  });

  // Text the filtered customers (50 at a time). {first name}, {name}, {business}, {phone} are filled in. preview: first one only, nothing sent.
  router.post("/api/customer-report/text", async ({ env, user, request }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const ids = Array.isArray(b.customerIds) ? [...new Set(b.customerIds.map(String))] : [];
    const message = clip(b.message, 1000);
    if (!ids.length) throw new HttpError(400, "No customers in the list.");
    if (ids.length > BULK_MAX) throw new HttpError(400, `That's ${ids.length} customers – up to ${BULK_MAX} at once. Narrow the filters and send in smaller groups.`);
    if (!message) throw new HttpError(400, "Type the message.");
    const biz = businessFromEnv(env);
    const fill = (c) => message.replace(/\{\s*first name\s*\}/gi, firstName(c.name)).replace(/\{\s*name\s*\}/gi, c.name)
      .replace(/\{\s*business\s*\}/gi, biz.name || "").replace(/\{\s*phone\s*\}/gi, biz.phone || "");
    const out = [];
    for (const id of b.preview ? ids.slice(0, 1) : ids) {
      try {
        const c = await customerById(env, id);
        if (b.preview) return json({ success: true, preview: { name: c.name, to: c.phone || "", sms: fill(c), ...smsParts(fill(c)), count: ids.length } });
        if (c.dnd) throw new HttpError(400, "Do not disturb is on in HighLevel.");
        if (c.owner_company_id) throw new HttpError(400, "A company's customer – Booma doesn't market to them."); // update 121
        await sendTo(env, c, { type: "sms", message: fill(c) });
        out.push({ customerId: id, name: c.name, ok: true });
      } catch (err) { out.push({ customerId: id, ok: false, error: String(err?.message || err) }); }
    }
    return json({ success: true, results: out, sent: out.filter((x) => x.ok).length });
  });
}
