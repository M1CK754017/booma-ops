/*
 * Pre-service advice (update 46): general pest and rodent jobs.
 *
 * Sent when a pest job is booked (ticked automatically) or from the job window. The customer gets a text and an
 * email with a link /s/<code> and the advice attached as a PDF. Answering the questions and acknowledging it is
 * optional; if they do, the answers go on the job (job window, job sheets) and as a note in HighLevel.
 * The technician can also have the customer acknowledge it on their phone on site. Staff can download the PDF.
 */
import { currentBrand, genericise } from "../lib/brand.js";
import { numberPrefix } from "../lib/brand.js";
import { HttpError, json, html, readJson, newId, nowIso, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole } from "../lib/auth.js";
import { sendConversationMessage, addContactNote } from "../lib/ghl.js";
import { logEvent, businessFromEnv, logoDataUri } from "./forms.js";
import { publicOrigin, tooManyMisses, recordMiss } from "../lib/links.js";
import { customerForContact } from "./contact.js";
import { page, newCode, padScript, pdfResponse } from "./agreements.js";
import { htmlToPdf, pdfAvailable, toBase64 } from "../lib/pdf.js";
import { jobNumberFor } from "../lib/jobnumbers.js";
import { ADVICE_KINDS, DEFAULT_ADVICE, QUESTIONS, adviceHtml, adviceKindFor, adviceSummary } from "../forms/service-advice.js";

const CODE = /^[2-9A-HJ-NP-Z]{8}$/;
const e = escapeHtml;
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
const fmtDay = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "");
const shortDay = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : "");
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const kindOf = (k) => (ADVICE_KINDS[k] ? k : "general-pest");

// ---------- settings ----------
export async function adviceSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'advice_%'").all();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const wording = {}, customised = {};
  for (const k of Object.keys(ADVICE_KINDS)) { wording[k] = s["advice_wording_" + k] || genericise(DEFAULT_ADVICE[k]); /* update 69: new businesses get their own name */ customised[k] = Boolean(s["advice_wording_" + k]); }
  return { autoSend: s.advice_auto_send !== "0", wording, customised };
}

