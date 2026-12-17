/*
 * Pre-inspection agreements (update 42).
 *
 * Staff send one for a termite inspection (automatically when booking, or with the Send agreement button on the
 * job). The customer gets a text and email with a link /a/<code>, reads the agreement, types their name, draws a
 * signature and can ask for a copy and pay now. Unsigned agreements get a reminder at 6pm the day before.
 * If it still isn't signed, the technician can have the customer sign on their phone on site.
 * A signed agreement fills in the report's "Has an inspection agreement been signed?" questions.
 */
import { linkedCode } from "../lib/items.js";
import { currentBrand } from "../lib/brand.js";
import { numberPrefix } from "../lib/brand.js";
import { HttpError, json, html, readJson, newId, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole } from "../lib/auth.js";
import { sendConversationMessage, addContactNote } from "../lib/ghl.js";
import { logEvent, businessFromEnv, logoDataUri } from "./forms.js";
import { createInvoice } from "./invoices.js";
import { payCode } from "./payments.js";
import { stripeConfigured } from "../lib/stripe.js";
import { publicOrigin, tooManyMisses, recordMiss } from "../lib/links.js";
import { customerForContact } from "./contact.js";
import { DEFAULT_AGREEMENT_TERMS, DEFAULT_INSPECTION_TYPE, termsHtml } from "../forms/agreement-terms.js";
import { htmlToPdf, pdfAvailable, toBase64 } from "../lib/pdf.js";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE = /^[2-9A-HJ-NP-Z]{8}$/;
const e = escapeHtml;
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const fmt = (n) => "$" + Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDay = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "");
const shortDay = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : "");
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "there";

// ---------- settings ----------
export async function agreementSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'agreement_%'").all();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const price = Number(s.agreement_price);
  return {
    inspectionType: s.agreement_inspection_type || DEFAULT_INSPECTION_TYPE,
    price: Number.isFinite(price) && price >= 0 ? price : 0,
    // Update 69: a new business's copy starts with no agreement wording – they enter their own.
    terms: s.agreement_terms || (currentBrand().pack === "generic" ? "" : DEFAULT_AGREEMENT_TERMS),
    termsCustomised: Boolean(s.agreement_terms),
    termsNotSet: !s.agreement_terms && currentBrand().pack === "generic",
    autoSend: s.agreement_auto_send !== "0",        // tick "Send agreement" for termite bookings
    reminders: s.agreement_reminders !== "0"
  };
}

async function nextNumber(env) {
  for (let i = 0; i < 5; i++) {
    const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'agreement_next_number'").first();
    const n = Number(r?.value) || 1;
    const res = await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = 'agreement_next_number' AND value = ?").bind(String(n + 1), String(r?.value ?? "1")).run();
    if (!r) { await env.DB.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('agreement_next_number', '2')").run(); return numberPrefix() + "-A" + String(1).padStart(4, "0"); }
    if (res.meta.changes) return numberPrefix() + "-A" + String(n).padStart(4, "0");
  }
  return numberPrefix() + "-A" + Date.now().toString().slice(-6);
}

export function newCode() {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHABET[b & 31]).join("");
}

export const agreementLink = (env, origin, a) => `${publicOrigin(env, origin)}/a/${a.code}`;

function shape(a, env, origin) {
  if (!a) return null;
  const d = JSON.parse(a.details || "{}");
  return {
    id: a.id, number: a.number, status: a.status, customerId: a.customer_id, siteId: a.site_id, appointmentId: a.appointment_id,
    inspectionDate: d.inspectionDate || null, price: d.price ?? null, specialConditions: d.specialConditions || "", propertyAddress: d.propertyAddress || "",
    clientName: d.client?.name || "", signedName: a.signed_name, signedAt: a.signed_at, signedVia: a.signed_via, sentAt: a.sent_at,
    reminderSentAt: a.reminder_sent_at, openedAt: a.opened_at, copyRequested: Boolean(a.copy_requested), invoiceId: a.invoice_id,
    link: origin ? agreementLink(env, origin, a) : null,
    pdfUrl: origin && a.status !== "draft" ? agreementPdfUrl(env, origin, a) + "?download=1" : null
  };
}

/** The latest live agreement for a job (signed first). */
export async function agreementForJob(env, appointmentId) {
  if (!appointmentId) return null;
  return env.DB.prepare("SELECT * FROM agreements WHERE appointment_id = ? AND status != 'void' ORDER BY CASE status WHEN 'signed' THEN 0 ELSE 1 END, created_at DESC LIMIT 1").bind(appointmentId).first();
}

