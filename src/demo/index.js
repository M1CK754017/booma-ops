/*
 * Update 124: the demo copy (DEMO_MODE = "1" in its wrangler.toml). The real app never has DEMO_MODE, so none of this runs there.
 *
 *  - Outside services are pretend ones (src/demo/fakes.js): HighLevel, Xero and Stripe answer from the demo's own
 *    database, texts and emails go to the Demo outbox, Square and real mailboxes are switched off.
 *  - GET  /api/demo/outbox          every text and email the demo would have sent (admin and office)
 *  - POST /api/demo/reset           admin: start the demo again (made-up data back, everyone's logins kept)
 *  - GET  /demo/pay/:id             the pretend card payment page (customers' "Pay now" links lead here)
 *  - POST /demo/pay/:id             "Pretend it was paid"
 *  - GET  /demo/xero/:id            the pretend Xero online invoice
 */
import { json, html, HttpError } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { makeDemoFetch, pretendPaid, getSession, loadState, XERO_EMPTY } from "./fakes.js";
import { restoreDemo } from "./seed.js";
import { recordStripeSession } from "../routes/payments.js";

export const isDemo = (env) => String(env?.DEMO_MODE || "") === "1";

/** The demo's settings: every service counts as set up (and is answered by the pretend ones); Square stays off. */
export function demoEnv(env) {
  const set = (value) => ({ value, enumerable: true });
  return Object.create(env, {
    GHL_API_TOKEN: set("demo"), GHL_LOCATION_ID: set("demo_location"), GHL_CALENDAR_ID: set(env.GHL_CALENDAR_ID || "cal_pest"), GHL_USER_ID: set(""),
    XERO_CLIENT_ID: set("demo"), XERO_CLIENT_SECRET: set("demo"),
    STRIPE_SECRET_KEY: set("demo"), STRIPE_WEBHOOK_SECRET: set(""),
    SQUARE_APPLICATION_ID: set(""), SQUARE_APPLICATION_SECRET: set(""),
    TWO_FACTOR_OFF: set(env.DEMO_TWO_FACTOR === "1" ? "" : "1") // made-up data only: sign-in without the 6-digit code (DEMO_TWO_FACTOR = "1" turns it back on)
  });
}

