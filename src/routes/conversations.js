/*
 * Conversation history (update 47): the customer's SMS, emails and calls from HighLevel, on the customer page.
 * Read-only. Replies still go from the Message button (sent through HighLevel, so they land in the same history).
 * Needs the HighLevel Private Integration to have "View Conversations" and "View Conversation Messages".
 */
import { HttpError, json } from "../lib/http.js";
import { ghlFetch } from "../lib/ghl.js";

const V = "2021-04-15";
const strip = (h) => String(h || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n\s*\n+/g, "\n").trim();

const KIND = {
  SMS: "sms", TYPE_SMS: "sms", 2: "sms", EMAIL: "email", TYPE_EMAIL: "email", 3: "email", CALL: "call", TYPE_CALL: "call", 1: "call",
  TYPE_VOICEMAIL: "voicemail", VOICEMAIL: "voicemail", 10: "voicemail", TYPE_WHATSAPP: "whatsapp", WHATSAPP: "whatsapp",
  TYPE_FACEBOOK: "facebook", TYPE_INSTAGRAM: "instagram", TYPE_GMB: "google", TYPE_LIVE_CHAT: "chat", TYPE_WEBCHAT: "chat"
};

/** A HighLevel message → what the customer page shows. Activity entries (pipeline moves, appointments, etc.) are left out. */
export function shapeMessage(m) {
  const t = String(m.messageType || "").toUpperCase();
  if (/ACTIVITY|INTERNAL_COMMENT|EMPLOYEE_ACTION/.test(t)) return null;
  const kind = KIND[t] || KIND[m.type] || "other";
  const meta = m.meta || {};
  const email = meta.email || {};
  const emailIds = Array.isArray(email.messageIds) ? email.messageIds : [];
  const callMins = meta.call && meta.call.duration ? Math.round(Number(meta.call.duration) / 60) : meta.callDuration ? Math.round(Number(meta.callDuration) / 60) : null;
  return {
    id: m.id, kind, direction: m.direction === "inbound" ? "in" : "out", at: m.dateAdded || m.dateUpdated || null,
    text: strip(m.body).slice(0, 4000), subject: String(email.subject || m.subject || "").slice(0, 300),
    emailId: kind === "email" ? emailIds[emailIds.length - 1] || null : null,
    status: String(m.status || meta.callStatus || (meta.call && meta.call.status) || ""), callMinutes: kind === "call" || kind === "voicemail" ? callMins : null,
    attachments: (Array.isArray(m.attachments) ? m.attachments : []).filter((u) => /^https:\/\//.test(u)).slice(0, 10),
    source: m.source || ""
  };
}

function permissionMessage(err) {
  const msg = String(err?.message || err);
  if (/\b(401|403)\b|not authori[sz]ed|scope|forbidden|unauthori[sz]ed/i.test(msg) || err?.status === 401 || err?.status === 403) {
    return "HighLevel didn't let Booma read conversations. In HighLevel › Settings › Private Integrations, edit Booma's integration and tick “View Conversations” and “View Conversation Messages”.";
  }
  return null;
}

export function registerConversationRoutes(router) {
  // Newest first. ?before=<lastMessageId>&conversation=<id> loads older messages.
  router.get("/api/customers/:id/conversation", async ({ env, params, url }) => {
    const c = await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    if (!c.ghl_contact_id) return json({ success: true, messages: [], more: false, note: "This customer isn't linked to HighLevel." });
    const limit = Math.min(50, Math.max(5, parseInt(url.searchParams.get("limit"), 10) || 25));
    try {
      let convs;
      const want = url.searchParams.get("conversation");
      if (want) convs = [{ id: want }];
      else {
        const s = await ghlFetch(env, "/conversations/search?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID) + "&contactId=" + encodeURIComponent(c.ghl_contact_id), { version: V });
        convs = (s.conversations || []).filter((x) => !x.contactId || x.contactId === c.ghl_contact_id).slice(0, 3);
      }
      if (!convs.length) return json({ success: true, messages: [], more: false });
      const before = url.searchParams.get("before");
      const pages = await Promise.all(convs.map((cv) => ghlFetch(env, `/conversations/${encodeURIComponent(cv.id)}/messages?limit=${limit}${before ? "&lastMessageId=" + encodeURIComponent(before) : ""}`, { version: V })
        .then((r) => ({ conv: cv.id, page: r.messages || {} }))));
      const messages = pages.flatMap((p) => (p.page.messages || []).map(shapeMessage).filter(Boolean).map((m) => ({ ...m, conversationId: p.conv })))
        .sort((a, b) => String(b.at).localeCompare(String(a.at)));
      // Older messages: only offered for a single conversation (the usual case), using HighLevel's own paging.
      const one = pages.length === 1 ? pages[0] : null;
      return json({ success: true, messages, more: Boolean(one && one.page.nextPage), next: one && one.page.nextPage ? { conversation: one.conv, before: one.page.lastMessageId } : null });
    } catch (err) {
      const p = permissionMessage(err);
      if (p) return json({ success: true, messages: [], more: false, permission: false, note: p });
      throw err;
    }
  });

  // The full text of one email (the list only has a preview).
  router.get("/api/customers/:id/conversation/email/:emailId", async ({ env, params }) => {
    const c = await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    const r = await ghlFetch(env, "/conversations/messages/email/" + encodeURIComponent(params.emailId), { version: V });
    const m = r.emailMessage || r;
    if (m.contactId && m.contactId !== c.ghl_contact_id) throw new HttpError(404, "Email not found.");
    return json({ success: true, email: { subject: String(m.subject || ""), from: String(m.from || ""), to: Array.isArray(m.to) ? m.to.join(", ") : String(m.to || ""), at: m.dateAdded || null, text: strip(m.body).slice(0, 20000),
      attachments: (Array.isArray(m.attachments) ? m.attachments : []).filter((u) => /^https:\/\//.test(u)).slice(0, 10) } });
  });
}
