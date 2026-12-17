/*
 * Third Party Reports (update 97): reports written to a real estate agent, property manager, strata manager,
 * insurer or builder (template third-party-report, TPR-…).
 *  - Past recipients (third_parties) – picked when starting the next report; remembered when a report is submitted.
 *  - Link or unlink a customer and job at any time (any report: PUT /api/submissions/:id/links).
 *  - Send: the PDF is emailed to the recipient through a HighLevel contact tagged booma-third-party.
 *  - Proposals → a draft quote, for the recipient (a Booma customer is made for them) or the linked customer.
 *  - "Write it up from my notes": the AI drafts background, findings, cause, work and recommendations from the
 *    technician's notes, using only their facts (src/lib/ai.js).
 */
import { HttpError, json, readJson, newId, nowIso, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch, getContact, sendConversationMessage } from "../lib/ghl.js";
import { renderMessage } from "../lib/templates.js";
import { pdfAvailable } from "../lib/pdf.js";
import { askJson } from "../lib/ai.js";
import { getTemplate } from "../forms/engine.js";
import { loadSubmission, reportLink, getOrCreatePdf, logEvent, saveCustomer, pdfFileSlug, businessFromEnv } from "./forms.js";
import { createQuote } from "./quotes.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const t = (v, n = 200) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const canWork = (user, sub) => ["admin", "office"].includes(user.role) || sub.technician_id === user.id;
export const THIRD_PARTY_TAG = "booma-third-party";

const shape = (r) => ({ id: r.id, company: r.company, contactName: r.contact_name || "", role: r.role || "", email: r.email || "", phone: r.phone || "", lastUsedAt: r.last_used_at || null });

async function findThirdParty(env, company, email) {
  return env.DB.prepare("SELECT * FROM third_parties WHERE lower(company) = lower(?) AND lower(COALESCE(email, '')) = lower(?)").bind(company, email || "").first();
}

/** Remember (or refresh) the recipient on a submitted third party report. */
export async function rememberThirdParty(env, data) {
  const company = t(data.recipientCompany, 120);
  if (!company) return null;
  const email = t(data.recipientEmail, 160).toLowerCase();
  const f = { contact_name: t(data.recipientContact, 120) || null, role: t(data.recipientRole, 80) || null, phone: t(data.recipientPhone, 40) || null };
  const found = await findThirdParty(env, company, email);
  if (found) {
    await env.DB.prepare("UPDATE third_parties SET company = ?, contact_name = COALESCE(?, contact_name), role = COALESCE(?, role), phone = COALESCE(?, phone), last_used_at = ? WHERE id = ?")
      .bind(company, f.contact_name, f.role, f.phone, nowIso(), found.id).run();
    return found.id;
  }
  const id = newId("tp");
  await env.DB.prepare("INSERT INTO third_parties (id, company, contact_name, role, email, phone, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, company, f.contact_name, f.role, email || null, f.phone, nowIso()).run();
  return id;
}

/** The HighLevel contact a recipient is emailed through (made once, tagged booma-third-party – keep that tag out of workflows). */
async function thirdPartyContact(env, data) {
  const email = t(data.recipientEmail, 160).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, "Add the recipient's email in Report to (amend the report), then send it again.");
  const tpId = await rememberThirdParty(env, data);
  const tp = await env.DB.prepare("SELECT * FROM third_parties WHERE id = ?").bind(tpId).first();
  if (tp.ghl_contact_id) return tp;
  const company = t(data.recipientCompany, 120), person = t(data.recipientContact, 120);
  const [firstName, ...rest] = (person || company).split(" ");
  const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: {
    locationId: env.GHL_LOCATION_ID, email, companyName: company, firstName, lastName: person ? rest.join(" ") || undefined : undefined,
    phone: t(data.recipientPhone, 40) || undefined, tags: [THIRD_PARTY_TAG], source: "Booma Operations (third party report)" } });
  const contactId = r.contact?.id || r.id;
  if (!contactId) throw new HttpError(502, `HighLevel didn't return a contact for ${company}.`);
  await env.DB.prepare("UPDATE third_parties SET ghl_contact_id = ? WHERE id = ?").bind(contactId, tp.id).run();
  return { ...tp, ghl_contact_id: contactId };
}