let current = null, installed = false;
/** Sends every outgoing request in this Worker through the pretend services (once per Worker; the env is refreshed per request). */
export function useDemoFetch(env) {
  current = env;
  if (installed) return;
  installed = true;
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = makeDemoFetch(() => current, real);
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (cents) => "$" + (Number(cents || 0) / 100).toFixed(2);
const page = (title, body) => html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,Arial,sans-serif;background:#f4f6f8;margin:0;color:#1d2733}main{max-width:460px;margin:32px auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
.demo{background:#fff4d6;color:#6b4a00;border-radius:10px;padding:10px 12px;font-size:14px;margin-bottom:16px}h1{font-size:22px;margin:0 0 8px}.amt{font-size:32px;font-weight:700;margin:12px 0}
button,a.btn{display:block;width:100%;box-sizing:border-box;text-align:center;border:0;border-radius:12px;padding:14px;font:600 16px system-ui,Arial;background:#159447;color:#fff;text-decoration:none;cursor:pointer;margin-top:12px}
a.alt{background:#e8edf2;color:#1d2733}table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 0;border-bottom:1px solid #eef1f4}td:last-child{text-align:right}</style></head>
<body><main><div class="demo">Demo – made-up data. No money moves and nothing is sent.</div>${body}</main></body></html>`, 200, { "X-Robots-Tag": "noindex" });

export function registerPublicDemoRoutes(router) {
  router.get("/demo/pay/:id", async ({ env, params }) => {
    if (!isDemo(env)) throw new HttpError(404, "Not found.");
    const s = await getSession(env, params.id);
    if (!s) return page("Payment", "<h1>Payment link not found</h1><p>It may have been replaced by a newer one.</p>");
    if (s.status === "complete") return page("Paid", `<h1>Already paid</h1><div class="amt">${money(s.amount_total)}</div>${s.success_url ? `<a class="btn" href="${esc(s.success_url)}">Continue</a>` : ""}`);
    if (s.status !== "open") return page("Payment", "<h1>This payment page has closed</h1><p>Ask for a new link.</p>");
    return page("Pay " + money(s.amount_total), `<h1>${esc(s.description || "Payment")}</h1><div class="amt">${money(s.amount_total)}</div>
      <p>In the real app this is Stripe's secure card page. Here you can pretend the customer paid, to see what happens next.</p>
      <form method="post"><button>Pretend it was paid</button></form>${s.cancel_url ? `<a class="btn alt" href="${esc(s.cancel_url)}">Go back without paying</a>` : ""}`);
  });
  router.post("/demo/pay/:id", async ({ env, params }) => {
    if (!isDemo(env)) throw new HttpError(404, "Not found.");
    const s = await pretendPaid(env, params.id);
    if (!s) return page("Payment", "<h1>Payment link not found</h1>");
    if (s.payment_status === "paid") await recordStripeSession(env, s); // same as Stripe's "checkout completed" message
    return new Response(null, { status: 303, headers: { Location: s.success_url || "/demo/pay/" + encodeURIComponent(s.id) } });
  });
  router.get("/demo/xero/:id", async ({ env, params }) => {
    if (!isDemo(env)) throw new HttpError(404, "Not found.");
    const x = await loadState(env.DB, "xero", XERO_EMPTY), inv = x.invoices.find((i) => i.InvoiceID === params.id);
    if (!inv) return page("Invoice", "<h1>Invoice not found</h1>");
    const rows = (inv.LineItems || []).map((l) => `<tr><td>${esc(l.Description || "Item")}${Number(l.Quantity || 1) !== 1 ? " × " + esc(l.Quantity) : ""}</td><td>$${(Number(l.Quantity || 1) * Number(l.UnitAmount || 0)).toFixed(2)}</td></tr>`).join("");
    return page("Invoice " + inv.InvoiceNumber, `<h1>Invoice ${esc(inv.InvoiceNumber)}</h1><p>${esc(inv.Contact?.Name || "")}<br>Due ${esc(inv.DueDate)}</p><table>${rows}<tr><td><b>Total</b></td><td><b>$${inv.Total.toFixed(2)}</b></td></tr><tr><td>Amount due</td><td>$${inv.AmountDue.toFixed(2)}</td></tr></table><p style="font-size:13px;color:#667">This stands in for Xero's online invoice.</p>`);
  });
}

export function registerDemoRoutes(router) {
  router.get("/api/demo", async ({ env }) => json({ success: true, demo: isDemo(env) }));
  router.get("/api/demo/outbox", async ({ env, user, url }) => {
    if (!isDemo(env)) throw new HttpError(404, "Not found.");
    requireRole(user, "admin", "office");
    const ch = url.searchParams.get("channel"), q = (url.searchParams.get("q") || "").trim().slice(0, 60);
    const where = [], args = [];
    if (ch === "sms" || ch === "email") { where.push("channel = ?"); args.push(ch); }
    if (q) { where.push("(to_name LIKE ? OR to_address LIKE ? OR subject LIKE ? OR body LIKE ?)"); args.push(...Array(4).fill("%" + q + "%")); }
    const { results } = await env.DB.prepare(`SELECT * FROM demo_outbox ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT 200`).bind(...args).all();
    const total = (await env.DB.prepare("SELECT COUNT(*) AS n FROM demo_outbox").first())?.n || 0;
    return json({ success: true, messages: results, total });
  });
  router.post("/api/demo/reset", async ({ env, user }) => {
    if (!isDemo(env)) throw new HttpError(404, "Not found.");
    requireRole(user, "admin");
    const r = await restoreDemo(env, { keepUserId: user.realUser?.id || user.id });
    return json({ success: true, ...r });
  });
}