/** Report answers a signed agreement fills in (termite report). */
export function agreementAnswers(a) {
  if (!a || a.status !== "signed") return {};
  return { agreementSigned: "Yes", agreementDate: new Date(Date.parse(a.signed_at) + 10 * 3600e3).toISOString().slice(0, 10), agreementRef: a.number || "" };
}

// ---------- create / send ----------
async function buildDetails(env, { customer, site, inspectionDate, price, specialConditions, cfg }) {
  const b = businessFromEnv(env);
  return {
    client: { name: customer.name || "", address: customer.address || "", phone: customer.phone || "", email: customer.email || "" },
    provider: { name: b.name, abn: b.abn, address: b.address, phone: b.phone, email: b.email },
    propertyAddress: (site && site.address) || customer.address || "",
    siteContact: site && site.contact_name ? [site.contact_name, site.contact_role].filter(Boolean).join(", ") : "",
    inspectionType: cfg.inspectionType,
    inspectionDate: isDate(inspectionDate) ? inspectionDate : null,
    price: Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : cfg.price,
    specialConditions: clip(specialConditions, 2000)
  };
}

async function sendLink(env, origin, a, customer, { reminder = false } = {}) {
  if (!customer.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so the agreement can't be sent. Use \"Sign on this phone\" instead.");
  const d = JSON.parse(a.details), b = businessFromEnv(env), link = agreementLink(env, origin, a);
  // Wording: Settings › Message templates › "Pre-inspection agreement" / "… reminder" (update 63)
  const msg = await renderMessage(env, reminder ? "agreement.reminder" : "agreement.send", { "first name": firstName(customer.name), name: customer.name || "", business: b.name, phone: b.phone, link,
    date: d.inspectionDate ? shortDay(d.inspectionDate) : "", "inspection type": d.inspectionType || "", address: d.propertyAddress || "", price: d.price ? fmt(d.price) : "" },
    { button: { href: link, label: "Read and sign the agreement" } });
  const sent = [];
  if (customer.phone) { await sendConversationMessage(env, { contactId: customer.ghl_contact_id, type: "SMS", message: msg.sms }); sent.push("SMS"); }
  if (customer.email) {
    await sendConversationMessage(env, { contactId: customer.ghl_contact_id, type: "Email",
      attachments: pdfAvailable(env) ? [agreementPdfUrl(env, origin, a)] : undefined,
      subject: msg.subject,
      html: msg.html + `<p>Kind regards,<br>${e(b.name)}<br>${e(b.phone)}</p>` });
    sent.push("email");
  }
  if (!sent.length) throw new HttpError(400, "This customer has no mobile or email in HighLevel. Use \"Sign on this phone\" instead.");
  return sent;
}

/** Create (or update the unsigned one for this job) and optionally send. Used by the job button and by booking. */
export async function createAgreement(env, origin, user, b) {
  const customer = b.customerId
    ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(b.customerId).first()
    : b.contactId ? await customerForContact(env, clip(b.contactId, 100)) : null;
  if (!customer) throw new HttpError(404, "Customer not found.");
  const appointmentId = clip(b.appointmentId, 100) || null;
  let siteId = clip(b.siteId, 60) || null;
  let inspectionDate = b.inspectionDate;
  if (appointmentId) {
    const jr = await env.DB.prepare("SELECT site_id, job_date FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
    if (!siteId && jr?.site_id) siteId = jr.site_id;
    if (!isDate(inspectionDate) && jr?.job_date) inspectionDate = jr.job_date;
  }
  const site = siteId ? await env.DB.prepare("SELECT * FROM customer_sites WHERE id = ? AND customer_id = ?").bind(siteId, customer.id).first() : null;
  const cfg = await agreementSettings(env);
  if (cfg.termsNotSet) throw new HttpError(400, "The pre-inspection agreement wording isn't set up yet. Add your terms in Settings › Customer messages › Pre-inspection agreement first.");
  const existing = appointmentId ? await agreementForJob(env, appointmentId) : null;
  if (existing && existing.status === "signed") throw new HttpError(409, "The agreement for this job has already been signed.");
  // Resending keeps the price and special conditions set when it was first sent, unless new ones are given.
  const before = existing ? JSON.parse(existing.details || "{}") : {};
  const given = (v) => v !== undefined && v !== null && v !== "";
  const price = given(b.price) ? Number(b.price) : before.price ?? cfg.price;
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, "Enter the inspection price.");
  const details = await buildDetails(env, { customer, site, inspectionDate, price, specialConditions: b.specialConditions !== undefined ? b.specialConditions : before.specialConditions, cfg });
  let a;
  if (existing) {
    await env.DB.prepare("UPDATE agreements SET details = ?, terms = ?, site_id = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(details), cfg.terms, site?.id || null, nowIso(), existing.id).run();
    a = await env.DB.prepare("SELECT * FROM agreements WHERE id = ?").bind(existing.id).first();
  } else {
    const id = newId("agr");
    for (let i = 0; i < 5; i++) {
      try {
        await env.DB.prepare(`INSERT INTO agreements (id, number, code, customer_id, site_id, appointment_id, status, details, terms, sent_by) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`)
          .bind(id, await nextNumber(env), newCode(), customer.id, site?.id || null, appointmentId, JSON.stringify(details), cfg.terms, user?.id || null).run();
        break;
      } catch (err) { if (!/UNIQUE/i.test(String(err?.message)) || i === 4) throw err; }
    }
    a = await env.DB.prepare("SELECT * FROM agreements WHERE id = ?").bind(id).first();
  }
  let sentVia = [];
  if (b.send !== false) {
    sentVia = await sendLink(env, origin, a, customer);
    await env.DB.prepare("UPDATE agreements SET status = 'sent', sent_at = ?, sent_by = ?, updated_at = ? WHERE id = ?").bind(nowIso(), user?.id || null, nowIso(), a.id).run();
    a = await env.DB.prepare("SELECT * FROM agreements WHERE id = ?").bind(a.id).first();
    await logEvent(env, { submissionId: null, userId: user?.id || null, type: "agreement.sent", detail: { agreementId: a.id, number: a.number, customerId: customer.id, appointmentId, via: sentVia } });
  }
  return { agreement: shape(a, env, origin), sentVia };
}

// ---------- reminders (6pm cron, the evening before) ----------
export async function sendAgreementReminders(env, origin) {
  const cfg = await agreementSettings(env);
  if (!cfg.reminders) return { reminded: 0 };
  const tomorrow = new Date(Date.parse(brisbaneToday() + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT a.* FROM agreements a WHERE a.status = 'sent' AND a.reminder_sent_at IS NULL AND json_extract(a.details, '$.inspectionDate') = ?`).bind(tomorrow).all();
  let reminded = 0;
  for (const a of results) {
    try {
      const c = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(a.customer_id).first();
      if (!c) continue;
      await sendLink(env, origin, a, c, { reminder: true });
      await env.DB.prepare("UPDATE agreements SET reminder_sent_at = ? WHERE id = ?").bind(nowIso(), a.id).run();
      reminded++;
    } catch (err) { console.error("Agreement reminder failed", a.number, String(err?.message || err)); }
  }
  return { reminded };
}

// ---------- the customer's page ----------
export function page(env, logo, title, body) {
  const b = businessFromEnv(env);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${e(title)} – ${e(b.name)}</title><style>
body{margin:0;background:#f3f6f4;color:#162033;font:16px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.wrap{max-width:720px;margin:0 auto;padding:16px 14px 60px}.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;background:#fff;border-radius:14px;padding:16px;border:1px solid #dfe6e2}
.head img{max-height:64px;max-width:190px}.head .biz{text-align:right;font-size:13px;color:#4a5750}h1{font-size:22px;margin:18px 0 4px}h2{font-size:18px;margin:0 0 8px}
.box{background:#fff;border:1px solid #dfe6e2;border-radius:14px;padding:16px;margin:12px 0}.box.ok{background:#e8f5ed;border-color:#b7dcc5}.box.warn{background:#fff6dd;border-color:#ecd48a}
.muted{color:#5d6b64;font-size:13px}dl{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;margin:0;font-size:15px}dt{color:#5d6b64}dd{margin:0;font-weight:600}
@media(max-width:520px){dl{grid-template-columns:1fr;gap:0}dt{margin-top:8px;font-size:13px}.head{flex-direction:column}.head .biz{text-align:left}.head img{max-width:70%}}
.terms{max-height:420px;overflow:auto;border:1px solid #dfe6e2;border-radius:12px;padding:4px 14px;background:#fbfcfb;font-size:14px}.terms h3{font-size:15px;margin:16px 0 4px}.terms h4{font-size:14px;margin:10px 0 2px}.terms p{margin:4px 0}.terms .ind1{padding-left:14px}.terms .ind2{padding-left:30px}
.terms.full{max-height:none;overflow:visible}
.fld{display:block;font-weight:600;font-size:14px;margin:12px 0}.fld input[type=text],.fld input[type=email]{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:12px;border:1px solid #c5cfc9;border-radius:10px;font:inherit}
.check{display:flex;gap:10px;align-items:flex-start;font-size:15px;margin:12px 0}.check input{width:22px;height:22px;accent-color:#159447;flex-shrink:0;margin-top:1px}
.yn{display:flex;gap:16px;margin:4px 0 10px}.yn label{display:flex;gap:6px;align-items:center;font-weight:500}
.pad{position:relative;border:2px dashed #b9c7bf;border-radius:12px;background:#fff;touch-action:none}.pad canvas{display:block;width:100%;height:170px}.pad .hint{position:absolute;left:14px;bottom:10px;color:#9aa7a0;font-size:13px;pointer-events:none}
.sig{max-width:320px;max-height:120px;border-bottom:1px solid #c5cfc9}
.btn{display:inline-block;background:#159447;color:#fff;border:0;border-radius:12px;padding:14px 22px;font:650 16px inherit;text-decoration:none;cursor:pointer}.btn.ghost{background:#fff;color:#33413a;border:1px solid #c5cfc9;padding:8px 14px;font-size:14px}
.err{background:#fde8e6;border:1px solid #f3b9b3;border-radius:12px;padding:10px 14px;margin:10px 0}
@media print{body{background:#fff}.noprint{display:none}.box,.head{border:0;padding:6px 0}}
</style></head><body><div class="wrap">
<div class="head">${logo ? `<img src="${logo}" alt="${e(b.name)}">` : `<strong>${e(b.name)}</strong>`}<div class="biz"><strong>${e(b.name)}</strong><br>${b.abn ? "ABN " + e(b.abn) + "<br>" : ""}${e(b.phone)}<br>${e(b.email)}</div></div>
${body}</div></body></html>`;
}

function detailsHtml(a, d) {
  const row = (k, v) => (v ? `<dt>${e(k)}</dt><dd>${v}</dd>` : "");
  return `<div class="box"><h2>Inspection agreement details</h2><dl>
    ${row("Agreement", e(a.number || ""))}
    ${row("Client", e(d.client.name))}${row("Client address", e(d.client.address))}${row("Client phone", e(d.client.phone))}${row("Client email", e(d.client.email))}
    ${row("Inspection Provider", e(d.provider.name) + (d.provider.abn ? `<br><span class="muted">ABN ${e(d.provider.abn)}</span>` : ""))}${row("Provider address", e(d.provider.address))}${row("Provider phone", e(d.provider.phone))}${row("Provider email", e(d.provider.email))}
    ${row("Property address", e(d.propertyAddress))}${row("Site contact", e(d.siteContact || ""))}
    ${row("Inspection", e(d.inspectionType))}${row("Date of inspection", e(fmtDay(d.inspectionDate)) || "To be confirmed")}
    ${row("Inspection price", d.price ? fmt(d.price) + " (including GST)" : "")}
    ${row("Special conditions", d.specialConditions ? e(d.specialConditions).replace(/\n/g, "<br>") : "None")}
  </dl></div>`;
}

function signedHtml(a, d, code, notice, { sigSrc, pdf = false } = {}) {
  return `${notice ? `<div class="box ok">${notice}</div>` : ""}
    <h1>Termite Inspection Agreement</h1><p class="muted">Signed ${e(new Date(a.signed_at).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "long", timeStyle: "short" }))}${a.signed_via === "on site" ? " (on site)" : ""}</p>
    ${detailsHtml(a, d)}
    <div class="box"><h2>Terms and conditions</h2><div class="terms full">${termsHtml(a.terms)}</div></div>
    <div class="box"><h2>Signed by the Client</h2><p>Executed by the Client as acknowledgement that the client has read and understood this Agreement and agrees to be bound by its terms.</p>
      ${a.signature_key ? `<img class="sig" src="${sigSrc || "/a/" + e(code) + "/signature.png"}" alt="Signature">` : ""}<p><strong>${e(a.signed_name)}</strong><br>
      <span class="muted">${e(new Date(a.signed_at).toLocaleDateString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "long", year: "numeric" }))}</span></p></div>
    ${pdf ? "" : `<p class="noprint">${pdfAvailableFlag ? `<a class="btn" href="/a/${e(code)}/pdf/${e(pdfName(a))}?download=1">Download PDF</a> ` : ""}<button class="btn ghost" onclick="window.print()">Print</button></p>`}`;
}

function signForm(env, a, d, code, err, { onSite = false, canPay = false } = {}) {
  return `<h1>Termite Inspection Agreement</h1><p class="muted">Please read the agreement below, then sign at the bottom.</p>
    ${err ? `<div class="err">${e(err)}</div>` : ""}
    ${detailsHtml(a, d)}
    <div class="box"><h2>Terms and conditions</h2><div class="terms" tabindex="0">${termsHtml(a.terms)}</div></div>
    <form class="box" method="post" action="/a/${e(code)}/sign${onSite ? "?onsite=1" : ""}" id="signForm">
      <h2>Sign the agreement</h2>
      <label class="fld">Your full name<input type="text" name="name" required maxlength="120" autocomplete="name" value="${e(d.client.name)}"></label>
      <label class="check"><input type="checkbox" name="agree" value="1" required><span>I have read and understood this Agreement and agree to be bound by its terms.</span></label>
      <div class="fld">Signature</div>
      <div class="pad"><canvas id="pad" aria-label="Draw your signature"></canvas><span class="hint" id="padHint">Sign here with your finger or mouse</span></div>
      <p><button type="button" class="btn ghost" id="clearPad">Clear signature</button></p>
      <input type="hidden" name="signature" id="sigData">
      ${d.client.email ? `<div class="fld">Would you like a copy of this agreement emailed to you?</div><div class="yn"><label><input type="radio" name="copy" value="yes" checked> Yes</label><label><input type="radio" name="copy" value="no"> No</label></div>
        <p class="muted" style="margin-top:-6px">It will be emailed to ${e(d.client.email)}.</p>` : ""}
      ${canPay ? `<div class="fld">Make a payment now? (${fmt(d.price)})</div><div class="yn"><label><input type="radio" name="pay" value="yes"> Yes, pay by card</label><label><input type="radio" name="pay" value="no" checked> No, invoice me</label></div>` : ""}
      <p><button class="btn" type="submit">Sign agreement</button></p>
      <p class="muted">Date: ${e(new Date().toLocaleDateString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "long", year: "numeric" }))}</p>
    </form>
${padScript("signForm")}`;
}

// ---------- PDF (update 46): attached to the emails and downloadable from the job and the customer's page ----------
let pdfAvailableFlag = false;
export const pdfName = (a) => `${String(a.number || "agreement").replace(/[^A-Za-z0-9-]/g, "")}${a.status === "signed" ? "-signed" : ""}.pdf`;
export const agreementPdfUrl = (env, origin, a) => `${agreementLink(env, origin, a)}/pdf/${pdfName(a)}`;

async function r2DataUri(env, key, type) {
  if (!key || !env.FILES) return "";
  const obj = await env.FILES.get(key);
  return obj ? `data:${type};base64,${toBase64(await obj.arrayBuffer())}` : "";
}

/** The agreement as a PDF: the signed copy once signed, otherwise the copy to read before signing. Kept in R2. */
export async function agreementPdf(env, origin, a) {
  const key = `agreements/${a.id}/${pdfName(a).replace(/\.pdf$/, "")}-${String(a.status === "signed" ? a.signed_at : a.updated_at || "").replace(/\D/g, "")}.pdf`;
  if (a.pdf_key === key && env.FILES) { const obj = await env.FILES.get(key); if (obj) return obj.arrayBuffer(); }
  if (!pdfAvailable(env)) throw new HttpError(501, "PDF generation isn't set up yet (Browser Rendering binding missing).");
  const d = JSON.parse(a.details), logo = await logoDataUri(env, origin);
  const body = a.status === "signed"
    ? signedHtml(a, d, a.code, "", { sigSrc: await r2DataUri(env, a.signature_key, "image/png"), pdf: true })
    : `<h1>Termite Inspection Agreement</h1><div class="box warn"><strong>Not signed yet.</strong> Please read and sign online before the inspection: ${e(agreementLink(env, origin, a))}</div>
       ${detailsHtml(a, d)}<div class="box"><h2>Terms and conditions</h2><div class="terms full">${termsHtml(a.terms)}</div></div>`;
  const pdf = await htmlToPdf(env, page(env, logo, "Inspection agreement " + (a.number || ""), body));
  if (env.FILES) {
    await env.FILES.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
    await env.DB.prepare("UPDATE agreements SET pdf_key = ? WHERE id = ?").bind(key, a.id).run();
  }
  return pdf;
}

export function pdfResponse(pdf, name, download) {
  return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`, "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex" } });
}

/** The drawn-signature box: needs <canvas id="pad">, #padHint, #clearPad and a hidden #sigData inside the form. */
export function padScript(formId, { required = true } = {}) {
  return `<script>
(function(){
  var c=document.getElementById('pad'),x=c.getContext('2d'),drawn=false,down=false,last=null;
  var lastW=0;
  function size(){var r=c.getBoundingClientRect(),d=window.devicePixelRatio||1;if(Math.round(r.width)===lastW)return;lastW=Math.round(r.width);var img=drawn?c.toDataURL():null;c.width=r.width*d;c.height=r.height*d;x.scale(d,d);x.lineWidth=2.4;x.lineCap='round';x.lineJoin='round';x.strokeStyle='#162033';if(img){var i=new Image();i.onload=function(){x.drawImage(i,0,0,r.width,r.height)};i.src=img;}}
  size();window.addEventListener('resize',size);
  function pt(ev){var r=c.getBoundingClientRect();return{x:ev.clientX-r.left,y:ev.clientY-r.top};}
  c.addEventListener('pointerdown',function(ev){down=true;last=pt(ev);c.setPointerCapture(ev.pointerId);ev.preventDefault();});
  c.addEventListener('pointermove',function(ev){if(!down)return;var p=pt(ev);x.beginPath();x.moveTo(last.x,last.y);x.lineTo(p.x,p.y);x.stroke();last=p;if(!drawn){drawn=true;document.getElementById('padHint').style.display='none';}});
  ['pointerup','pointercancel','pointerleave'].forEach(function(t){c.addEventListener(t,function(){down=false;});});
  document.getElementById('clearPad').onclick=function(){x.clearRect(0,0,c.width,c.height);drawn=false;document.getElementById('padHint').style.display='';};
  document.getElementById('${formId}').addEventListener('submit',function(ev){
    if(!drawn){${required ? "ev.preventDefault();alert('Please draw your signature in the box.');" : ""}return;}
    document.getElementById('sigData').value=c.toDataURL('image/png');
  });
})();
</script>`;
}

export function registerPublicAgreementRoutes(router) {
  const find = async (env, code, request) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const a = CODE.test(String(code)) ? await env.DB.prepare("SELECT * FROM agreements WHERE code = ?").bind(code).first() : null;
    if (!a || a.status === "void" || a.status === "draft") {
      if (!a) await recordMiss(env, request);
      throw new HttpError(404, "This agreement link is no longer valid. Please contact us for a new one.");
    }
    return a;
  };
  const canPay = async (env, a, d) => stripeConfigured(env) && d.price > 0 && !a.invoice_id;

  router.get("/a/:code", async ({ env, url, params, request }) => {
    const a = await find(env, params.code, request), d = JSON.parse(a.details), logo = await logoDataUri(env, url.origin);
    pdfAvailableFlag = pdfAvailable(env);
    if (a.status === "signed") {
      const m = url.searchParams.get("m");
      const notice = m === "signed" ? `<strong>Thank you${a.signed_name ? ", " + e(firstName(a.signed_name)) : ""}. Your agreement is signed.</strong>${a.copy_requested ? " A copy is on its way to your email." : ""} You can print or save this page.`
        : m === "payfailed" ? "<strong>Your agreement is signed.</strong> We couldn't open the card payment just now, so we'll send you an invoice instead." : "";
      return html(page(env, logo, "Inspection agreement " + (a.number || ""), signedHtml(a, d, params.code, notice)));
    }
    if (!a.opened_at && url.searchParams.get("onsite") !== "1") await env.DB.prepare("UPDATE agreements SET opened_at = ? WHERE id = ?").bind(nowIso(), a.id).run();
    return html(page(env, logo, "Inspection agreement", signForm(env, a, d, params.code, "", { onSite: url.searchParams.get("onsite") === "1", canPay: await canPay(env, a, d) })));
  });

  const pdfRoute = async ({ env, url, params, request }) => {
    const a = await find(env, params.code, request);
    return pdfResponse(await agreementPdf(env, url.origin, a), pdfName(a), url.searchParams.get("download") === "1");
  };
  router.get("/a/:code/pdf", pdfRoute);
  router.get("/a/:code/pdf/:name", pdfRoute);

  router.get("/a/:code/signature.png", async ({ env, params, request }) => {
    const a = await find(env, params.code, request);
    if (!a.signature_key || !env.FILES) return new Response("Not found", { status: 404 });
    const obj = await env.FILES.get(a.signature_key);
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
  });

  router.post("/a/:code/sign", async ({ env, url, params, request }) => {
    const a = await find(env, params.code, request), d = JSON.parse(a.details);
    const back = (q) => new Response(null, { status: 303, headers: { Location: "/a/" + params.code + q } });
    if (a.status === "signed") return back("");
    const f = Object.fromEntries(new URLSearchParams(await request.text()));
    const onSite = url.searchParams.get("onsite") === "1";
    const fail = async (msg) => html(page(env, await logoDataUri(env, url.origin), "Inspection agreement", signForm(env, a, d, params.code, msg, { onSite, canPay: await canPay(env, a, d) })), 400);
    const name = clip(f.name, 120);
    if (!name) return fail("Please enter your full name.");
    if (f.agree !== "1") return fail("Please tick the box to confirm you have read and agree to the agreement.");
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(f.signature || ""));
    if (!m || m[1].length < 200) return fail("Please draw your signature in the box.");
    if (m[1].length > 700000) return fail("That signature is too large. Please clear it and sign again.");
    let key = null;
    if (env.FILES) {
      key = `agreements/${a.id}/signature-${Date.now()}.png`;
      await env.FILES.put(key, Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0)), { httpMetadata: { contentType: "image/png" } });
    }
    const now = nowIso(), copy = f.copy === "yes" && d.client.email ? 1 : 0;
    const res = await env.DB.prepare(`UPDATE agreements SET status = 'signed', signed_name = ?, signature_key = ?, signed_at = ?, signed_ip = ?, signed_agent = ?, signed_via = ?, copy_requested = ?, updated_at = ?
        WHERE id = ? AND status = 'sent'`)
      .bind(name, key, now, request.headers.get("CF-Connecting-IP") || "", clip(request.headers.get("User-Agent") || "", 300), onSite ? "on site" : "online", copy, now, a.id).run();
    if (!res.meta.changes) return back("");
    await logEvent(env, { submissionId: null, userId: null, type: "agreement.signed", detail: { agreementId: a.id, number: a.number, name, via: onSite ? "on site" : "online" } });
    const c = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(a.customer_id).first();
    const link = agreementLink(env, url.origin, a);
    if (c?.ghl_contact_id) {
      try { await addContactNote(env, c.ghl_contact_id, `Inspection agreement ${a.number} signed ${onSite ? "on site" : "online"} by ${name}. ${link}`); } catch (err) { console.error("Agreement note failed", String(err?.message || err)); }
      if (copy) {
        try {
          const b = businessFromEnv(env);
          const signed = { ...a, status: "signed" };
          // Wording: Settings › Message templates › "Signed agreement copy" (update 63)
          const msg = await renderMessage(env, "agreement.signed", { "first name": firstName(name), name, business: b.name, phone: b.phone, link, "agreement number": a.number });
          await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "Email", subject: msg.subject,
            attachments: pdfAvailable(env) ? [agreementPdfUrl(env, url.origin, signed)] : undefined,
            html: msg.html + `<p>Kind regards,<br>${e(b.name)}<br>${e(b.phone)}</p>` });
        } catch (err) { console.error("Agreement copy failed", String(err?.message || err)); }
      }
    }
    if (f.pay === "yes" && await canPay(env, a, d)) {
      try {
        const inv = await createInvoice(env, { customerId: a.customer_id, appointmentId: a.appointment_id || undefined, reference: a.number, dueDate: brisbaneToday(),
          // Update 105: the agreement's line uses the linked item (BPC-TI by default) – its code and sales account go to Xero.
          lineItems: [{ description: `${d.inspectionType}${d.propertyAddress ? " – " + d.propertyAddress : ""}${d.inspectionDate ? " (" + fmtDay(d.inspectionDate) + ")" : ""}`, quantity: 1, unitPrice: d.price, ...((await linkedCode(env, "agreement")) ? { itemCode: await linkedCode(env, "agreement") } : {}) }] },
          { id: null, role: "system" });
        await env.DB.prepare("UPDATE agreements SET invoice_id = ? WHERE id = ?").bind(inv.id, a.id).run();
        return new Response(null, { status: 303, headers: { Location: "/p/" + await payCode(env, inv, null) } });
      } catch (err) { console.error("Agreement pay-now invoice failed", a.number, String(err?.message || err)); return back("?m=payfailed"); }
    }
    return back("?m=signed");
  });
}

// ---------- staff API ----------
export function registerAgreementRoutes(router) {
  router.get("/api/settings/agreement", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const generic = currentBrand().pack === "generic";
    return json({ success: true, settings: await agreementSettings(env), defaultTerms: generic ? "" : DEFAULT_AGREEMENT_TERMS, defaultInspectionType: DEFAULT_INSPECTION_TYPE });
  });
  router.put("/api/settings/agreement", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), price = Number(b.price);
    if (!Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, "Enter the standard inspection price (0 if it varies).");
    const terms = String(b.terms || "").trim();
    if (terms.length < 200) throw new HttpError(400, "The agreement wording looks too short (at least 200 characters)" + (currentBrand().pack === "generic" ? "." : ". Use \"Reset to standard wording\" to start again."));
    const set = (k, v) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, v);
    await env.DB.batch([
      set("agreement_inspection_type", clip(b.inspectionType, 120) || DEFAULT_INSPECTION_TYPE), set("agreement_price", String(Math.round(price * 100) / 100)),
      terms === DEFAULT_AGREEMENT_TERMS && currentBrand().pack !== "generic" ? env.DB.prepare("DELETE FROM app_settings WHERE key = 'agreement_terms'") : set("agreement_terms", terms.slice(0, 60000)),
      set("agreement_auto_send", b.autoSend === false ? "0" : "1"), set("agreement_reminders", b.reminders === false ? "0" : "1")
    ]);
    return json({ success: true, settings: await agreementSettings(env) });
  });

  router.get("/api/agreements", async ({ env, url }) => {
    const job = url.searchParams.get("job"), customer = url.searchParams.get("customer");
    if (job) return json({ success: true, agreement: shape(await agreementForJob(env, job), env, url.origin) });
    if (customer) {
      const { results } = await env.DB.prepare("SELECT * FROM agreements WHERE customer_id = ? AND status != 'void' ORDER BY created_at DESC LIMIT 50").bind(customer).all();
      return json({ success: true, agreements: results.map((a) => shape(a, env, url.origin)) });
    }
    throw new HttpError(400, "Choose a job or customer.");
  });

  // Send (or resend) — office/admin from booking or the job; technicians can resend from the job too.
  router.post("/api/agreements", async ({ env, request, url, user }) => {
    const b = await readJson(request);
    const r = await createAgreement(env, url.origin, user, b);
    return json({ success: true, ...r }, 201);
  });

  // "Sign on this phone": makes sure there's a live agreement and returns its link (no message sent).
  router.post("/api/agreements/on-site", async ({ env, request, url, user }) => {
    const b = await readJson(request);
    let a = b.appointmentId ? await agreementForJob(env, clip(b.appointmentId, 100)) : null;
    if (a && a.status === "signed") throw new HttpError(409, "The agreement for this job has already been signed.");
    if (!a) a = (await env.DB.prepare("SELECT * FROM agreements WHERE id = ?").bind((await createAgreement(env, url.origin, user, { ...b, send: false })).agreement.id).first());
    if (a.status === "draft") await env.DB.prepare("UPDATE agreements SET status = 'sent', updated_at = ? WHERE id = ?").bind(nowIso(), a.id).run();
    return json({ success: true, url: agreementLink(env, url.origin, a) + "?onsite=1" });
  });

  router.post("/api/agreements/:id/void", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const res = await env.DB.prepare("UPDATE agreements SET status = 'void', updated_at = ? WHERE id = ? AND status != 'signed'").bind(nowIso(), params.id).run();
    if (!res.meta.changes) throw new HttpError(409, "A signed agreement can't be cancelled.");
    return json({ success: true });
  });
}
