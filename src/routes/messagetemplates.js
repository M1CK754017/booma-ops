// Settings › Message templates (update 63): review and edit the wording of every SMS and email sent to customers.
import { HttpError, json, readJson, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { sendConversationMessage } from "../lib/ghl.js";
import { businessFromEnv } from "./forms.js";
import { staffContactId } from "./signature.js";
import { applySignature } from "../lib/signature.js";
import { emailPage } from "./compose.js";
import { MESSAGES, FILLS, savedTemplates, saveTemplates, templateFor, renderMessage, checkWording, sampleVars, smsParts } from "../lib/templates.js";

const BUTTON_LABELS = { "report.ready": "View your report", "quote.sent": "View and accept quote", "invoice.sent": "View and pay invoice",
  "invoice.reminder": "View and pay invoice", "payment.received": "View your tax invoice", "agreement.send": "Read and sign the agreement",
  "agreement.reminder": "Read and sign the agreement", "advice.send": "Read the pre-service advice" };
export const buttonLabel = (key) => BUTTON_LABELS[key] || "Open";

const pick = (b) => {
  const out = {};
  for (const k of ["sms", "subject", "body"]) if (typeof b[k] === "string") out[k] = b[k].replace(/\r\n/g, "\n");
  return out;
};
const known = (key) => { if (!MESSAGES[key]) throw new HttpError(404, "Message template not found."); return MESSAGES[key]; };

async function preview(env, key, wording, customer, user) {
  const vars = { ...sampleVars(key), business: businessFromEnv(env).name || FILLS.business[1], phone: businessFromEnv(env).phone || FILLS.phone[1] };
  // Update 109: a real customer's name (and address) instead of the samples; the other fill-ins stay as samples.
  if (customer) { vars["first name"] = firstName(customer.name); vars.name = customer.name || ""; vars.client = customer.name || ""; if (customer.address) vars.address = customer.address; }
  const r = await renderMessage(env, key, vars, { wording, button: { href: vars.link || FILLS.link[1], label: buttonLabel(key) } });
  const b = businessFromEnv(env);
  const page = r.html != null ? emailPage(await applySignature(env, r.html + `<p>Kind regards,<br>${escapeHtml(b.name)}<br>${escapeHtml(b.phone)}</p>`, user || null)) : null;
  return { ...r, sms: r.sms, smsInfo: r.sms ? smsParts(r.sms) : null, page, from: b.name };
}
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "there";

export function registerMessageTemplateRoutes(router) {
  router.get("/api/message-templates", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const saved = await savedTemplates(env);
    const list = Object.entries(MESSAGES).map(([key, m]) => ({
      key, group: m.group, name: m.name, about: m.about,
      fills: m.fills.map((n) => ({ name: n, about: FILLS[n][0] })),
      original: { sms: m.sms || null, subject: m.subject || null, body: m.body || null },
      current: { sms: saved[key]?.sms ?? m.sms ?? null, subject: saved[key]?.subject ?? m.subject ?? null, body: saved[key]?.body ?? m.body ?? null },
      changed: Boolean(saved[key] && Object.keys(saved[key]).length)
    }));
    return json({ success: true, templates: list });
  });

  router.put("/api/message-templates/:key", async ({ env, user, params, request }) => {
    requireRole(user, "admin", "office");
    const m = known(params.key), w = pick(await readJson(request));
    const problems = checkWording(params.key, w);
    if (problems.length) return json({ success: false, error: problems[0], problems }, 400);
    const all = await savedTemplates(env), next = { ...(all[params.key] || {}) };
    for (const part of ["sms", "subject", "body"]) {
      if (w[part] === undefined) continue;
      if (w[part] === (m[part] || "")) delete next[part]; else next[part] = w[part];   // the same as the original isn't stored
    }
    if (Object.keys(next).length) all[params.key] = next; else delete all[params.key];
    await saveTemplates(env, all);
    return json({ success: true, current: await templateFor(env, params.key), changed: Boolean(all[params.key]) });
  });

  router.delete("/api/message-templates/:key", async ({ env, user, params }) => {
    requireRole(user, "admin", "office");
    known(params.key);
    const all = await savedTemplates(env);
    delete all[params.key];
    await saveTemplates(env, all);
    return json({ success: true, current: await templateFor(env, params.key) });
  });

  // Preview with sample details (the wording being edited, or the saved wording).
  router.post("/api/message-templates/:key/preview", async ({ env, user, params, request }) => {
    requireRole(user, "admin", "office");
    known(params.key);
    const raw = await readJson(request).catch(() => ({})), w = pick(raw);
    const cur = await templateFor(env, params.key);
    const wording = { sms: w.sms ?? cur.sms, subject: w.subject ?? cur.subject, body: w.body ?? cur.body };
    const customer = raw.customerId ? await env.DB.prepare("SELECT id, name, address FROM customers WHERE id = ?").bind(String(raw.customerId)).first() : null;
    return json({ success: true, ...(await preview(env, params.key, wording, customer, user)), problems: checkWording(params.key, w) });
  });

  // Send me a test: the saved wording with sample details, to your own HighLevel staff contact.
  router.post("/api/message-templates/:key/test", async ({ env, user, params, request }) => {
    requireRole(user, "admin", "office");
    const m = known(params.key), { channel } = await readJson(request);
    const p = await preview(env, params.key, await templateFor(env, params.key));
    const contactId = await staffContactId(env, user.id), b = businessFromEnv(env);
    if (channel === "sms") {
      if (!m.sms) throw new HttpError(400, "This message has no text message.");
      await sendConversationMessage(env, { contactId, type: "SMS", message: "TEST – " + p.sms, signature: false });
    } else {
      if (!m.body) throw new HttpError(400, "This message has no email.");
      await sendConversationMessage(env, { contactId, type: "Email", subject: "TEST – " + p.subject,
        html: '<p style="color:#8a6200"><em>Test of the "' + escapeHtml(m.name) + '" email with sample details.</em></p>' + p.html + `<p>Kind regards,<br>${escapeHtml(b.name)}</p>` });
    }
    return json({ success: true });
  });

  // The On my way wording, so the job window can show what will be sent (everyone).
  router.get("/api/message-templates/job.onmyway/text", async ({ env }) => json({ success: true, sms: (await templateFor(env, "job.onmyway")).sms }));
  router.get("/api/message-templates/job.late/text", async ({ env }) => json({ success: true, sms: (await templateFor(env, "job.late")).sms })); // update 70
}