async function nextNumber(env) {
  for (let i = 0; i < 5; i++) {
    const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'advice_next_number'").first();
    if (!r) { await env.DB.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('advice_next_number', '1')").run(); continue; }
    const n = Number(r.value) || 1;
    const res = await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = 'advice_next_number' AND value = ?").bind(String(n + 1), r.value).run();
    if (res.meta.changes) return numberPrefix() + "-PS" + String(n).padStart(4, "0");
  }
  return numberPrefix() + "-PS" + Date.now().toString().slice(-6);
}

export const adviceLink = (env, origin, a) => `${publicOrigin(env, origin)}/s/${a.code}`;
export const advicePdfName = (a) => `${String(a.number || "pre-service-advice").replace(/[^A-Za-z0-9-]/g, "")}${a.status === "acknowledged" ? "-acknowledged" : ""}.pdf`;
export const advicePdfUrl = (env, origin, a) => `${adviceLink(env, origin, a)}/pdf/${advicePdfName(a)}`;

function shape(a, env, origin) {
  if (!a) return null;
  const d = JSON.parse(a.details || "{}"), ans = a.answers ? JSON.parse(a.answers) : null;
  return {
    id: a.id, number: a.number, kind: a.kind, kindLabel: (ADVICE_KINDS[a.kind] || {}).label || "General pest", status: a.status, customerId: a.customer_id, appointmentId: a.appointment_id,
    serviceDate: d.serviceDate || null, propertyAddress: d.propertyAddress || "", sentAt: a.sent_at, openedAt: a.opened_at,
    acknowledgedAt: a.ack_at, acknowledgedName: a.ack_name, acknowledgedVia: a.ack_via, answers: ans, summary: adviceSummary(ans),
    link: origin ? adviceLink(env, origin, a) : null, pdfUrl: origin && a.status !== "draft" ? advicePdfUrl(env, origin, a) + "?download=1" : null
  };
}

/** The latest live advice for a job (acknowledged first). */
export async function adviceForJob(env, appointmentId) {
  if (!appointmentId) return null;
  return env.DB.prepare("SELECT * FROM service_advice WHERE appointment_id = ? AND status != 'void' ORDER BY CASE status WHEN 'acknowledged' THEN 0 ELSE 1 END, created_at DESC LIMIT 1").bind(appointmentId).first();
}

// ---------- create / send ----------
async function sendLink(env, origin, a, customer) {
  if (!customer.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so the advice can't be sent. Use \"Show on this phone\" instead.");
  const d = JSON.parse(a.details), b = businessFromEnv(env), link = adviceLink(env, origin, a);
  const when = d.serviceDate ? ` on ${shortDay(d.serviceDate)}` : "";
  const what = a.kind === "rodent" ? "rodent control service" : "pest control service";
  // Wording: Settings › Message templates › "Pre-service advice" (update 63)
  const msg = await renderMessage(env, "advice.send", { "first name": firstName(customer.name), name: customer.name || "", business: b.name, phone: b.phone, link,
    date: d.serviceDate ? shortDay(d.serviceDate) : "", service: what, address: d.propertyAddress || "", "pdf note": pdfAvailable(env) ? "A copy is attached as a PDF." : "" },
    { button: { href: link, label: "Read the pre-service advice" } });
  const sent = [];
  if (customer.phone) {
    await sendConversationMessage(env, { contactId: customer.ghl_contact_id, type: "SMS", message: msg.sms });
    sent.push("SMS");
  }
  if (customer.email) {
    await sendConversationMessage(env, { contactId: customer.ghl_contact_id, type: "Email",
      subject: msg.subject,
      attachments: pdfAvailable(env) ? [advicePdfUrl(env, origin, a)] : undefined,
      html: msg.html + `<p>Kind regards,<br>${e(b.name)}<br>${e(b.phone)}</p>` });
    sent.push("email");
  }
  if (!sent.length) throw new HttpError(400, "This customer has no mobile or email in HighLevel. Use \"Show on this phone\" instead.");
  return sent;
}

/** Create (or refresh the unanswered one for this job) and optionally send. Used by booking and the job window. */
export async function createAdvice(env, origin, user, b) {
  const customer = b.customerId
    ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(b.customerId).first()
    : b.contactId ? await customerForContact(env, clip(b.contactId, 100)) : null;
  if (!customer) throw new HttpError(404, "Customer not found.");
  const appointmentId = clip(b.appointmentId, 100) || null;
  let siteId = clip(b.siteId, 60) || null, serviceDate = b.serviceDate, title = clip(b.title, 200);
  if (appointmentId) {
    const jr = await env.DB.prepare("SELECT site_id, job_date, title FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
    if (!siteId && jr?.site_id) siteId = jr.site_id;
    if (!isDate(serviceDate) && jr?.job_date) serviceDate = jr.job_date;
    if (!title && jr?.title) title = jr.title;
  }
  const kind = ADVICE_KINDS[b.kind] ? b.kind : adviceKindFor(title) || "general-pest";
  const site = siteId ? await env.DB.prepare("SELECT * FROM customer_sites WHERE id = ? AND customer_id = ?").bind(siteId, customer.id).first() : null;
  const cfg = await adviceSettings(env), biz = businessFromEnv(env);
  const details = {
    client: { name: customer.name || "", address: customer.address || "", phone: customer.phone || "", email: customer.email || "" },
    provider: { name: biz.name, abn: biz.abn, address: biz.address, phone: biz.phone, email: biz.email },
    propertyAddress: (site && site.address) || customer.address || "",
    siteContact: site && site.contact_name ? [site.contact_name, site.contact_role].filter(Boolean).join(", ") : "",
    serviceDate: isDate(serviceDate) ? serviceDate : null, jobTitle: title, jobNumber: appointmentId ? await jobNumberFor(env, appointmentId) : ""
  };
  let a = appointmentId ? await adviceForJob(env, appointmentId) : null;
  if (a && a.kind !== kind && a.status !== "acknowledged") {
    await env.DB.prepare("UPDATE service_advice SET status = 'void', updated_at = ? WHERE id = ?").bind(nowIso(), a.id).run();   // switching General pest ↔ Rodent
    a = null;
  }
  if (a && a.status !== "acknowledged") {
    await env.DB.prepare("UPDATE service_advice SET details = ?, wording = ?, site_id = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(details), cfg.wording[kind], site?.id || null, nowIso(), a.id).run();
    a = await env.DB.prepare("SELECT * FROM service_advice WHERE id = ?").bind(a.id).first();
  } else if (!a) {
    const id = newId("adv");
    for (let i = 0; i < 5; i++) {
      try {
        await env.DB.prepare(`INSERT INTO service_advice (id, number, code, kind, customer_id, site_id, appointment_id, status, details, wording, sent_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`)
          .bind(id, await nextNumber(env), newCode(), kind, customer.id, site?.id || null, appointmentId, JSON.stringify(details), cfg.wording[kind], user?.id || null).run();
        break;
      } catch (err) { if (!/UNIQUE/i.test(String(err?.message)) || i === 4) throw err; }
    }
    a = await env.DB.prepare("SELECT * FROM service_advice WHERE id = ?").bind(id).first();
  }
  let sentVia = [];
  if (b.send !== false) {
    sentVia = await sendLink(env, origin, a, customer);
    if (a.status !== "acknowledged") await env.DB.prepare("UPDATE service_advice SET status = 'sent', sent_at = ?, sent_by = ?, updated_at = ? WHERE id = ?").bind(nowIso(), user?.id || null, nowIso(), a.id).run();
    else await env.DB.prepare("UPDATE service_advice SET sent_at = ?, sent_by = ? WHERE id = ?").bind(nowIso(), user?.id || null, a.id).run();
    a = await env.DB.prepare("SELECT * FROM service_advice WHERE id = ?").bind(a.id).first();
    await logEvent(env, { submissionId: null, userId: user?.id || null, type: "advice.sent", detail: { adviceId: a.id, number: a.number, kind, customerId: customer.id, appointmentId, via: sentVia } });
  }
  return { advice: shape(a, env, origin), sentVia };
}

// ---------- the customer's page and PDF ----------
const STYLE = `<style>.advice h3{font-size:17px;margin:22px 0 6px;color:#0f6b34}.advice p{margin:6px 0}.advice ul{margin:6px 0 6px 20px;padding:0}.advice li{margin:3px 0}
.advice .faq-q{font-weight:700;margin-top:12px}.q{background:#f4f8f5;border:1px solid #dfe6e2;border-radius:12px;padding:10px 14px;margin:12px 0}.ql{font-weight:600}.opt{font-weight:400;color:#5d6b64;font-size:13px}
.ck{display:flex;gap:8px;align-items:flex-start;margin:6px 0;font-size:15px}.ck input{width:20px;height:20px;accent-color:#159447;flex-shrink:0;margin-top:2px}
.fld textarea{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:12px;border:1px solid #c5cfc9;border-radius:10px;font:inherit}
.ans{background:#f4f8f5;border-left:3px solid #159447;padding:8px 12px;margin:10px 0;font-size:14px}.ans .ql{display:block;font-size:12px;color:#5d6b64;font-weight:600}
@media print{.advice h3{break-after:avoid}.q,.ans,.ackbox{break-inside:avoid}}</style>`;

function headHtml(a, d) {
  const row = (k, v) => (v ? `<dt>${e(k)}</dt><dd>${v}</dd>` : "");
  return `<h1>${e((ADVICE_KINDS[a.kind] || ADVICE_KINDS["general-pest"]).title)}</h1>
    <div class="box"><dl>${row("Reference", e(a.number || ""))}${row("Customer", e(d.client.name))}${row("Property", e(d.propertyAddress))}${row("Site contact", e(d.siteContact || ""))}
    ${row("Service", e(d.jobTitle || ""))}${row("Job number", e(d.jobNumber || ""))}${row("Service date", e(fmtDay(d.serviceDate)) || "To be confirmed")}</dl></div>`;
}

function ackDoneHtml(a, sigSrc) {
  const ans = a.answers ? JSON.parse(a.answers) : {};
  return `<div class="box ackbox"><h2>Customer acknowledgement</h2><p>I confirm that I have received and reviewed ${e(currentBrand().name)}’s pre-service advice. I understand that the treatment method, products, precautions and re-entry requirements will be confirmed by the technician where applicable. Any information I have provided in this form is accurate to the best of my knowledge.</p>
    ${a.signature_key && sigSrc ? `<img class="sig" src="${sigSrc}" alt="Signature">` : ""}<p><strong>${e(a.ack_name)}</strong>${a.ack_email ? "<br>" + e(a.ack_email) : ""}<br>
    <span class="muted">${e(new Date(a.ack_at).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "long", timeStyle: "short" }))}${a.ack_via === "on site" ? " (on site)" : ""}</span></p>
    ${ans.comments ? `<div class="ans"><span class="ql">Anything else your technician should know</span> ${e(ans.comments)}</div>` : ""}</div>`;
}

function viewHtml(env, a, code, { notice = "", err = "", onSite = false, pdf = false, sigSrc = "", values = null, link = "" } = {}) {
  const d = JSON.parse(a.details), acked = a.status === "acknowledged", ans = acked ? JSON.parse(a.answers || "{}") : values || {};
  const top = `${STYLE}${notice ? `<div class="box ok">${notice}</div>` : ""}${err ? `<div class="err">${e(err)}</div>` : ""}${headHtml(a, d)}`;
  if (acked || pdf) {
    return `${top}<div class="box advice">${adviceHtml(a.wording, { answers: acked ? ans : null })}</div>
      ${acked ? ackDoneHtml(a, sigSrc || `/s/${e(code)}/signature.png`) : `<div class="box"><p>To answer the optional questions or acknowledge this advice, open: <a href="${e(link)}">${e(link)}</a></p></div>`}
      ${pdf ? "" : `<p class="noprint">${pdfAvailable(env) ? `<a class="btn" href="/s/${e(code)}/pdf/${e(advicePdfName(a))}?download=1">Download PDF</a> ` : ""}<button class="btn ghost" onclick="window.print()">Print</button></p>`}`;
  }
  return `${top}
    <form method="post" action="/s/${e(code)}/ack${onSite ? "?onsite=1" : ""}" id="advForm">
      <div class="box advice">${adviceHtml(a.wording, { answers: ans, form: true })}</div>
      <div class="box"><h2>Customer acknowledgement</h2>
        <p>If you need to cancel or reschedule, please contact ${e(d.provider.name)} on ${e(d.provider.phone)} before the appointment.</p>
        <p class="muted">Completing this acknowledgement is optional and is not required for your scheduled service to proceed. If you choose to submit it, it helps us confirm that you have received the pre-service advice and gives your technician any additional information you would like us to know.</p>
        <label class="check"><input type="checkbox" name="agree" value="1"${ans.agree ? " checked" : ""}><span>I confirm that I have received and reviewed ${e(currentBrand().name)}’s pre-service advice. I understand that the treatment method, products, precautions and re-entry requirements will be confirmed by the technician where applicable. Any information I have provided in this form is accurate to the best of my knowledge.</span></label>
        <div class="fld">Signature <span class="opt">(optional)</span></div>
        <div class="pad"><canvas id="pad" aria-label="Draw your signature"></canvas><span class="hint" id="padHint">Sign here with your finger or mouse</span></div>
        <p><button type="button" class="btn ghost" id="clearPad">Clear signature</button></p>
        <input type="hidden" name="signature" id="sigData">
        <label class="fld">Full name<input type="text" name="name" maxlength="120" autocomplete="name" value="${e(ans.name ?? d.client.name)}"></label>
        <label class="fld">Email<input type="email" name="email" maxlength="160" autocomplete="email" value="${e(ans.email ?? d.client.email)}"></label>
        <label class="fld">Is there anything else your technician should know?<textarea name="comments" rows="3" maxlength="2000">${e(ans.comments || "")}</textarea></label>
        <p><button class="btn" type="submit">Send optional information</button></p>
        <p class="muted">Date: ${e(new Date().toLocaleDateString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "long", year: "numeric" }))}</p>
      </div>
    </form>${padScript("advForm", { required: false })}`;
}

async function r2DataUri(env, key, type) {
  if (!key || !env.FILES) return "";
  const obj = await env.FILES.get(key);
  return obj ? `data:${type};base64,${toBase64(await obj.arrayBuffer())}` : "";
}

/** The advice as a PDF (with the customer's answers once acknowledged). Kept in R2. */
export async function advicePdf(env, origin, a) {
  const key = `advice/${a.id}/${advicePdfName(a).replace(/\.pdf$/, "")}-${String(a.status === "acknowledged" ? a.ack_at : a.updated_at || "").replace(/\D/g, "")}.pdf`;
  if (env.FILES) { const obj = await env.FILES.get(key); if (obj) return obj.arrayBuffer(); }
  if (!pdfAvailable(env)) throw new HttpError(501, "PDF generation isn't set up yet (Browser Rendering binding missing).");
  const logo = await logoDataUri(env, origin);
  const body = viewHtml(env, a, a.code, { pdf: true, sigSrc: await r2DataUri(env, a.signature_key, "image/png"), link: adviceLink(env, origin, a) });
  const pdf = await htmlToPdf(env, page(env, logo, "Pre-service advice " + (a.number || ""), body));
  if (env.FILES) await env.FILES.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
  return pdf;
}

export function registerPublicAdviceRoutes(router) {
  const find = async (env, code, request) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const a = CODE.test(String(code)) ? await env.DB.prepare("SELECT * FROM service_advice WHERE code = ?").bind(code).first() : null;
    if (!a || a.status === "void" || a.status === "draft") {
      if (!a) await recordMiss(env, request);
      throw new HttpError(404, "This link is no longer valid. Please contact us for a new one.");
    }
    return a;
  };

  router.get("/s/:code", async ({ env, url, params, request }) => {
    const a = await find(env, params.code, request), logo = await logoDataUri(env, url.origin);
    const onSite = url.searchParams.get("onsite") === "1";
    if (!a.opened_at && !onSite && a.status === "sent") await env.DB.prepare("UPDATE service_advice SET opened_at = ? WHERE id = ?").bind(nowIso(), a.id).run();
    const notice = url.searchParams.get("m") === "thanks" ? `<strong>Thank you${a.ack_name ? ", " + e(firstName(a.ack_name)) : ""}. We've passed your information to your technician.</strong>${a.ack_email ? " A copy is on its way to your email." : ""}` : "";
    return html(page(env, logo, "Pre-service advice", viewHtml(env, a, params.code, { notice, onSite })));
  });

  const pdfRoute = async ({ env, url, params, request }) => {
    const a = await find(env, params.code, request);
    return pdfResponse(await advicePdf(env, url.origin, a), advicePdfName(a), url.searchParams.get("download") === "1");
  };
  router.get("/s/:code/pdf", pdfRoute);
  router.get("/s/:code/pdf/:name", pdfRoute);

  router.get("/s/:code/signature.png", async ({ env, params, request }) => {
    const a = await find(env, params.code, request);
    if (!a.signature_key || !env.FILES) return new Response("Not found", { status: 404 });
    const obj = await env.FILES.get(a.signature_key);
    return obj ? new Response(obj.body, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } }) : new Response("Not found", { status: 404 });
  });

  router.post("/s/:code/ack", async ({ env, url, params, request }) => {
    const a = await find(env, params.code, request);
    const back = (q) => new Response(null, { status: 303, headers: { Location: "/s/" + params.code + q } });
    if (a.status === "acknowledged") return back("");
    const form = new URLSearchParams(await request.text()), f = Object.fromEntries(form);
    const onSite = url.searchParams.get("onsite") === "1";
    const pick = (k) => (QUESTIONS[k].options.includes(f[k]) ? f[k] : "");
    const answers = {
      preparations: pick("preparations"), roof: pick("roof"),
      sensitive: form.getAll("sensitive").filter((x) => QUESTIONS.sensitive.options.includes(x)).slice(0, 20),
      sensitiveOther: clip(f.sensitiveOther, 200), details: clip(f.details, 2000), comments: clip(f.comments, 2000)
    };
    const name = clip(f.name, 120), email = clip(f.email, 160).toLowerCase();
    const fail = async (msg) => html(page(env, await logoDataUri(env, url.origin), "Pre-service advice",
      viewHtml(env, a, params.code, { err: msg, onSite, values: { ...answers, name, email, agree: f.agree === "1" } })), 400);
    if (f.agree !== "1") return fail("Please tick the box to confirm you have received and reviewed the advice.");
    if (!name) return fail("Please enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Please enter your email address.");
    let key = null;
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(f.signature || ""));
    if (m && m[1].length > 700000) return fail("That signature is too large. Please clear it and sign again.");
    if (m && m[1].length >= 200 && env.FILES) {
      key = `advice/${a.id}/signature-${Date.now()}.png`;
      await env.FILES.put(key, Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0)), { httpMetadata: { contentType: "image/png" } });
    }
    const now = nowIso();
    const res = await env.DB.prepare(`UPDATE service_advice SET status = 'acknowledged', answers = ?, ack_name = ?, ack_email = ?, signature_key = ?, ack_at = ?, ack_ip = ?, ack_agent = ?, ack_via = ?, updated_at = ?
        WHERE id = ? AND status = 'sent'`)
      .bind(JSON.stringify(answers), name, email, key, now, request.headers.get("CF-Connecting-IP") || "", clip(request.headers.get("User-Agent") || "", 300), onSite ? "on site" : "online", now, a.id).run();
    if (!res.meta.changes) return back("");
    await logEvent(env, { submissionId: null, userId: null, type: "advice.acknowledged", detail: { adviceId: a.id, number: a.number, name, via: onSite ? "on site" : "online" } });
    const c = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(a.customer_id).first();
    if (c?.ghl_contact_id) {
      const link = adviceLink(env, url.origin, a), summary = adviceSummary(answers);
      try { await addContactNote(env, c.ghl_contact_id, `Pre-service advice ${a.number} acknowledged ${onSite ? "on site" : "online"} by ${name}.${summary ? " " + summary + "." : ""} ${link}`); }
      catch (err) { console.error("Advice note failed", String(err?.message || err)); }
      try {
        const b = businessFromEnv(env), done = { ...a, status: "acknowledged" };
        // Wording: Settings › Message templates › "Pre-service advice copy" (update 63)
        const msg = await renderMessage(env, "advice.acknowledged", { "first name": firstName(name), name, business: b.name, phone: b.phone, link, "advice number": a.number,
          "pdf note": pdfAvailable(env) ? "A copy with your answers is attached." : "" });
        await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "Email", subject: msg.subject,
          attachments: pdfAvailable(env) ? [advicePdfUrl(env, url.origin, done)] : undefined,
          html: msg.html + `<p>Kind regards,<br>${e(b.name)}<br>${e(b.phone)}</p>` });
      } catch (err) { console.error("Advice copy failed", String(err?.message || err)); }
    }
    return back("?m=thanks");
  });
}