/** POST /api/submissions/:id/send for a third party report: email the PDF to the recipient. */
export async function sendToThirdParty(env, sub, url, user) {
  if (!pdfAvailable(env)) throw new HttpError(501, "PDF generation isn't set up, so the report can't be emailed.");
  const template = getTemplate(sub.template_key);
  const tp = await thirdPartyContact(env, sub.data);
  const link = await reportLink(url.origin, env, sub.id);
  await getOrCreatePdf(env, sub, url.origin);
  const booma = businessFromEnv(env);
  const tech = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(sub.technician_id).first();
  const d = sub.data;
  // Wording: Settings › Message templates › "Third party report"
  const msg = await renderMessage(env, "report.thirdparty", {
    "first name": (t(d.recipientContact) || t(d.recipientCompany)).split(" ")[0], company: d.recipientCompany || "", subject: d.subject || template.reportTitle,
    address: d.siteAddress || "the property", reference: d.recipientRef || "", "report number": sub.report_number, link, business: booma.name, phone: booma.phone
  }, { button: { href: link, label: "View the report" } });
  await sendConversationMessage(env, {
    contactId: tp.ghl_contact_id, type: "Email", subject: msg.subject, attachments: [`${link}/pdf/${pdfFileSlug(sub)}`],
    html: msg.html + `<p>Kind regards,<br>${escapeHtml(tech?.name || "")}<br>${escapeHtml(booma.name)}${booma.phone ? " · " + escapeHtml(booma.phone) : ""}</p>`
  });
  await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.sent", detail: { method: "third-party", to: tp.email, company: tp.company } });
  return json({ success: true, sentTo: tp.email, company: tp.company });
}

const AI_SYSTEM = `You write sections of a pest control report that a licensed pest technician in Queensland, Australia sends to a real estate agent, property manager, strata manager or insurer.
Rules:
- Use ONLY the facts in the technician's notes and the details given. Never add pests, places, products, chemicals, doses, numbers, dates, prices, causes, guarantees or results that aren't in the notes.
- If the notes don't cover a section, return an empty string for it.
- Plain, professional Australian English. Short sentences. Third person ("we" for the business is fine). No headings, no bullet symbols; separate recommendations with new lines.
- Do not give medical advice beyond suggesting people with bites or symptoms see their doctor, and only if the notes mention bites or symptoms.
Answer with JSON only: {"background":"","findings":"","likelyCause":"","workCompleted":"","recommendations":""}`;
const AI_KEYS = ["background", "findings", "likelyCause", "workCompleted", "recommendations"];

