/*
 * Update 102: customer nurture, owned by Booma (HighLevel only carries the messages).
 *  - Review requests: completed jobs from the last 30 days and whether the customer has been asked. Settings › Customer nurture
 *    chooses who sends them: "highlevel" (as before – Booma adds the review tag at completion and a HighLevel workflow sends it)
 *    or "booma" (Booma sends its own text a few hours after completion, 9am–7pm, using the Google review link from
 *    Settings › Email signature; a customer is asked at most once a year).
 *  - Lapsed customers: last completed job 12–36 months ago, nothing booked, not sent a win-back message in the last 6 months.
 * Bulk sends are capped at 50 a go so a mistake can't text the whole list.
 */
import { HttpError, json, readJson, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { renderMessage, smsParts } from "../lib/templates.js";
import { loadBusinessSignature } from "../lib/signature.js";
import { businessFromEnv } from "./forms.js";
import { customerById, sendTo, bookedContacts } from "./contact.js";

export const NURTURE_DEFAULTS = { reviewsBy: "highlevel", reviewDelayHours: 2 };
const BULK_MAX = 50;
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "there";
const addDays = (s, n) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const monthsBetween = (a, b) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / (30.44 * 864e5)));

export async function nurtureSettings(env) {
  try { const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'nurture'").first(); return { ...NURTURE_DEFAULTS, ...(r ? JSON.parse(r.value) : {}) }; }
  catch { return { ...NURTURE_DEFAULTS }; }
}
async function reviewLink(env) {
  const biz = await loadBusinessSignature(env).catch(() => ({}));
  if (!biz.reviewUrl) throw new HttpError(400, "Add your Google review link first: Settings › Email signature › Business details › Google review link.");
  return biz.reviewUrl;
}

/** Send one review request text. Records it on the customer (and the job, if given). */
async function sendReview(env, c, link, appointmentId) {
  if (c.review_left_at) throw new HttpError(400, `${c.name} has already left a review.`); // update 115
  if (c.owner_company_id) throw new HttpError(400, `${c.name} is a company's customer – Booma doesn't ask them for reviews.`); // update 121
  const biz = businessFromEnv(env);
  const msg = await renderMessage(env, "review.request", { "first name": firstName(c.name), name: c.name, business: biz.name, phone: biz.phone, "review link": link });
  await sendTo(env, c, { type: "sms", message: msg.sms });
  const at = nowIso();
  await env.DB.prepare("UPDATE customers SET review_asked_at = ? WHERE id = ?").bind(at, c.id).run();
  if (appointmentId) await env.DB.prepare("UPDATE job_records SET review_sent_at = ? WHERE appointment_id = ?").bind(at, appointmentId).run();
}

/** Hourly (cron): when Booma sends review requests, text customers whose job was completed (with "Ask for a review") a few hours ago. */
export async function reviewCron(env, now = new Date()) {
  const s = await nurtureSettings(env);
  if (s.reviewsBy !== "booma") return { ran: false };
  const hour = new Date(now.getTime() + 10 * 3600e3).getUTCHours();
  if (hour < 9 || hour >= 19) return { ran: false };
  let link; try { link = await reviewLink(env); } catch { return { ran: false, reason: "no review link" }; }
  const due = new Date(now.getTime() - (Number(s.reviewDelayHours) || 2) * 3600e3).toISOString(), since = new Date(now.getTime() - 72 * 3600e3).toISOString();
  const yearAgo = new Date(now.getTime() - 365 * 864e5).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT r.appointment_id, c.* FROM job_records r JOIN customers c ON c.ghl_contact_id = r.contact_id
      WHERE r.review_tagged = 1 AND r.review_sent_at IS NULL AND r.completed_at <= ? AND r.completed_at >= ?
        AND (c.review_asked_at IS NULL OR c.review_asked_at < ?) AND c.review_left_at IS NULL AND c.owner_company_id IS NULL ORDER BY r.completed_at LIMIT 20`).bind(due, since, yearAgo).all();
  let sent = 0, failed = 0;
  const done = new Set();
  for (const row of results) {
    if (done.has(row.id)) { await env.DB.prepare("UPDATE job_records SET review_sent_at = ? WHERE appointment_id = ?").bind(nowIso(), row.appointment_id).run(); continue; }
    try { await sendReview(env, row, link, row.appointment_id); sent++; done.add(row.id); }
    catch (err) { failed++; await env.DB.prepare("UPDATE job_records SET review_sent_at = ? WHERE appointment_id = ?").bind("failed: " + String(err?.message || err).slice(0, 80), row.appointment_id).run(); }
  }
  return { ran: true, sent, failed };
}

export function registerNurtureRoutes(router) {
  router.get("/api/settings/nurture", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const biz = await loadBusinessSignature(env).catch(() => ({}));
    return json({ success: true, settings: await nurtureSettings(env), reviewUrl: biz.reviewUrl || "" });
  });
  router.put("/api/settings/nurture", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), s = await nurtureSettings(env);
    if (["highlevel", "booma"].includes(b.reviewsBy)) s.reviewsBy = b.reviewsBy;
    const h = Number(b.reviewDelayHours); if (Number.isFinite(h) && h >= 0 && h <= 48) s.reviewDelayHours = Math.round(h);
    if (s.reviewsBy === "booma") await reviewLink(env);
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('nurture', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(s)).run();
    return json({ success: true, settings: s });
  });

  // Completed jobs in the last N days and whether each customer has been asked for a review.
  router.get("/api/nurture/reviews", async ({ env, user, url }) => {
    requireRole(user, "admin", "office");
    const days = Math.min(Math.max(parseInt(url.searchParams.get("days"), 10) || 30, 1), 120);
    const since = addDays(brisbaneToday(), -days), yearAgo = new Date(Date.now() - 365 * 864e5).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT r.appointment_id, r.completed_on, r.service_type, r.review_tagged, r.review_sent_at, c.id AS customer_id, c.name, c.phone, c.review_asked_at, c.review_left_at
         FROM job_records r JOIN customers c ON c.ghl_contact_id = r.contact_id
        WHERE r.completed_at IS NOT NULL AND r.kind = 'job' AND COALESCE(r.completed_on, substr(r.completed_at, 1, 10)) >= ? AND c.owner_company_id IS NULL
        ORDER BY r.completed_at DESC LIMIT 300`).bind(since).all();
    const seen = new Set(), list = [];
    for (const r of results) {
      if (seen.has(r.customer_id)) continue; // latest job per customer
      seen.add(r.customer_id);
      const askedRecently = r.review_asked_at && r.review_asked_at >= yearAgo;
      list.push({ appointmentId: r.appointment_id, customerId: r.customer_id, name: r.name, phone: r.phone || "", completedOn: r.completed_on, serviceType: r.service_type || "",
        tagged: !!r.review_tagged, askedAt: r.review_asked_at || null, sentForJob: r.review_sent_at || null, leftAt: r.review_left_at || null, canAsk: !askedRecently && !r.review_left_at && !!r.phone });
    }
    return json({ success: true, days, reviews: list, settings: await nurtureSettings(env) });
  });
  router.post("/api/nurture/reviews/send", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request), items = Array.isArray(b.items) ? b.items.slice(0, BULK_MAX + 1) : [];
    if (!items.length) throw new HttpError(400, "Choose who to ask.");
    if (items.length > BULK_MAX) throw new HttpError(400, `That's more than ${BULK_MAX} at once – send them in smaller groups.`);
    const link = await reviewLink(env), out = [];
    if (b.preview) { // update 109: the first one, not sent
      const c = await customerById(env, String(items[0].customerId || "")), biz = businessFromEnv(env);
      const msg = await renderMessage(env, "review.request", { "first name": firstName(c.name), name: c.name, business: biz.name, phone: biz.phone, "review link": link });
      return json({ success: true, preview: { name: c.name, from: biz.name, to: c.phone || "", sms: msg.sms, ...smsParts(msg.sms || ""), count: items.length } });
    }
    for (const it of items) {
      try { await sendReview(env, await customerById(env, String(it.customerId || "")), link, it.appointmentId ? String(it.appointmentId) : null); out.push({ customerId: it.customerId, ok: true }); }
      catch (err) { out.push({ customerId: it.customerId, ok: false, error: String(err?.message || err) }); }
    }
    return json({ success: true, results: out, sent: out.filter((x) => x.ok).length });
  });

  // Lapsed: last completed job 12–36 months ago (or ?months=), nothing booked in the next 4 months, no win-back in 6 months.
  router.get("/api/nurture/lapsed", async ({ env, user, url }) => {
    requireRole(user, "admin", "office");
    const months = [12, 18, 24].includes(Number(url.searchParams.get("months"))) ? Number(url.searchParams.get("months")) : 12;
    const today = brisbaneToday(), to = addDays(today, -Math.round(months * 30.44)), from = addDays(today, -Math.round(36 * 30.44));
    const halfYear = new Date(Date.now() - 182 * 864e5).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.name, c.phone, c.email, c.address, c.winback_sent_at, c.ghl_contact_id, MAX(COALESCE(r.completed_on, substr(r.completed_at, 1, 10))) AS last_service,
              (SELECT service_type FROM job_records x WHERE x.contact_id = c.ghl_contact_id AND x.completed_at IS NOT NULL ORDER BY x.completed_at DESC LIMIT 1) AS service_type
         FROM customers c JOIN job_records r ON r.contact_id = c.ghl_contact_id AND r.completed_at IS NOT NULL
        WHERE c.owner_company_id IS NULL
        GROUP BY c.id HAVING last_service BETWEEN ? AND ? ORDER BY last_service DESC LIMIT 300`).bind(from, to).all();
    const known = await bookedContacts(env, today).catch(() => ({ booked: new Set(), checked: false }));
    const list = results.filter((r) => !known.booked.has(r.ghl_contact_id)).map((r) => ({ customerId: r.id, name: r.name, phone: r.phone || "", email: r.email || "", address: r.address || "",
      lastService: r.last_service, serviceType: r.service_type || "", months: monthsBetween(r.last_service, today), winbackAt: r.winback_sent_at || null,
      canSend: !!r.phone && !(r.winback_sent_at && r.winback_sent_at >= halfYear) }));
    return json({ success: true, months, lapsed: list, bookedChecked: known.checked !== false });
  });
  router.post("/api/nurture/winback/send", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request), ids = Array.isArray(b.customerIds) ? b.customerIds.slice(0, BULK_MAX + 1) : [];
    if (!ids.length) throw new HttpError(400, "Choose who to send to.");
    if (ids.length > BULK_MAX) throw new HttpError(400, `That's more than ${BULK_MAX} at once – send them in smaller groups.`);
    const biz = businessFromEnv(env), today = brisbaneToday(), out = [];
    for (const id of (b.preview ? ids.slice(0, 1) : ids)) {
      try {
        const c = await customerById(env, String(id));
        if (c.owner_company_id) throw new HttpError(400, c.name + " is a company's customer – Booma doesn't market to them."); // update 121
        const last = await env.DB.prepare("SELECT MAX(COALESCE(completed_on, substr(completed_at, 1, 10))) AS d FROM job_records WHERE contact_id = ? AND completed_at IS NOT NULL").bind(c.ghl_contact_id).first();
        const m = last?.d ? monthsBetween(last.d, today) : 12;
        const msg = await renderMessage(env, "customer.winback", { "first name": firstName(c.name), name: c.name, business: biz.name, phone: biz.phone, months: m + " months" });
        if (b.preview) return json({ success: true, preview: { name: c.name, from: biz.name, to: c.phone || "", sms: msg.sms, ...smsParts(msg.sms || ""), count: ids.length } }); // update 109: not sent
        await sendTo(env, c, { type: "sms", message: msg.sms });
        await env.DB.prepare("UPDATE customers SET winback_sent_at = ? WHERE id = ?").bind(nowIso(), c.id).run();
        out.push({ customerId: id, ok: true });
      } catch (err) { out.push({ customerId: id, ok: false, error: String(err?.message || err) }); }
    }
    return json({ success: true, results: out, sent: out.filter((x) => x.ok).length });
  });
}
