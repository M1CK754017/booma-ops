/*
 * Update 108: the activity timeline on the home page. Read-only: every row links to the record it's about.
 *   GET /api/activity            Booma's own records from the last 14 days (instant: database only)
 *   GET /api/activity/messages   the latest HighLevel conversations (loaded separately so the rest never waits)
 * Managers (admin/office) see the whole business; everyone else sees their own reports, quotes and invoices.
 */
import { json } from "../lib/http.js";
import { ghlFetch } from "../lib/ghl.js";
import { getTemplate } from "../forms/engine.js";

const DAYS = 14, LIMIT = 120;
const isManager = (user) => ["admin", "office"].includes(user.role);
const shortTitle = (key) => getTemplate(key)?.shortTitle || "Report";
const dollars = (n) => "$" + Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const since = () => new Date(Date.now() - DAYS * 864e5).toISOString();

const KIND = { TYPE_SMS: "sms", SMS: "sms", TYPE_EMAIL: "email", EMAIL: "email", TYPE_CALL: "call", CALL: "call", TYPE_VOICEMAIL: "call",
  TYPE_FACEBOOK: "facebook", TYPE_INSTAGRAM: "instagram", TYPE_WHATSAPP: "whatsapp", TYPE_GMB: "google", TYPE_LIVE_CHAT: "chat", TYPE_WEBCHAT: "chat" };