export function registerThirdPartyRoutes(router) {
  router.get("/api/third-parties", async ({ env, url }) => {
    const q = t(url.searchParams.get("q") || "", 80);
    const { results } = q
      ? await env.DB.prepare("SELECT * FROM third_parties WHERE company LIKE ? OR contact_name LIKE ? OR email LIKE ? ORDER BY last_used_at DESC LIMIT 30").bind(`%${q}%`, `%${q}%`, `%${q}%`).all()
      : await env.DB.prepare("SELECT * FROM third_parties ORDER BY last_used_at DESC LIMIT 50").all();
    return json({ success: true, thirdParties: results.map(shape) });
  });

  router.delete("/api/third-parties/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    await env.DB.prepare("DELETE FROM third_parties WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });

  // Link or unlink a customer and/or job after the report was started (any report type).
  router.put("/api/submissions/:id/links", async ({ env, params, request, user }) => {
    const sub = await loadSubmission(env, params.id);
    if (!canWork(user, sub)) throw new HttpError(403, "Only the technician who did this report (or the office) can change what it's linked to.");
    const b = await readJson(request);
    let customerId = sub.customer_id, appointmentId = sub.appointment_id;
    if ("customer" in b || "ghlContactId" in b || "customerId" in b) {
      if (b.customerId) {
        const c = await env.DB.prepare("SELECT id FROM customers WHERE id = ?").bind(String(b.customerId)).first();
        if (!c) throw new HttpError(400, "That customer wasn't found.");
        customerId = c.id;
      } else if (b.ghlContactId) {
        customerId = await saveCustomer(env, await getContact(env, String(b.ghlContactId)));
      } else customerId = null;
      if (!customerId) appointmentId = null; // a job always belongs to a customer
    }
    if ("appointmentId" in b) {
      appointmentId = b.appointmentId ? String(b.appointmentId).slice(0, 100) : null;
      if (appointmentId) {
        if (!customerId) throw new HttpError(400, "Link the customer first, then the job.");
        const jr = await env.DB.prepare("SELECT contact_id FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
        const c = await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(customerId).first();
        if (jr && c && jr.contact_id && jr.contact_id !== c.ghl_contact_id) throw new HttpError(400, "That job is for a different customer.");
      }
    }
    await env.DB.prepare("UPDATE form_submissions SET customer_id = ?, appointment_id = ?, linked_by = ?, linked_at = ?, updated_at = ? WHERE id = ?")
      .bind(customerId, appointmentId, user.id, nowIso(), nowIso(), sub.id).run();
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.linked", detail: { customerId, appointmentId } });
    const customer = customerId ? await env.DB.prepare("SELECT id, name, ghl_contact_id FROM customers WHERE id = ?").bind(customerId).first() : null;
    return json({ success: true, customer, appointmentId,
      message: customer ? `Linked to ${customer.name}${appointmentId ? " and the job" : ""}.` : "Not linked to a customer or job any more." });
  });

  // Proposals → a draft quote, for the recipient or the linked customer.
  router.post("/api/submissions/:id/quote", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const sub = await loadSubmission(env, params.id);
    const template = getTemplate(sub.template_key);
    if (!template?.thirdParty) throw new HttpError(400, "Only a third party report's proposals can be made into a quote here.");
    if (sub.status !== "submitted") throw new HttpError(409, "Submit the report first.");
    const existing = await env.DB.prepare("SELECT id, quote_number FROM quotes WHERE submission_id = ? AND status NOT IN ('withdrawn', 'declined') ORDER BY created_at DESC LIMIT 1").bind(sub.id).first();
    if (existing) throw new HttpError(409, `This report already has quote ${existing.quote_number}. Open it from the report.`);
    const d = sub.data, proposals = (d.proposals || []).filter((p) => p && t(p.option));
    if (!proposals.length) throw new HttpError(400, "This report has no proposals. Amend it to add them with prices.");
    const b = await readJson(request);
    let customerId;
    if (b.for === "customer") {
      if (!sub.customer_id) throw new HttpError(400, "This report isn't linked to a customer. Link one first, or quote the recipient.");
      customerId = sub.customer_id;
    } else {
      // The recipient becomes a Booma customer (a business) through their HighLevel contact, so they can accept online.
      const tp = await thirdPartyContact(env, d);
      customerId = await saveCustomer(env, { id: tp.ghl_contact_id, name: tp.company, phone: tp.phone || "", email: tp.email || "", address: "" });
      await env.DB.prepare("UPDATE customers SET kind = 'business', contact_person = COALESCE(contact_person, ?) WHERE id = ? AND kind = 'person'").bind(tp.contact_name || null, customerId).run();
      await env.DB.prepare("UPDATE third_parties SET customer_id = ? WHERE id = ?").bind(customerId, tp.id).run();
    }
    const options = proposals.slice(0, 4).map((p) => ({
      name: t(p.option, 80), description: [t(p.description, 500), t(p.frequency, 80)].filter(Boolean).join(" · "),
      lineItems: [{ description: t(p.option, 300) + (p.frequency ? ` (${t(p.frequency, 80)})` : ""), quantity: 1, unitPrice: p.priceIncGst === "" || p.priceIncGst == null ? "" : Number(p.priceIncGst) }]
    }));
    const id = await createQuote(env, {
      customerId, submissionId: sub.id, title: t(`${d.subject || "Pest control"} – ${d.siteAddress || ""}`, 150),
      intro: t(`As outlined in our report ${sub.report_number}${d.recipientRef ? ` (your ref ${d.recipientRef})` : ""} for ${d.siteAddress || "the property"}.`, 2000), options
    }, user);
    const q = await env.DB.prepare("SELECT id, quote_number FROM quotes WHERE id = ?").bind(id).first();
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.quoted", detail: { quoteId: id, for: b.for === "customer" ? "customer" : "recipient" } });
    if (proposals.length > 4) return json({ success: true, quote: q, message: "Quotes hold up to 4 options, so only the first 4 proposals were added." }, 201);
    return json({ success: true, quote: q }, 201);
  });

  // "Write it up from my notes".
  router.post("/api/submissions/:id/ai-draft", async ({ env, params, request, user }) => {
    const sub = await loadSubmission(env, params.id);
    if (!canWork(user, sub)) throw new HttpError(403, "Only the technician who started this report (or the office) can use this.");
    const b = await readJson(request);
    const notes = typeof b.notes === "string" ? b.notes.trim().slice(0, 4000) : "";
    if (notes.length < 15) throw new HttpError(400, "Write a few lines of notes first: what was reported, what you found, what you did and what you recommend.");
    const d = { ...(sub.data || {}), ...(b.data && typeof b.data === "object" ? b.data : {}) };
    const facts = [
      d.subject && `Subject: ${t(d.subject, 80)}`, d.siteAddress && `Property: ${t(d.siteAddress)}`,
      Array.isArray(d.pestsFound) && d.pestsFound.length && `Pest(s) identified: ${d.pestsFound.join(", ")}`,
      d.attendedDates && `Date(s) attended: ${t(d.attendedDates)}`, d.recipientCompany && `Report is for: ${t(d.recipientCompany)}`
    ].filter(Boolean).join("\n");
    const out = await askJson(env, AI_SYSTEM, `${facts}\n\nTechnician's notes:\n${notes}`, { purpose: "report-writeup", maxTokens: 1500 });
    if (!out || typeof out !== "object") throw new HttpError(502, "The AI didn't give a usable answer. Try again, or write it yourself.");
    const sections = {};
    for (const k of AI_KEYS) if (typeof out[k] === "string" && out[k].trim()) sections[k] = out[k].trim().slice(0, 4000);
    if (!Object.keys(sections).length) throw new HttpError(502, "The AI didn't write anything from those notes. Add more detail and try again.");
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.ai_draft", detail: { fields: Object.keys(sections) } });
    return json({ success: true, sections });
  });
}
