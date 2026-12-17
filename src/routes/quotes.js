/* Quotes: built in Booma with one or more options, accepted online by the customer, then invoiced through Xero. */

import { cleanCode, mainCode } from "../lib/items.js";
import { numberPrefix } from "../lib/brand.js";
import { HttpError, json, html, readJson, newId, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole } from "../lib/auth.js";
import { sendConversationMessage, addContactNote } from "../lib/ghl.js";
import { logEvent, businessFromEnv, logoDataUri } from "./forms.js";
import { createInvoice, settings as invoiceSettings } from "./invoices.js";
import { SHORT_CODE, shortCode, resolveShort, tooManyMisses, longLinkRevoked, publicOrigin } from "../lib/links.js";
import { listProducts } from "./plans.js";
import { invoiceLink } from "../lib/invoicetrack.js";
import { resolveBillTo, billToOptions } from "./billing.js";
import { renderSvg, legend } from "../../public/forms/plan-draw.js";

const LINK_DAYS = 180;
const DEFAULT_TERMS = "Prices include GST. This quote is valid until the date shown. Work is booked once the quote is accepted.";
const text = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const money = (n) => Math.round(Number(n || 0) * 100) / 100;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const fmt = (n) => "$" + Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDay = (d) => (d ? new Date(d.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }) : "");
const optionTotal = (o) => money((o.lineItems || []).reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0));

async function quoteSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'quote_%'").all();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const days = Number(s.quote_valid_days);
  return { validDays: Number.isInteger(days) && days > 0 ? days : 30, prefix: s.quote_prefix === undefined ? numberPrefix() + "-Q" : s.quote_prefix, terms: s.quote_terms === undefined ? DEFAULT_TERMS : s.quote_terms };
}

async function nextQuoteNumber(env, prefix) {
  const row = await env.DB.prepare(
    "INSERT INTO app_settings (key, value) VALUES ('quote_next_number', '2') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING value"
  ).first();
  return (prefix || "Q-") + String(Number(row.value) - 1).padStart(4, "0");
}

/** Cleans the options sent by the app. strict = ready to send (every option priced); otherwise half-finished drafts are fine. */
function cleanOptions(input, strict) {
  const list = (Array.isArray(input) ? input : []).slice(0, 4);
  if (!list.length) throw new HttpError(400, "Add at least one option to the quote.");
  return list.map((o, i) => {
    const name = text(o.name, 80) || (list.length > 1 ? "Option " + String.fromCharCode(65 + i) : "Quote");
    const lineItems = (Array.isArray(o.lineItems) ? o.lineItems : []).slice(0, 20).map((l, n) => {
      const description = text(l.description, 300), q = Number(l.quantity), p = Number(l.unitPrice);
      const blankPrice = l.unitPrice === "" || l.unitPrice == null || !Number.isFinite(p);
      if (strict) {
        if (!description) throw new HttpError(400, `${name}, item ${n + 1}: add a description.`);
        if (!Number.isFinite(q) || q <= 0) throw new HttpError(400, `${name}, item ${n + 1}: quantity must be more than 0.`);
        if (blankPrice || p < 0) throw new HttpError(400, `${name}, item ${n + 1}: enter a price.`);
      }
      return { description, quantity: Number.isFinite(q) && q > 0 ? q : strict ? q : 1, unitPrice: blankPrice ? "" : money(p), ...(cleanCode(l.itemCode) ? { itemCode: cleanCode(l.itemCode) } : {}) };
    });
    if (strict && !lineItems.length) throw new HttpError(400, `${name}: add at least one item.`);
    const opt = { name, description: text(o.description, 600), lineItems };
    const planId = text(o.planId, 40);
    if (/^tp_[A-Za-z0-9_-]+$/.test(planId)) opt.planId = planId;
    if (strict && optionTotal(opt) <= 0) throw new HttpError(400, `${name}: the total must be more than $0.`);
    return opt;
  });
}

function depositFor(q, total) {
  if (q.deposit_type === "percent") return money((total * q.deposit_value) / 100);
  if (q.deposit_type === "amount") return money(Math.min(q.deposit_value, total));
  return 0;
}

function present(row) {
  if (!row) return null;
  let options = []; try { options = JSON.parse(row.options); } catch { /* ignore */ }
  options = options.map((o) => { const total = optionTotal(o); return { ...o, total, deposit: depositFor(row, total) }; });
  const expired = row.status === "sent" && row.valid_until < brisbaneToday();
  const totals = options.map((o) => o.total);
  return { ...row, options, expired, display_status: expired ? "expired" : row.status,
    total_from: totals.length ? Math.min(...totals) : 0, total_to: totals.length ? Math.max(...totals) : 0 };
}