// ---------- staff API ----------
export function registerAdviceRoutes(router) {
  router.get("/api/settings/advice", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const defaults = Object.fromEntries(Object.entries(DEFAULT_ADVICE).map(([k, v]) => [k, genericise(v)]));
    return json({ success: true, settings: await adviceSettings(env), kinds: ADVICE_KINDS, defaults });
  });
  router.put("/api/settings/advice", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), w = b.wording || {};
    const set = (k, v) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, v);
    const stmts = [set("advice_auto_send", b.autoSend === false ? "0" : "1")];
    for (const k of Object.keys(ADVICE_KINDS)) {
      if (w[k] === undefined) continue;
      const t = String(w[k] || "").trim();
      if (t.length < 200) throw new HttpError(400, `The ${ADVICE_KINDS[k].label.toLowerCase()} wording looks too short. Use "Reset to standard wording" to start again.`);
      stmts.push(t === genericise(DEFAULT_ADVICE[k]).trim() ? env.DB.prepare("DELETE FROM app_settings WHERE key = ?").bind("advice_wording_" + k) : set("advice_wording_" + k, t.slice(0, 60000)));
    }
    await env.DB.batch(stmts);
    return json({ success: true, settings: await adviceSettings(env) });
  });

  router.get("/api/advice", async ({ env, url }) => {
    const job = url.searchParams.get("job"), customer = url.searchParams.get("customer");
    if (job) return json({ success: true, advice: shape(await adviceForJob(env, job), env, url.origin) });
    if (customer) {
      const { results } = await env.DB.prepare("SELECT * FROM service_advice WHERE customer_id = ? AND status != 'void' ORDER BY created_at DESC LIMIT 50").bind(customer).all();
      return json({ success: true, advice: results.map((a) => shape(a, env, url.origin)) });
    }
    throw new HttpError(400, "Choose a job or customer.");
  });

  // Send or resend (anyone on the job can resend from the job window).
  router.post("/api/advice", async ({ env, request, url, user }) => {
    const r = await createAdvice(env, url.origin, user, await readJson(request));
    return json({ success: true, ...r }, 201);
  });

  // "Show on this phone": a live advice for the job, opened on the technician's phone (no message sent).
  router.post("/api/advice/on-site", async ({ env, request, url, user }) => {
    const b = await readJson(request);
    let a = b.appointmentId ? await adviceForJob(env, clip(b.appointmentId, 100)) : null;
    if (!a) a = await env.DB.prepare("SELECT * FROM service_advice WHERE id = ?").bind((await createAdvice(env, url.origin, user, { ...b, send: false })).advice.id).first();
    if (a.status === "draft") await env.DB.prepare("UPDATE service_advice SET status = 'sent', updated_at = ? WHERE id = ?").bind(nowIso(), a.id).run();
    return json({ success: true, url: adviceLink(env, url.origin, a) + (a.status === "acknowledged" ? "" : "?onsite=1") });
  });

  router.post("/api/advice/:id/void", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const res = await env.DB.prepare("UPDATE service_advice SET status = 'void', updated_at = ? WHERE id = ? AND status != 'void'").bind(nowIso(), params.id).run();
    if (!res.meta.changes) throw new HttpError(404, "Advice not found.");
    return json({ success: true });
  });
}
