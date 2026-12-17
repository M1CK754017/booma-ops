/*
 * Inbox screens (update 122) – owner only (the mailboxes include personal mail).
 * GET  /api/inbox                       the list (view=needs|leads|waiting|filed|all, cat, mailbox, q) + counts + mailbox status
 * GET  /api/inbox/messages/:id          one email (the trimmed text Booma kept)
 * POST /api/inbox/messages/:id          { status: done|open, category } – mark done / not done, or correct the sorting
 * GET  /api/inbox/settings              settings (passwords never sent back)
 * PUT  /api/inbox/settings              save settings / mailboxes (a password typed is encrypted, blank keeps the saved one)
 * POST /api/inbox/test                  { address } – log in and look (nothing changed)
 * POST /api/inbox/check-now             run a check now
 */
import { HttpError, json, readJson, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { INBOX_CATEGORIES, NEEDS_REPLY, inboxSettings, settingsView, saveInboxSettings, testMailbox, inboxCron, usageToday, inboxCounts, sendReply, replyTarget } from "../lib/inbox.js";

const LIST_COLS = `id, mailbox, mailboxes, received_at, from_email, from_name, subject, category, how, rule, summary, urgent, customer_id, company_id,
  lead_name, lead_phone, lead_email, lead_suburb, lead_service, status, replied_at, done_at, alert_state, alert_error, attachments`;

export function registerInboxRoutes(router) {
  router.get("/api/inbox", async ({ env, user, url }) => {
    requireRole(user, "admin");
    const view = url.searchParams.get("view") || "needs", cat = url.searchParams.get("cat") || "", mailbox = (url.searchParams.get("mailbox") || "").toLowerCase();
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const s = await inboxSettings(env);
    const where = ["received_at > ?"], args = [new Date(Date.now() - 60 * 864e5).toISOString()];
    if (view === "leads") where.push("category = 'lead'");
    else if (view === "needs") where.push("status = 'open'");
    else if (view === "waiting") { where.push(`status = 'open' AND category IN ('customer','company','other','lead') AND received_at < ?`); args.push(new Date(Date.now() - s.waitHours * 3600e3).toISOString()); }
    else if (view === "filed") where.push("status IN ('filed','done','replied')");
    if (cat && INBOX_CATEGORIES[cat]) { where.push("category = ?"); args.push(cat); }
    if (mailbox) { where.push("(',' || mailboxes || ',') LIKE ?"); args.push("%," + mailbox + ",%"); }
    if (q) { where.push("(subject LIKE ? OR from_email LIKE ? OR from_name LIKE ? OR summary LIKE ? OR lead_name LIKE ?)"); args.push(...Array(5).fill("%" + q + "%")); }
    const { results } = await env.DB.prepare(`SELECT ${LIST_COLS} FROM inbox_messages WHERE ${where.join(" AND ")} ORDER BY urgent DESC, received_at DESC LIMIT 300`).bind(...args).all();
    const { results: cats } = await env.DB.prepare("SELECT category, COUNT(*) AS n, COUNT(CASE WHEN status = 'open' THEN 1 END) AS open FROM inbox_messages WHERE received_at > ? GROUP BY category")
      .bind(new Date(Date.now() - 7 * 864e5).toISOString()).all();
    const { results: states } = await env.DB.prepare("SELECT mailbox, last_check_at, last_ok_at, last_error, last_new_at FROM inbox_state").all();
    const st = Object.fromEntries(states.map((r) => [r.mailbox, r]));
    return json({
      success: true, view, rows: results, categories: INBOX_CATEGORIES, needsReply: NEEDS_REPLY,
      week: Object.fromEntries(cats.map((c) => [c.category, { n: c.n, open: c.open }])),
      counts: await inboxCounts(env), usage: await usageToday(env),
      settings: { on: s.on, waitHours: s.waitHours, aiDailyCap: s.aiDailyCap },
      mailboxes: s.mailboxes.map((m) => ({ address: m.address, on: m.on !== false, hasPassword: Boolean(m.box), ...(st[m.address] || {}) }))
    });
  });

  router.get("/api/inbox/messages/:id", async ({ env, user, params }) => {
    requireRole(user, "admin");
    const m = await env.DB.prepare("SELECT m.*, c.name AS customer_name, co.name AS company_name FROM inbox_messages m LEFT JOIN customers c ON c.id = m.customer_id LEFT JOIN companies co ON co.id = m.company_id WHERE m.id = ?").bind(params.id).first();
    if (!m) throw new HttpError(404, "That email isn't in Booma's inbox list.");
    // Update 123: replies sent from Booma, and what a new reply would start with
    const { results: replies } = await env.DB.prepare("SELECT r.*, u.name AS sent_by_name FROM inbox_replies r LEFT JOIN users u ON u.id = r.sent_by WHERE r.message_id = ? ORDER BY r.sent_at").bind(m.id).all().catch(() => ({ results: [] }));
    const s = await inboxSettings(env);
    const can = s.mailboxes.filter((x) => x.box).map((x) => x.address);
    const from = m.mailboxes.split(",").find((a) => can.includes(a)) || can[0] || "";
    const subj = String(m.subject || "").trim();
    const wo = await env.DB.prepare("SELECT w.id, (SELECT COUNT(*) FROM work_order_jobs j WHERE j.work_order_id = w.id) AS jobs FROM work_orders w WHERE w.inbox_message_id = ?").bind(m.id).first().catch(() => null); // update 126
    return json({ success: true, message: m, categories: INBOX_CATEGORIES, replies, workOrder: wo || null,
      replyDraft: { from, fromChoices: can, to: replyTarget(m), subject: /^re:/i.test(subj) ? subj : "Re: " + (subj || "your email") } });
  });

  router.post("/api/inbox/messages/:id/reply", async ({ env, user, params, request }) => {
    requireRole(user, "admin");
    const m = await env.DB.prepare("SELECT * FROM inbox_messages WHERE id = ?").bind(params.id).first();
    if (!m) throw new HttpError(404, "That email isn't in Booma's inbox list.");
    const b = await readJson(request);
    try { return json({ success: true, ...(await sendReply(env, user, m, b)) }); }
    catch (e) { if (e instanceof HttpError) throw e; console.error("Inbox reply", e); throw new HttpError(e.name === "SmtpError" || /mail server|Type|Choose|isn't an email|Who is it/.test(e.message) ? 400 : 502, e.message); }
  });

  router.post("/api/inbox/messages/:id", async ({ env, user, params, request }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const m = await env.DB.prepare("SELECT id, category, status, task_id FROM inbox_messages WHERE id = ?").bind(params.id).first();
    if (!m) throw new HttpError(404, "That email isn't in Booma's inbox list.");
    let category = m.category, status = m.status;
    if (b.category != null) {
      if (!INBOX_CATEGORIES[b.category]) throw new HttpError(400, "Choose one of the listed kinds.");
      category = b.category;
      if (status === "open" && !NEEDS_REPLY.includes(category)) status = "filed";
      if (status === "filed" && NEEDS_REPLY.includes(category)) status = "open";
    }
    if (b.status === "done") status = "done";
    if (b.status === "open") status = "open";
    await env.DB.prepare(`UPDATE inbox_messages SET category = ?, status = ?, how = CASE WHEN ? != category THEN 'manual' ELSE how END,
        done_at = CASE WHEN ? = 'done' THEN ? ELSE NULL END, done_by = CASE WHEN ? = 'done' THEN ? ELSE NULL END,
        alert_state = CASE WHEN ? != 'lead' AND alert_state = 'pending' THEN 'off' ELSE alert_state END WHERE id = ?`)
      .bind(category, status, category, status, nowIso(), status, user.id, category, m.id).run();
    if (m.task_id) await env.DB.prepare(`UPDATE tasks SET status = ?, done_at = ?, done_by = ? WHERE id = ?`)
      .bind(status === "open" ? "open" : "done", status === "open" ? null : nowIso(), status === "open" ? null : user.id, m.task_id).run().catch(() => {});
    return json({ success: true, category, status });
  });

  router.get("/api/inbox/settings", async ({ env, user }) => {
    requireRole(user, "admin");
    const s = await inboxSettings(env);
    const { results: admins } = await env.DB.prepare("SELECT id, name, phone, ghl_contact_id FROM users WHERE role = 'admin' AND active = 1 ORDER BY name").all();
    return json({ success: true, settings: settingsView(s), admins: admins.map((a) => ({ id: a.id, name: a.name, hasPhone: Boolean(a.phone) })) });
  });

  router.put("/api/inbox/settings", async ({ env, user, request }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    let s;
    try { s = await saveInboxSettings(env, b); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, e.message); }
    return json({ success: true, settings: settingsView(s) });
  });

  router.post("/api/inbox/test", async ({ env, user, request }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    try { return json({ success: true, ...(await testMailbox(env, b.address)) }); }
    catch (e) { throw new HttpError(400, e.message); }
  });

  router.post("/api/inbox/check-now", async ({ env, user }) => {
    requireRole(user, "admin");
    const r = await inboxCron(env, new Date(), { force: true });
    if (!r.ran) throw new HttpError(400, r.why === "paused" ? "The Inbox Manager (or Customer Support) is paused on the AI team screen – turn it on first."
      : r.why === "busy" ? "A check is already running – try again in a minute." : "Add a mailbox and its password first.");
    return json({ success: true, ...r });
  });
}
