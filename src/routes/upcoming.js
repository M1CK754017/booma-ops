/*
 * Update 125: what's coming up for one customer (customer page › Timeline, above "Today").
 *
 * GET    /api/customers/:id/upcoming        texts/emails/tasks the reminder rules will send (with the exact wording),
 *                                           services due, quotes about to expire, invoices falling due, a review
 *                                           request waiting to go, an agreement reminder. Booked jobs and planned
 *                                           visits already come with the customer page itself.
 * POST   /api/customers/:id/upcoming/skip   { ruleId, key }  admin/office: that one reminder won't send
 * DELETE /api/customers/:id/upcoming/skip   { ruleId, key }  undo
 *
 * Nothing here sends anything. A skip is a reminder_log row with status 'skipped' – the hourly run already
 * treats any row for a rule + target as done.
 */
import { HttpError, json, readJson, newId, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { candidates, fillsFor, fillIn, remindersOn } from "./reminders.js";
import { nurtureSettings } from "./nurture.js";
import { agreementSettings } from "./agreements.js";

const DAY = 864e5;
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const at = (date, time = "09:00") => new Date(Date.parse(`${date}T${time}:00+10:00`)).toISOString();
const money = (n) => "$" + Number(n || 0).toFixed(2);
const CHANNEL = { sms: "Text", email: "Email", sms_email: "Text + email", task: "To do task" };

function ruleWhen(r) {
  const unit = r.offset_value === 1 ? r.offset_unit.replace(/s$/, "") : r.offset_unit;
  const what = { before_planned: "before a planned visit", before_job: "before a booked job", after_job: "after a completed job", service_due: "before a service is due" }[r.anchor] || "";
  return `${r.offset_value} ${unit} ${what}`;
}

export async function upcomingFor(env, origin, customer, { now = Date.now() } = {}) {
  const items = [], today = brisbaneToday();
  const contactId = customer.ghl_contact_id;

  // 1. reminder rules: what each will send, when, with the wording filled in
  let paused = false;
  try {
    const { results: rules } = await env.DB.prepare("SELECT * FROM reminder_rules WHERE active = 1 ORDER BY sort").all();
    if (rules.length && contactId) {
      paused = !(await remindersOn(env));
      const list = (await candidates(env, rules, { now, mode: "preview", days: 400, contactId })).filter((c) => c.contactId === contactId);
      const keys = list.map((c) => c.rule.id + "|" + c.key);
      const logged = new Map();
      if (keys.length) {
        const { results } = await env.DB.prepare(`SELECT rule_id, target_key, status, detail FROM reminder_log WHERE contact_id = ?`).bind(contactId).all();
        for (const l of results) logged.set(l.rule_id + "|" + l.target_key, l);
      }
      for (const c of list) {
        const r = c.rule;
        if (customer.owner_company_id && (r.anchor === "after_job" || r.anchor === "service_due")) continue; // a company's customer: no marketing
        const log = logged.get(r.id + "|" + c.key);
        if (log && log.status !== "skipped") continue;
        const v = await fillsFor(env, origin, { ...c, visit: null }, customer);
        const text = fillIn(r.message, v), subject = r.subject ? fillIn(r.subject, v) : "";
        const noWay = r.action === "sms" ? !customer.phone : r.action === "email" ? !customer.email : r.action === "sms_email" ? !customer.phone && !customer.email : false;
        items.push({
          kind: r.action === "task" ? "task" : "message", type: "message", date: new Date(c.dueAt).toISOString(),
          title: r.action === "task" ? "To do: " + text.slice(0, 80) : r.name, label: CHANNEL[r.action] || "Message",
          detail: "Rule: " + ruleWhen(r) + (c.title ? " · for " + String(c.title).slice(0, 60) : ""),
          preview: r.action === "task" ? "" : text, subject, ruleId: r.id, key: c.key,
          skipped: Boolean(log), skippedNote: log ? log.detail || "Skipped" : "", wontSend: noWay ? (r.action === "email" ? "No email address – it won't send" : "No mobile number – it won't send") : ""
        });
      }
    }
  } catch (err) { console.error("Upcoming reminders failed", String(err?.message || err)); }

  // 2. services due (latest completed job of each kind)
  if (contactId) {
    const { results } = await env.DB.prepare(`SELECT service_type, title, next_due FROM job_records WHERE contact_id = ? AND completed_at IS NOT NULL AND next_due IS NOT NULL ORDER BY completed_at DESC LIMIT 50`).bind(contactId).all();
    const t = results.find((r) => /termite/i.test((r.service_type || "") + " " + (r.title || ""))), g = results.find((r) => !/termite/i.test((r.service_type || "") + " " + (r.title || "")));
    for (const [row, what] of [[g, "General pest"], [t, "Termite inspection"]]) {
      if (!row || row.next_due < today) continue;
      items.push({ kind: "due", type: "job", date: at(row.next_due, "08:00"), title: what + " due", label: "Service due", detail: row.service_type || row.title || "", link: "" });
    }
  }

  // 3. quotes waiting on an answer
  const { results: quotes } = await env.DB.prepare(`SELECT id, quote_number, title, valid_until, sent_at FROM quotes WHERE customer_id = ? AND status = 'sent' AND archived_at IS NULL AND valid_until >= ?`).bind(customer.id, today).all();
  for (const q of quotes) items.push({ kind: "quote", type: "quote", date: at(q.valid_until, "17:00"), title: "Quote " + (q.quote_number || "") + " expires" + (q.title ? " · " + q.title : ""),
    label: "Quote expires", detail: q.sent_at ? "Sent " + q.sent_at.slice(0, 10).split("-").reverse().join("/") : "", link: "#/quote/" + q.id });

  // 4. invoices falling due
  const { results: invs } = await env.DB.prepare(`SELECT id, invoice_number, amount_due, due_date FROM invoices WHERE customer_id = ? AND status = 'awaiting_payment' AND due_date >= ?`).bind(customer.id, today).all();
  for (const i of invs) items.push({ kind: "invoice", type: "invoice", date: at(i.due_date, "17:00"), title: "Invoice " + (i.invoice_number || "") + " due · " + money(i.amount_due), label: "Payment due", detail: "Unpaid so far", link: "#/invoice/" + i.id });

  // 5. a review request Booma is about to send (Settings › Customer nurture › Booma sends them)
  try {
    const ns = await nurtureSettings(env);
    if (ns.reviewsBy === "booma" && contactId && !customer.review_left_at && !customer.owner_company_id) {
      const r = await env.DB.prepare(`SELECT completed_at FROM job_records WHERE contact_id = ? AND review_tagged = 1 AND review_sent_at IS NULL AND completed_at >= ? ORDER BY completed_at DESC LIMIT 1`)
        .bind(contactId, new Date(now - 72 * 3600e3).toISOString()).first();
      if (r) {
        let t = Date.parse(r.completed_at) + (Number(ns.reviewDelayHours) || 2) * 3600e3;
        const h = new Date(t + 10 * 3600e3).getUTCHours();
        if (h >= 19) t = Date.parse(addDays(new Date(t + 10 * 3600e3).toISOString().slice(0, 10), 1) + "T09:00:00+10:00");
        else if (h < 9) t = Date.parse(new Date(t + 10 * 3600e3).toISOString().slice(0, 10) + "T09:00:00+10:00");
        items.push({ kind: "review", type: "message", date: new Date(Math.max(t, now + 60e3)).toISOString(), title: "Review request", label: "Text", detail: "Asks for a Google review (Settings › Customer nurture)" });
      }
    }
  } catch (err) { console.error("Upcoming review failed", String(err?.message || err)); }

  // 6. an agreement not signed yet: reminder the evening before the inspection
  try {
    const cfg = await agreementSettings(env);
    if (cfg.reminders) {
      const { results } = await env.DB.prepare(`SELECT number, json_extract(details, '$.inspectionDate') AS d FROM agreements WHERE customer_id = ? AND status = 'sent' AND reminder_sent_at IS NULL`).bind(customer.id).all();
      for (const a of results) if (a.d && addDays(a.d, -1) >= today) items.push({ kind: "agreement", type: "message", date: at(addDays(a.d, -1), "18:00"), title: "Agreement " + (a.number || "") + " – reminder to sign", label: "Text + email", detail: "Only if it's still not signed" });
    }
  } catch (err) { console.error("Upcoming agreements failed", String(err?.message || err)); }

  items.sort((a, b) => a.date.localeCompare(b.date));
  return { items, remindersPaused: paused };
}

export function registerUpcomingRoutes(router) {
  router.get("/api/customers/:id/upcoming", async ({ env, params, url }) => {
    const customer = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(params.id).first();
    if (!customer) throw new HttpError(404, "Customer not found.");
    return json({ success: true, ...(await upcomingFor(env, url.origin, customer)) });
  });

  const skipBody = async (env, request, params) => {
    const b = await readJson(request);
    const customer = await env.DB.prepare("SELECT id, ghl_contact_id FROM customers WHERE id = ?").bind(params.id).first();
    if (!customer) throw new HttpError(404, "Customer not found.");
    const rule = await env.DB.prepare("SELECT id, action FROM reminder_rules WHERE id = ?").bind(String(b.ruleId || "")).first();
    const key = String(b.key || "").slice(0, 200);
    if (!rule || !key) throw new HttpError(400, "Which reminder?");
    return { customer, rule, key };
  };
  router.post("/api/customers/:id/upcoming/skip", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const { customer, rule, key } = await skipBody(env, request, params);
    const who = user.realUser?.name || user.name || "someone";
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO reminder_log (id, rule_id, target_key, customer_id, contact_id, action, status, detail, due_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, 'skipped', ?, ?, ?)`)
      .bind(newId("rl"), rule.id, key, customer.id, customer.ghl_contact_id, rule.action, "Skipped by " + who, nowIso(), nowIso()).run();
    if (!r.meta.changes) {
      const ex = await env.DB.prepare("SELECT status FROM reminder_log WHERE rule_id = ? AND target_key = ?").bind(rule.id, key).first();
      if (ex && ex.status !== "skipped") throw new HttpError(409, "That reminder has already gone.");
    }
    return json({ success: true });
  });
  router.delete("/api/customers/:id/upcoming/skip", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const { rule, key } = await skipBody(env, request, params);
    await env.DB.prepare("DELETE FROM reminder_log WHERE rule_id = ? AND target_key = ? AND status = 'skipped'").bind(rule.id, key).run();
    return json({ success: true });
  });
}