const KIND_NAME = { sms: "SMS", email: "Email", call: "Call", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", google: "Google", chat: "Web chat", other: "Message" };
const clip = (s, n) => { const t = String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const toIso = (v) => { if (v == null || v === "") return null; const ms = typeof v === "number" || /^\d+$/.test(String(v)) ? Number(v) : Date.parse(v); return Number.isNaN(ms) ? null : new Date(ms).toISOString(); };

/** Booma's own activity: reports, quotes, invoices, payments, jobs and tasks. */
export async function boomaActivity(env, user) {
  const from = since(), all = isManager(user), uid = user.id;
  const mine = (col) => (all ? "" : ` AND ${col} = '${String(uid).replace(/'/g, "''")}'`);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b).all().then((r) => r.results).catch((err) => { console.error("Activity query failed", String(err?.message || err)); return []; });
  const [subs, sent, invs, drafts, pays, quotes, jobs, booked, tasks, changes] = await Promise.all([
    q(`SELECT s.id, s.template_key, s.status, s.report_number, s.revision, s.submitted_at, s.updated_at, s.created_at, c.id AS cid, c.name AS customer, u.name AS tech
         FROM form_submissions s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = s.technician_id
        WHERE s.archived_at IS NULL AND s.status IN ('draft','submitted') AND COALESCE(s.submitted_at, s.updated_at) >= ?${mine("s.technician_id")}
        ORDER BY COALESCE(s.submitted_at, s.updated_at) DESC LIMIT 60`, from),
    q(`SELECT e.created_at, e.detail, s.id, s.template_key, s.report_number, c.id AS cid, c.name AS customer FROM job_events e JOIN form_submissions s ON s.id = e.submission_id
         LEFT JOIN customers c ON c.id = s.customer_id WHERE e.type = 'report.sent' AND e.created_at >= ?${mine("s.technician_id")} ORDER BY e.created_at DESC LIMIT 40`, from),
    q(`SELECT i.id, i.invoice_number, i.status, i.total, i.created_at, i.sent_at, i.customer_id AS cid, c.name AS customer, i.contact_name FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.archived_at IS NULL AND i.status != 'pending' AND (i.created_at >= ? OR i.sent_at >= ?)${mine("i.created_by")} ORDER BY i.created_at DESC LIMIT 40`, from, from),
    q(`SELECT d.id, d.submission_id, d.total, d.updated_at, COALESCE(c.id, c2.id) AS cid, COALESCE(c.name, c2.name) AS customer FROM invoice_drafts d LEFT JOIN customers c ON c.id = d.customer_id
         LEFT JOIN form_submissions s ON s.id = d.submission_id LEFT JOIN customers c2 ON c2.id = s.customer_id
        WHERE d.updated_at >= ?${mine("d.updated_by")} ORDER BY d.updated_at DESC LIMIT 30`, from),
    all ? q(`SELECT p.amount, p.method, p.created_at, i.id AS invoice_id, i.invoice_number, i.customer_id AS cid, COALESCE(c.name, i.contact_name) AS customer FROM payments p
         JOIN invoices i ON i.id = p.invoice_id LEFT JOIN customers c ON c.id = i.customer_id WHERE p.created_at >= ? ORDER BY p.created_at DESC LIMIT 30`, from) : [],
    q(`SELECT q.id, q.quote_number, q.status, q.title, q.accepted_total, q.accepted_via, q.created_at, q.updated_at, q.sent_at, q.accepted_at, q.declined_at, c.id AS cid, c.name AS customer
         FROM quotes q LEFT JOIN customers c ON c.id = q.customer_id
        WHERE q.archived_at IS NULL AND MAX(q.updated_at, COALESCE(q.accepted_at, ''), COALESCE(q.declined_at, '')) >= ?${mine("q.created_by")} ORDER BY q.updated_at DESC LIMIT 40`, from),
    all ? q(`SELECT r.appointment_id, r.title, r.job_date, r.completed_at, r.contact_id AS ghl, c.id AS cid, c.name AS customer FROM job_records r LEFT JOIN customers c ON c.ghl_contact_id = r.contact_id
         WHERE r.completed_at >= ? ORDER BY r.completed_at DESC LIMIT 40`, from) : [],
    all ? q(`SELECT e.created_at, e.detail, u.name AS booked_by FROM job_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.type = 'job.booked' AND e.created_at >= ? ORDER BY e.created_at DESC LIMIT 40`, from) : [],
    all ? q(`SELECT t.id, t.title, t.due_date, t.created_at, t.status, c.id AS cid, c.name AS customer FROM tasks t LEFT JOIN customers c ON c.id = t.customer_id
         WHERE t.created_at >= ? AND t.status = 'open' ORDER BY t.created_at DESC LIMIT 30`, from) : [],
    // Update 113: invoices changed after they were issued, extras on a new invoice, and prices that differ from the price list.
    q(`SELECT x.kind, x.reason, x.note, x.before_total, x.after_total, x.created_at, x.user_name, x.reviewed_at, i.id AS invoice_id, i.invoice_number, i.customer_id AS cid,
              COALESCE(c.name, i.contact_name) AS customer, a.invoice_number AS addon_number
         FROM invoice_changes x JOIN invoices i ON i.id = x.invoice_id LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN invoices a ON a.id = x.addon_invoice_id
        WHERE x.created_at >= ?${mine("x.user_id")} ORDER BY x.created_at DESC LIMIT 30`, from)
  ]);

  const out = [], add = (e) => { if (e.at) out.push(e); };
  const who = (x) => x.customer || "";
  // Update 112: the customer id goes with the name so the name opens the customer's page.
  const w = (x) => ({ who: x.customer || x.contact_name || "", customerId: x.cid || null, contactId: x.ghl || null });
  for (const s of subs) {
    const name = shortTitle(s.template_key) + (s.report_number ? " " + s.report_number : "");
    if (s.status === "draft") add({ type: "report", at: s.updated_at, icon: "report", title: (s.report_number ? "Amending " : "Report in progress · ") + name, ...w(s),
      detail: all && s.tech ? s.tech : "", tag: "Draft", tone: "warn", link: "#/edit/" + s.id, action: "Continue" });
    else add({ type: "report", at: s.submitted_at, icon: "report", title: name + (s.revision ? " amended" : " submitted"), ...w(s), detail: all && s.tech ? s.tech : "", tag: "", tone: "", link: "#/done/" + s.id, action: "Open" });
  }
  for (const e of sent) {
    let how = ""; try { const m = JSON.parse(e.detail || "{}").method; how = m === "sms" ? "by SMS" : m === "email" ? "by email" : ""; } catch {}
    add({ type: "report", at: e.created_at, icon: "send", title: shortTitle(e.template_key) + (e.report_number ? " " + e.report_number : "") + " sent to the customer", ...w(e), detail: how, tag: "", tone: "", link: "#/done/" + e.id, action: "Open" });
  }
  for (const i of invs) {
    const label = "Invoice " + (i.invoice_number || "") + " · " + dollars(i.total);
    add({ type: "money", at: i.created_at, icon: "invoice", title: label, ...w(i), detail: "", tag: i.status === "paid" ? "Paid" : i.status === "voided" ? "Voided" : "", tone: i.status === "paid" ? "ok" : "", link: "#/invoice/" + i.id, action: "Open" });
    if (i.sent_at && i.sent_at >= from) add({ type: "money", at: i.sent_at, icon: "send", title: "Invoice " + (i.invoice_number || "") + " sent to the customer", ...w(i), detail: "", tag: "", tone: "", link: "#/invoice/" + i.id, action: "Open" });
  }
  for (const d of drafts) add({ type: "money", at: d.updated_at, icon: "invoice", title: "Invoice in progress · " + dollars(d.total), ...w(d), detail: "Not in Xero yet", tag: "Draft", tone: "warn",
    link: d.submission_id ? "#/invoice/new/" + d.submission_id : "#/invoice/draft/" + d.id, action: "Continue" });
  for (const p of pays) add({ type: "money", at: p.created_at, icon: "paid", title: "Payment received · " + dollars(p.amount), ...w(p), detail: "Invoice " + (p.invoice_number || "") + (p.method ? " · " + String(p.method).replace(/_/g, " ") : ""), tag: "Paid", tone: "ok", link: "#/invoice/" + p.invoice_id, action: "Open" });
  for (const x of quotes) {
    const base = "Quote " + (x.quote_number || "") + (x.title ? " · " + x.title : "");
    if (x.accepted_at && x.accepted_at >= from) add({ type: "money", at: x.accepted_at, icon: "quote", title: base + " accepted" + (x.accepted_total ? " · " + dollars(x.accepted_total) : ""), ...w(x), detail: x.accepted_via === "online" ? "Online" : "", tag: "Accepted", tone: "ok", link: "#/quote/" + x.id, action: "Open" });
    if (x.declined_at && x.declined_at >= from) add({ type: "money", at: x.declined_at, icon: "quote", title: base + " declined", ...w(x), detail: "", tag: "Declined", tone: "danger", link: "#/quote/" + x.id, action: "Open" });
    if (x.status === "draft") add({ type: "money", at: x.updated_at, icon: "quote", title: "Quote in progress" + (x.title ? " · " + x.title : ""), ...w(x), detail: "", tag: "Draft", tone: "warn", link: "#/quote/" + x.id, action: "Continue" });
    else if (x.sent_at && x.sent_at >= from) add({ type: "money", at: x.sent_at, icon: "send", title: base + " sent", ...w(x), detail: "", tag: "", tone: "", link: "#/quote/" + x.id, action: "Open" });
  }
  for (const j of jobs) add({ type: "job", at: j.completed_at, icon: "done", title: "Job completed · " + (j.title || "Job"), ...w(j), detail: "", tag: "", tone: "",
    link: j.job_date ? "#/schedule/day/" + j.job_date + "?job=" + encodeURIComponent(j.appointment_id) : "#/schedule", action: "Open" });
  // Jobs booked in Booma. (Bookings made in HighLevel or online show on the schedule; Booma has no record of when they were made.)
  if (booked.length) {
    let d = []; const ds = booked.map((b) => { try { return JSON.parse(b.detail || "{}"); } catch { return {}; } });
    const cids = [...new Set(ds.map((x) => x.contactId).filter(Boolean))];
    if (cids.length) d = await q(`SELECT id, name, ghl_contact_id FROM customers WHERE ghl_contact_id IN (${cids.map(() => "?").join(",")})`, ...cids);
    const names = new Map(d.map((c) => [c.ghl_contact_id, c.name])), ids = new Map(d.map((c) => [c.ghl_contact_id, c.id]));
    booked.forEach((b, i) => { const x = ds[i]; if (!x.appointmentId) return;
      add({ type: "job", at: b.created_at, icon: "book", title: "Job booked · " + (x.title || "Job"), who: names.get(x.contactId) || "", customerId: ids.get(x.contactId) || null, contactId: x.contactId || null,
        detail: [x.date ? "For " + x.date.split("-").reverse().join("/") + (x.start ? " " + x.start : "") : "", b.booked_by ? "by " + b.booked_by : ""].filter(Boolean).join(" · "), tag: "", tone: "",
        link: "#/schedule/day/" + (x.date || "") + "?job=" + encodeURIComponent(x.appointmentId), action: "Open" }); });
  }
  const REASON = { added_field: "added in the field", customer_extra: "customer asked for extra", discount: "discount", larger_job: "bigger job", mistake: "pricing fix", other: "" };
  for (const x of changes) {
    const why = [REASON[x.reason] || "", x.note || ""].filter(Boolean).join(": ");
    const title = x.kind === "changed" ? "Invoice " + (x.invoice_number || "") + " changed · " + dollars(x.before_total) + " → " + dollars(x.after_total)
      : x.kind === "addon" ? "Extra invoice " + (x.addon_number || "") + " · " + dollars(x.after_total) + " (after " + (x.invoice_number || "") + ")"
      : "Price changed on invoice " + (x.invoice_number || "");
    add({ type: "money", at: x.created_at, icon: "invoice", title, ...w(x), detail: [why, all && x.user_name ? "by " + x.user_name : ""].filter(Boolean).join(" · "),
      tag: all && !x.reviewed_at ? "To check" : "", tone: all && !x.reviewed_at ? "warn" : "", link: "#/invoice/" + x.invoice_id, action: "Open" });
  }
  for (const t of tasks) add({ type: "job", at: t.created_at, icon: "task", title: "Task · " + t.title, ...w(t), detail: t.due_date ? "Due " + t.due_date.split("-").reverse().join("/") : "", tag: "", tone: "", link: "#/todo", action: "Open" });

  out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return out.slice(0, LIMIT);
}

/** The latest HighLevel conversations, newest first, linked to the Booma customer where there is one. */
export async function recentMessages(env) {
  const r = await ghlFetch(env, "/conversations/search?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID) + "&limit=30&sort=desc&sortBy=last_message_date", { version: "2021-04-15" });
  const convs = (r.conversations || []).filter((c) => c && c.contactId);
  const ids = [...new Set(convs.map((c) => c.contactId))];
  const custs = ids.length ? (await env.DB.prepare(`SELECT id, name, ghl_contact_id FROM customers WHERE ghl_contact_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results : [];
  const byContact = new Map(custs.map((c) => [c.ghl_contact_id, c]));
  const out = [];
  for (const c of convs) {
    const at = toIso(c.lastMessageDate || c.dateUpdated);
    if (!at) continue;
    const t = String(c.lastMessageType || "").toUpperCase();
    if (/ACTIVITY|INTERNAL|EMPLOYEE/.test(t)) continue;
    const kind = KIND[t] || "other", cust = byContact.get(c.contactId);
    const inbound = String(c.lastMessageDirection || "").toLowerCase() === "inbound";
    const name = (cust && cust.name) || c.fullName || c.contactName || c.email || c.phone || "Unknown contact";
    const reply = kind === "sms" || kind === "email" ? kind : "";
    const base = cust ? "#/customer/" + cust.id : "#/customer/ghl/" + encodeURIComponent(c.contactId);
    out.push({ type: "message", at, icon: kind === "call" ? "call" : kind === "email" ? "mail" : "chat", who: name, customerId: cust ? cust.id : null, contactId: c.contactId,
      title: (inbound ? KIND_NAME[kind] + " from " : KIND_NAME[kind] + " to ") + name,
      detail: kind === "call" ? "" : clip(c.lastMessageBody, 140), unread: Number(c.unreadCount || 0) > 0 && inbound, inbound,
      tag: "", tone: "", link: base + "?conversation=1" + (reply ? "&reply=" + reply : ""), action: inbound && reply ? "Reply" : "Open" });
  }
  return out;
}

export function registerActivityRoutes(router) {
  router.get("/api/activity", async ({ env, user }) => json({ success: true, entries: await boomaActivity(env, user), days: DAYS, manager: isManager(user) }));
  router.get("/api/activity/messages", async ({ env, user }) => {
    if (!isManager(user)) return json({ success: true, messages: [], note: "" });
    try { return json({ success: true, messages: await recentMessages(env) }); }
    catch (err) {
      const msg = String(err?.message || err);
      const perm = /\b(401|403)\b|scope|forbidden|unauthori[sz]ed|not authori[sz]ed/i.test(msg) || err?.status === 401 || err?.status === 403;
      return json({ success: true, messages: [], note: perm ? "HighLevel didn't let Booma read messages. In HighLevel › Settings › Private Integrations, edit Booma's integration and tick “View Conversations” and “View Conversation Messages”."
        : "Messages couldn't be loaded from HighLevel just now. Everything else is up to date." });
    }
  });
}
