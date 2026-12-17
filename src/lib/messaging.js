/*
 * Messaging (update 48): the one place Booma sends customer SMS, emails and tasks from.
 * Today everything goes through HighLevel (so it lands in the customer's HighLevel conversation).
 * When Booma moves off HighLevel, only this file changes: swap in an SMS provider and an email service here.
 */
import { sendConversationMessage, ghlFetch } from "./ghl.js";

export async function sendSms(env, { contactId, text }) {
  return sendConversationMessage(env, { contactId, type: "SMS", message: text });
}

export async function sendEmail(env, { contactId, subject, html, attachments }) {
  return sendConversationMessage(env, { contactId, type: "Email", subject, html, attachments });
}

/** A task in HighLevel (shows in the HighLevel app). Booma's own To do list is the main copy. */
export async function createExternalTask(env, { contactId, title, body, dueAt, assignedTo }) {
  const r = await ghlFetch(env, "/contacts/" + encodeURIComponent(contactId) + "/tasks", {
    method: "POST", body: { title: String(title).slice(0, 200), body: String(body || "").slice(0, 2000), dueDate: dueAt, completed: false, ...(assignedTo ? { assignedTo } : {}) }
  });
  return r.task?.id || r.id || null;
}

/** Plain text (with line breaks) → a simple email body, links clickable. */
export function textToEmailHtml(text) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return String(text || "").split(/\n{2,}/).map((p) => "<p>" + esc(p).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>') + "</p>").join("");
}