/** The site a quote is for: the one chosen, else the report's site, else the customer's main site. */
async function quoteSite(env, customerId, b) {
  const pick = text(b.siteId, 60);
  if (pick) {
    const s = await env.DB.prepare("SELECT id FROM customer_sites WHERE id = ? AND customer_id = ?").bind(pick, customerId).first();
    if (!s) throw new HttpError(400, "Choose one of this customer's sites.");
    return s.id;
  }
  if (text(b.submissionId, 60)) {
    const r = await env.DB.prepare("SELECT site_id FROM form_submissions WHERE id = ?").bind(text(b.submissionId, 60)).first();
    if (r?.site_id) return r.site_id;
  }
  const main = await env.DB.prepare("SELECT id FROM customer_sites WHERE customer_id = ? AND is_primary = 1").bind(customerId).first();
  return main ? main.id : null;
}

/** A quote's "Bill to" (update 74): 'customer', a billing name's id, or null (not chosen yet – fine for a draft). */
async function quoteBillTo(env, customer, v) {
  if (typeof v !== "string" || !v.trim()) return null;
  const r = await resolveBillTo(env, customer, v, { required: false });
  return r ? r.id : "customer";
}

async function loadQuote(env, id) {
  const row = await env.DB.prepare(`SELECT q.*, c.name AS customer_name, c.address AS customer_address, c.ghl_contact_id, COALESCE(NULLIF(st.address, ''), c.address) AS site_address,
       st.name AS site_name, st.is_primary AS site_primary, bn.name AS bill_to_name, bn.abn AS bill_to_abn
       FROM quotes q JOIN customers c ON c.id = q.customer_id LEFT JOIN customer_sites st ON st.id = q.site_id
       LEFT JOIN billing_names bn ON bn.id = q.bill_to AND bn.customer_id = q.customer_id WHERE q.id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "Quote not found.");
  return row;
}

/** A draft quote (POST /api/quotes, and update 97: a third party report's proposals). Returns the new quote's id. */
export async function createQuote(env, b, user) {
  const customer = b.customerId ? await env.DB.prepare("SELECT id, name FROM customers WHERE id = ?").bind(b.customerId).first() : null;
  if (!customer) throw new HttpError(400, "Choose a customer for this quote.");
  const billTo = await quoteBillTo(env, customer, b.billTo);
  const cfg = await quoteSettings(env), f = fieldsFrom(b, cfg, false), id = newId("quo");
  const siteId = await quoteSite(env, customer.id, b);
  await env.DB.prepare(
    `INSERT INTO quotes (id, quote_number, customer_id, submission_id, title, intro, options, terms, valid_until, deposit_type, deposit_value, created_by, site_id, bill_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, await nextQuoteNumber(env, cfg.prefix), customer.id, text(b.submissionId, 60) || null, f.title, f.intro, f.options, f.terms, f.validUntil, f.depositType, f.depositValue, user.id, siteId, billTo).run();
  try { await linkPlans(env, id, customer.id, f.options); } catch (err) { await env.DB.prepare("DELETE FROM quotes WHERE id = ?").bind(id).run(); throw err; }
  return id;
}

function fieldsFrom(b, cfg, strict) {
  const depositType = ["percent", "amount"].includes(b.depositType) ? b.depositType : "none";
  let depositValue = depositType === "none" ? 0 : Number(b.depositValue);
  if (depositType !== "none" && (!Number.isFinite(depositValue) || depositValue <= 0)) throw new HttpError(400, "Enter the deposit, or choose no deposit.");
  if (depositType === "percent" && depositValue > 100) throw new HttpError(400, "A deposit can't be more than 100%.");
  const validUntil = isDate(b.validUntil) ? b.validUntil : addDays(brisbaneToday(), cfg.validDays);
  if (strict && validUntil < brisbaneToday()) throw new HttpError(400, "The valid-until date can't be in the past.");
  return { title: text(b.title, 150), intro: text(b.intro, 2000), options: JSON.stringify(cleanOptions(b.options, strict)),
    terms: b.terms === undefined ? cfg.terms : text(b.terms, 3000), validUntil, depositType, depositValue: money(depositValue) };
}

/** Termite plans picked for quote options must be this customer's; they're then linked to the quote. */
async function linkPlans(env, quoteId, customerId, optionsJson) {
  const ids = [...new Set(JSON.parse(optionsJson).map((o) => o.planId).filter(Boolean))];
  for (const id of ids) {
    const p = await env.DB.prepare("SELECT customer_id, status FROM termite_plans WHERE id = ?").bind(id).first();
    if (!p || p.status === "void" || p.customer_id !== customerId) throw new HttpError(400, "One of the termite plans chosen isn't this customer's. Choose the plan again.");
  }
  for (const id of ids) await env.DB.prepare("UPDATE termite_plans SET quote_id = ? WHERE id = ?").bind(quoteId, id).run();
}
async function plansFor(env, options) {
  const ids = [...new Set(options.map((o) => o.planId).filter(Boolean))], out = {};
  for (const id of ids) {
    const p = await env.DB.prepare("SELECT id, number, code, status, stage, title, data FROM termite_plans WHERE id = ? AND status != 'void'").bind(id).first();
    if (p) out[id] = p;
  }
  return out;
}

// ----- public link signing (same approach as report links) -----
async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function secret(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new HttpError(500, "SESSION_SECRET is not set.");
  return env.SESSION_SECRET;
}
async function quoteToken(env, id) {
  const payload = `${id}.${Date.now() + LINK_DAYS * 864e5}`;
  return `${payload}.${await hmacHex(secret(env), "quote:" + payload)}`;
}
async function verifyQuoteToken(env, token, request, opts) {
  if (SHORT_CODE.test(String(token))) return resolveShort(env, "quote", token, request, opts);
  const [id, exp, sig] = String(token).split(".");
  if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
  const expected = await hmacHex(secret(env), `quote:${id}.${exp}`);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  return (await longLinkRevoked(env, "quote", id, exp)) ? null : id;
}
/** A quote's customer link (short). */
const quoteLink = async (origin, env, id) => `${publicOrigin(env, origin)}/q/${await shortCode(env, "quote", id)}`;

/** Marks a quote accepted and, if it has a deposit, raises the deposit invoice in Xero. Never fails because of Xero. */
async function acceptQuote(env, row, optionIndex, name, via, user) {
  const q = present(row);
  const opt = q.options[optionIndex];
  if (!opt) throw new HttpError(400, "Choose one of the options.");
  if (opt.total <= 0) throw new HttpError(409, "That option has no price yet.");
  const res = await env.DB.prepare(
    "UPDATE quotes SET status = 'accepted', accepted_option = ?, accepted_total = ?, accepted_name = ?, accepted_via = ?, accepted_at = ?, updated_at = ? WHERE id = ? AND status IN ('draft','sent')"
  ).bind(optionIndex, opt.total, text(name, 120) || null, via, nowIso(), nowIso(), row.id).run();
  if (!res.meta.changes) throw new HttpError(409, "This quote has already been answered.");
  // the plan the customer accepted is kept exactly as it was quoted
  if (opt.planId) await env.DB.prepare("UPDATE termite_plans SET status = 'final', finalised_at = ?, rev = rev + 1 WHERE id = ? AND status = 'draft'").bind(nowIso(), opt.planId).run();
  await logEvent(env, { submissionId: row.submission_id || null, userId: user?.id || null, type: "quote.accepted", detail: { quoteId: row.id, quoteNumber: row.quote_number, option: opt.name, total: opt.total, via } });

  let depositInvoice = null, depositError = null;
  if (opt.deposit > 0) {
    try { depositInvoice = await createDepositInvoice(env, row, opt, user); }
    catch (err) { depositError = String(err?.message || err); console.error("Deposit invoice failed for", row.quote_number, depositError); }
  }
  if (row.ghl_contact_id) {
    try {
      await addContactNote(env, row.ghl_contact_id, `Quote ${row.quote_number} accepted ${via === "online" ? "online" : "by phone/in person"}${name ? " by " + text(name, 120) : ""}: ${opt.name}, ${fmt(opt.total)}.` +
        (opt.deposit > 0 ? ` Deposit ${fmt(opt.deposit)}${depositInvoice ? " invoiced (" + depositInvoice.invoice_number + ")" : " not yet invoiced"}.` : ""));
    } catch (err) { console.error("Quote note failed", String(err?.message || err)); }
  }
  return { depositInvoice, depositError };
}

async function createDepositInvoice(env, row, opt, user) {
  const label = row.deposit_type === "percent" ? ` (${row.deposit_value}%)` : "";
  return createInvoice(env, {
    customerId: row.customer_id, quoteId: row.id, kind: "deposit", reference: row.quote_number, dueDate: brisbaneToday(), billTo: row.bill_to || "customer",
    // Update 105: the deposit goes to the item the option is mostly about (and its sales account).
    lineItems: [{ description: `Deposit${label} for quote ${row.quote_number}${row.title ? " – " + row.title : ""} (${opt.name})`, quantity: 1, unitPrice: opt.deposit, ...(mainCode(opt.lineItems) ? { itemCode: mainCode(opt.lineItems) } : {}) }]
  }, user || { id: null, role: "system" });
}

// ----- the page the customer sees -----
async function quotePage(env, row, origin, token, notice) {
  const q = present(row), b = businessFromEnv(env), logo = await logoDataUri(env, origin);
  const cfg = await invoiceSettings(env), gst = cfg.taxType !== "NONE";
  const e = escapeHtml;
  let depositInv = null;
  if (row.deposit_invoice_id) depositInv = await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(row.deposit_invoice_id).first();
  // Update 118: the deposit button opens Booma's invoice page (card payment + Xero PDF), not Xero's online invoice.
  if (depositInv && depositInv.status === "awaiting_payment") {
    try { depositInv.online_url = (await invoiceLink(env, depositInv, { origin })).link || depositInv.online_url; } catch (err) { console.error("Deposit link failed", String(err?.message || err)); }
  }
  const plans = await plansFor(env, q.options), products = Object.keys(plans).length ? await listProducts(env, true) : [];
  const planHtml = (o, i) => {
    const p = plans[o.planId]; if (!p) return "";
    let data; try { data = JSON.parse(p.data); } catch { return ""; }
    const svg = renderSvg(data, products, { uid: "q" + i, fileUrl: (f) => "/tp/" + p.code + "/files/" + f }), leg = legend(data, products, false);
    return `<div class="plan"><div class="plan-head"><strong>Termite management plan</strong><a href="/tp/${e(p.code)}" target="_blank" rel="noopener">View the full plan</a></div>${svg}
      ${leg.length ? `<div class="leg">${leg.map((l) => `<span>${l.svg}<span>${e(l.text)}</span></span>`).join("")}</div>` : ""}</div>`;
  };
  const optionHtml = (o, i, choose) => `
    <label class="opt${q.status === "accepted" && q.accepted_option === i ? " chosen" : ""}">
      <div class="opt-head">${choose ? `<input type="radio" name="option" value="${i}" ${q.options.length === 1 || i === 0 ? "checked" : ""} required>` : ""}<strong>${e(o.name)}</strong><span class="price">${fmt(o.total)}</span></div>
      ${o.description ? `<p class="desc">${e(o.description)}</p>` : ""}${planHtml(o, i)}
      <table>${o.lineItems.map((l) => `<tr><td>${e(l.description)}${Number(l.quantity) !== 1 ? ` <span class="muted">× ${e(String(l.quantity))}</span>` : ""}</td><td class="num">${fmt(Number(l.quantity) * Number(l.unitPrice))}</td></tr>`).join("")}
        ${gst ? `<tr class="sub"><td>Includes GST</td><td class="num">${fmt(o.total / 11)}</td></tr>` : ""}
        ${o.deposit > 0 ? `<tr class="sub"><td>Deposit on acceptance${row.deposit_type === "percent" ? ` (${row.deposit_value}%)` : ""}</td><td class="num">${fmt(o.deposit)}</td></tr>` : ""}
      </table>
    </label>`;
  let body;
  if (q.status === "draft") {
    body = `<div class="box"><h2>This quote isn't available yet</h2><p>Please contact us on ${e(b.phone)}.</p></div>`;
  } else if (q.status === "accepted" || q.status === "invoiced") {
    const o = q.options[q.accepted_option] || q.options[0];
    body = `<div class="box ok"><h2>Quote accepted. Thank you${q.accepted_name ? ", " + e(q.accepted_name.split(" ")[0]) : ""}.</h2>
      <p>You accepted <strong>${e(o.name)}</strong> for <strong>${fmt(q.accepted_total)}</strong> on ${e(fmtDay(q.accepted_at))}. We'll be in touch to book the work.</p>
      ${depositInv && depositInv.status !== "voided" ? (depositInv.status === "paid" ? `<p>Your deposit of ${fmt(depositInv.total)} has been received.</p>`
        : `<p>A deposit of <strong>${fmt(depositInv.total)}</strong> is payable now (invoice ${e(depositInv.invoice_number || "")}).</p>${depositInv.online_url ? `<p><a class="btn" href="${e(depositInv.online_url)}">View and pay deposit</a></p>` : ""}`)
        : o.deposit > 0 ? `<p>A deposit of <strong>${fmt(o.deposit)}</strong> applies. We'll send the deposit invoice shortly.</p>` : ""}
    </div>${optionHtml(o, q.accepted_option, false)}`;
  } else if (q.status === "withdrawn") {
    body = `<div class="box"><h2>This quote is no longer available</h2><p>Please call us on ${e(b.phone)} and we'll help with an up-to-date quote.</p></div>`;
  } else if (q.status === "declined") {
    body = `<div class="box"><h2>You declined this quote</h2><p>If you change your mind, call us on ${e(b.phone)} and we'll be happy to help.</p></div>`;
  } else if (q.expired) {
    body = `<div class="box warn"><h2>This quote expired on ${e(fmtDay(q.valid_until))}</h2><p>Call us on ${e(b.phone)} and we'll confirm an up-to-date price.</p></div>${q.options.map((o, i) => optionHtml(o, i, false)).join("")}`;
  } else {
    body = `${q.intro ? `<p class="intro">${e(q.intro).replace(/\n/g, "<br>")}</p>` : ""}
      <form method="post" action="/q/${e(token)}/accept">
        ${q.options.length > 1 ? `<p class="pick">Choose the option you'd like:</p>` : ""}
        ${q.options.map((o, i) => optionHtml(o, i, q.options.length > 1)).join("")}
        ${q.options.length === 1 ? `<input type="hidden" name="option" value="0">` : ""}
        <div class="box"><label class="fld">Your full name<input type="text" name="name" required maxlength="120" autocomplete="name"></label>
          <button class="btn" type="submit">Accept quote</button>
          <p class="muted">Valid until ${e(fmtDay(q.valid_until))}. By accepting you agree to the terms below.</p></div>
      </form>
      <details><summary>Not going ahead?</summary><form method="post" action="/q/${e(token)}/decline"><label class="fld">Reason (optional)<input type="text" name="reason" maxlength="300"></label><button class="btn ghost" type="submit">Decline quote</button></form></details>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Quote ${e(q.quote_number || "")} – ${e(b.name)}</title><style>
body{margin:0;background:#f3f6f4;color:#162033;font:16px/1.45 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.wrap{max-width:680px;margin:0 auto;padding:16px 14px 60px}.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;background:#fff;border-radius:14px;padding:16px;border:1px solid #dfe6e2}
.head img{max-height:64px;max-width:190px}.head .biz{text-align:right;font-size:13px;color:#4a5750}h1{font-size:22px;margin:18px 0 2px}h2{font-size:18px;margin:0 0 6px}
.muted{color:#5d6b64;font-size:13px}.meta{color:#4a5750;font-size:14px;margin:0 0 12px}.intro{background:#fff;border:1px solid #dfe6e2;border-radius:14px;padding:14px}
.opt{display:block;background:#fff;border:2px solid #dfe6e2;border-radius:14px;padding:14px;margin:10px 0;cursor:pointer}.opt:has(input:checked),.opt.chosen{border-color:#159447;box-shadow:0 0 0 3px rgba(21,148,71,.12)}
.opt-head{display:flex;align-items:center;gap:10px;font-size:17px}.opt-head .price{margin-left:auto;font-weight:750;font-size:20px}.opt input{width:20px;height:20px;accent-color:#159447}.desc{margin:6px 0;color:#33413a}
table{width:100%;border-collapse:collapse;margin-top:8px;font-size:14px}td{padding:6px 0;border-top:1px solid #edf1ee;vertical-align:top}.num{text-align:right;white-space:nowrap;padding-left:12px}.sub td{color:#5d6b64}
.box{background:#fff;border:1px solid #dfe6e2;border-radius:14px;padding:16px;margin:12px 0}.box.ok{background:#e8f5ed;border-color:#b7dcc5}.box.warn{background:#fff6dd;border-color:#ecd48a}.notice{background:#fde8e6;border:1px solid #f3b9b3;border-radius:12px;padding:12px;margin:12px 0}
.fld{display:block;font-weight:600;font-size:14px;margin-bottom:10px}.fld input{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:12px;border:1px solid #c5cfc9;border-radius:10px;font:inherit}
.btn{display:inline-block;background:#159447;color:#fff;border:0;border-radius:12px;padding:14px 22px;font:650 16px inherit;text-decoration:none;cursor:pointer}.btn.ghost{background:#fff;color:#b42318;border:1px solid #e3b6b1}
.plan{border:1px solid #dfe6e2;border-radius:10px;padding:8px;margin:8px 0}.plan-head{display:flex;justify-content:space-between;gap:8px;font-size:14px;margin-bottom:4px}.plan-head a{color:#0d7334}
.plan svg{width:100%;height:auto;max-height:360px;display:block}.leg{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;margin-top:6px}.leg span{display:inline-flex;align-items:center;gap:5px}.leg svg{width:34px;height:16px;flex:none}
details{margin:14px 0}summary{cursor:pointer;color:#4a5750;font-size:14px}.terms{font-size:13px;color:#4a5750;white-space:pre-wrap}.pick{font-weight:650;margin:14px 0 0}
</style></head><body><div class="wrap">
<div class="head">${logo ? `<img src="${logo}" alt="${e(b.name)}">` : `<strong>${e(b.name)}</strong>`}<div class="biz"><strong>${e(b.name)}</strong><br>${b.abn ? "ABN " + e(b.abn) + "<br>" : ""}${e(b.phone)}<br>${e(b.email)}</div></div>
<h1>Quote ${e(q.quote_number || "")}${q.title ? ": " + e(q.title) : ""}</h1>
<p class="meta">For ${row.bill_to_name ? `${e(row.bill_to_name)}${row.bill_to_abn ? ` (ABN ${e(row.bill_to_abn)})` : ""}<br>Attention: ${e(row.customer_name)}` : e(row.customer_name)}${row.site_address ? `<br>Service address: ${row.site_name && !row.site_primary ? e(row.site_name) + ", " : ""}${e(row.site_address)}` : ""}</p>
${notice ? `<div class="notice">${e(notice)}</div>` : ""}${body}
${q.terms ? `<div class="box"><h2>Terms</h2><div class="terms">${e(q.terms)}</div></div>` : ""}
</div></body></html>`;
}

export function registerPublicQuoteRoutes(router) {
  const find = async (env, token, request, opts) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const id = await verifyQuoteToken(env, token, request, opts);
    if (!id) throw new HttpError(404, "This quote link is no longer valid. Please contact us for a new one.");
    return loadQuote(env, id);
  };
  const form = async (request) => Object.fromEntries(new URLSearchParams(await request.text()));
  const back = (token) => new Response(null, { status: 303, headers: { Location: "/q/" + token } });

  router.get("/q/:token", async ({ env, url, params, request }) => html(await quotePage(env, await find(env, params.token, request), url.origin, params.token, url.searchParams.get("m") === "answered" ? "This quote has already been answered." : "")));

  router.post("/q/:token/accept", async ({ env, request, params }) => {
    const row = await find(env, params.token, request, { count: false }), f = await form(request);
    if (row.status !== "sent" || row.valid_until < brisbaneToday()) return new Response(null, { status: 303, headers: { Location: "/q/" + params.token + "?m=answered" } });
    if (!text(f.name, 120)) throw new HttpError(400, "Please enter your name to accept the quote.");
    await acceptQuote(env, row, Number.parseInt(f.option, 10), f.name, "online", null);
    return back(params.token);
  });

  router.post("/q/:token/decline", async ({ env, request, params }) => {
    const row = await find(env, params.token, request, { count: false }), f = await form(request);
    const res = await env.DB.prepare("UPDATE quotes SET status = 'declined', declined_at = ?, decline_reason = ?, updated_at = ? WHERE id = ? AND status = 'sent'")
      .bind(nowIso(), text(f.reason, 300) || null, nowIso(), row.id).run();
    if (res.meta.changes) await logEvent(env, { submissionId: row.submission_id || null, userId: null, type: "quote.declined", detail: { quoteId: row.id, quoteNumber: row.quote_number, via: "online" } });
    return back(params.token);
  });
}

export function registerQuoteRoutes(router) {
  router.get("/api/quotes/defaults", async ({ env }) => {
    const [cfg, inv] = await Promise.all([quoteSettings(env), invoiceSettings(env)]);
    return json({ success: true, validDays: cfg.validDays, validUntil: addDays(brisbaneToday(), cfg.validDays), terms: cfg.terms, pricesIncludeGst: inv.taxType !== "NONE" });
  });

  router.get("/api/settings/quotes", async ({ env, user }) => { requireRole(user, "admin", "office"); return json({ success: true, settings: await quoteSettings(env) }); });
  router.put("/api/settings/quotes", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), days = Number(b.validDays), prefix = text(String(b.prefix ?? ""), 12);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, "Quote validity must be between 1 and 365 days.");
    if (prefix && !/^[A-Za-z0-9\-\/]{1,12}$/.test(prefix)) throw new HttpError(400, "The quote prefix can use letters, numbers and dashes only.");
    const put = (k, v) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, String(v));
    await env.DB.batch([put("quote_valid_days", days), put("quote_prefix", prefix), put("quote_terms", text(b.terms, 3000))]);
    return json({ success: true });
  });

  router.get("/api/quotes", async ({ env, url }) => {
    const today = brisbaneToday(), filter = url.searchParams.get("status") || "all";
    const where = { draft: "q.status = 'draft'", open: "q.status = 'sent' AND q.valid_until >= ?", accepted: "q.status IN ('accepted','invoiced')", declined: "q.status = 'declined'", withdrawn: "q.status = 'withdrawn'", expired: "q.status = 'sent' AND q.valid_until < ?", archived: "q.archived_at IS NOT NULL" }[filter] || "1 = 1";
    const submission = url.searchParams.get("submission"), customer = url.searchParams.get("customer");
    const args = filter === "open" || filter === "expired" ? [today] : [];
    let extra = filter === "archived" ? "" : " AND q.archived_at IS NULL";
    if (submission) { extra += " AND q.submission_id = ?"; args.push(submission); }
    if (customer) { extra += " AND q.customer_id = ?"; args.push(customer); }
    const stmt = env.DB.prepare(`SELECT q.*, c.name AS customer_name FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE ${where}${extra} ORDER BY q.updated_at DESC LIMIT 100`);
    const { results } = await (args.length ? stmt.bind(...args) : stmt).all();
    return json({ success: true, quotes: results.map(present) });
  });

  router.post("/api/quotes", async ({ env, request, user }) => {
    const id = await createQuote(env, await readJson(request), user);
    return json({ success: true, quote: present(await loadQuote(env, id)) }, 201);
  });

  router.get("/api/quotes/:id", async ({ env, url, params }) => {
    const row = await loadQuote(env, params.id);
    const invoices = (await env.DB.prepare("SELECT id, invoice_number, kind, status, total, amount_due FROM invoices WHERE quote_id = ? AND status NOT IN ('pending','voided') ORDER BY created_at").bind(row.id).all()).results;
    const q = present(row), plans = Object.values(await plansFor(env, q.options)).map((p) => ({ id: p.id, number: p.number, code: p.code, status: p.status, stage: p.stage, title: p.title || "" }));
    const billTo = await billToOptions(env, { id: row.customer_id, name: row.customer_name });
    return json({ success: true, quote: q, plans, invoices, billTo, link: row.status === "draft" ? null : await quoteLink(url.origin, env, row.id) });
  });

  router.put("/api/quotes/:id", async ({ env, request, params }) => {
    const row = await loadQuote(env, params.id);
    if (!["draft", "sent"].includes(row.status)) throw new HttpError(409, "This quote has been answered, so it can't be changed. Reopen it first.");
    const b = await readJson(request), f = fieldsFrom(b, await quoteSettings(env), row.status === "sent");
    const billTo = "billTo" in b ? await quoteBillTo(env, { id: row.customer_id, name: row.customer_name }, b.billTo) : row.bill_to;
    if (row.status === "sent" && !billTo && (await billToOptions(env, { id: row.customer_id, name: row.customer_name })).length > 1) throw new HttpError(400, `${row.customer_name} has more than one billing name. Choose who this quote is for (Bill to).`);
    await linkPlans(env, row.id, row.customer_id, f.options);
    await env.DB.prepare("UPDATE quotes SET title = ?, intro = ?, options = ?, terms = ?, valid_until = ?, deposit_type = ?, deposit_value = ?, site_id = ?, bill_to = ?, updated_at = ? WHERE id = ?")
      .bind(f.title, f.intro, f.options, f.terms, f.validUntil, f.depositType, f.depositValue, "siteId" in b ? await quoteSite(env, row.customer_id, b) : row.site_id, billTo, nowIso(), row.id).run();
    return json({ success: true, quote: present(await loadQuote(env, row.id)) });
  });

  router.delete("/api/quotes/:id", async ({ env, params }) => {
    const res = await env.DB.prepare("DELETE FROM quotes WHERE id = ? AND status = 'draft'").bind(params.id).run();
    if (!res.meta.changes) throw new HttpError(409, "Only a draft quote can be deleted.");
    return json({ success: true });
  });

  router.post("/api/quotes/:id/send", async ({ env, request, url, params, user }) => {
    const row = await loadQuote(env, params.id);
    if (!["draft", "sent"].includes(row.status)) throw new HttpError(409, "This quote has already been answered.");
    const { method } = await readJson(request);
    if (!["sms", "email", "link"].includes(method)) throw new HttpError(400, "Choose SMS, email or copy link.");
    cleanOptions(JSON.parse(row.options), true);
    if (row.valid_until < brisbaneToday()) throw new HttpError(400, "The valid-until date has passed. Change it before sending.");
    // Update 74: a customer with billing names must have the quote's business chosen – its deposit and final invoices go there.
    if (!row.bill_to && (await billToOptions(env, { id: row.customer_id, name: row.customer_name })).length > 1) throw new HttpError(400, `${row.customer_name} has more than one billing name. Choose who this quote is for (Bill to) before sending.`);
    if (row.bill_to && row.bill_to !== "customer" && !row.bill_to_name) throw new HttpError(400, "The billing name chosen for this quote was removed. Choose who it's for again.");
    const link = await quoteLink(url.origin, env, row.id), b = businessFromEnv(env), first = (row.customer_name || "").split(" ")[0] || "there";
    if (method !== "link") {
      if (!row.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so the quote can't be sent from here. Copy the link instead.");
      // Wording: Settings › Message templates › "Quote sent" (update 63)
      const msg = await renderMessage(env, "quote.sent", { "first name": first, name: row.customer_name || "", business: b.name, phone: b.phone, link,
        "quote number": row.quote_number, "quote title": row.title || "", "valid until": fmtDay(row.valid_until) }, { button: { href: link, label: "View and accept quote" } });
      if (method === "sms") await sendConversationMessage(env, { contactId: row.ghl_contact_id, type: "SMS", message: msg.sms });
      else await sendConversationMessage(env, { contactId: row.ghl_contact_id, type: "Email", subject: msg.subject, html: msg.html + `<p>Kind regards,<br>${escapeHtml(b.name)}</p>` });
    }
    await env.DB.prepare("UPDATE quotes SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), row.id).run();
    await logEvent(env, { submissionId: row.submission_id || null, userId: user.id, type: "quote.sent", detail: { quoteId: row.id, quoteNumber: row.quote_number, method } });
    return json({ success: true, link, quote: present(await loadQuote(env, row.id)) });
  });

  // The customer said yes by phone or in person.
  router.post("/api/quotes/:id/accept", async ({ env, request, params, user }) => {
    const row = await loadQuote(env, params.id), b = await readJson(request);
    cleanOptions(JSON.parse(row.options), true);
    const r = await acceptQuote(env, row, Number(b.option), b.name, "staff", user);
    return json({ success: true, quote: present(await loadQuote(env, row.id)), depositInvoice: r.depositInvoice, depositError: r.depositError });
  });

  router.post("/api/quotes/:id/decline", async ({ env, request, params, user }) => {
    const b = await readJson(request);
    const res = await env.DB.prepare("UPDATE quotes SET status = 'declined', declined_at = ?, decline_reason = ?, updated_at = ? WHERE id = ? AND status IN ('draft','sent')")
      .bind(nowIso(), text(b.reason, 300) || null, nowIso(), params.id).run();
    if (!res.meta.changes) throw new HttpError(409, "This quote has already been answered.");
    await logEvent(env, { submissionId: null, userId: user.id, type: "quote.declined", detail: { quoteId: params.id, via: "staff" } });
    return json({ success: true, quote: present(await loadQuote(env, params.id)) });
  });

  // Withdraw a sent quote: the customer's link then says it's no longer available.
  router.post("/api/quotes/:id/withdraw", async ({ env, params, user }) => {
    const res = await env.DB.prepare("UPDATE quotes SET status = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE id = ? AND status = 'sent'")
      .bind(nowIso(), nowIso(), params.id).run();
    if (!res.meta.changes) throw new HttpError(409, "Only a sent quote that hasn't been answered can be withdrawn.");
    await logEvent(env, { submissionId: null, userId: user.id, type: "quote.withdrawn", detail: { quoteId: params.id } });
    return json({ success: true, quote: present(await loadQuote(env, params.id)) });
  });

  router.post("/api/quotes/:id/reopen", async ({ env, params }) => {
    const row = await loadQuote(env, params.id);
    const inv = await env.DB.prepare("SELECT COUNT(*) AS n FROM invoices WHERE quote_id = ? AND status NOT IN ('voided','pending')").bind(row.id).first();
    if (inv.n) throw new HttpError(409, "This quote already has an invoice, so it can't be reopened. Void the invoice in Xero first.");
    if (!["accepted", "declined", "withdrawn"].includes(row.status)) throw new HttpError(409, "This quote is already open.");
    await env.DB.prepare("UPDATE quotes SET status = ?, accepted_option = NULL, accepted_total = NULL, accepted_name = NULL, accepted_via = NULL, accepted_at = NULL, declined_at = NULL, decline_reason = NULL, withdrawn_at = NULL, booked_at = NULL, updated_at = ? WHERE id = ?")
      .bind(row.sent_at ? "sent" : "draft", nowIso(), row.id).run();
    return json({ success: true, quote: present(await loadQuote(env, row.id)) });
  });

  router.post("/api/quotes/:id/deposit-invoice", async ({ env, params, user }) => {
    const row = await loadQuote(env, params.id), q = present(row);
    if (row.status !== "accepted") throw new HttpError(409, "The quote needs to be accepted first.");
    const existing = row.deposit_invoice_id ? await env.DB.prepare("SELECT status FROM invoices WHERE id = ?").bind(row.deposit_invoice_id).first() : null;
    if (existing && existing.status !== "voided") throw new HttpError(409, "This quote already has a deposit invoice.");
    const opt = q.options[row.accepted_option];
    if (!opt || opt.deposit <= 0) throw new HttpError(400, "This quote has no deposit.");
    return json({ success: true, invoice: await createDepositInvoice(env, row, opt, user) }, 201);
  });

  router.post("/api/quotes/:id/booked", async ({ env, request, params }) => {
    const { booked } = await readJson(request);
    await env.DB.prepare("UPDATE quotes SET booked_at = ?, updated_at = ? WHERE id = ?").bind(booked === false ? null : nowIso(), nowIso(), params.id).run();
    return json({ success: true, quote: present(await loadQuote(env, params.id)) });
  });
}
