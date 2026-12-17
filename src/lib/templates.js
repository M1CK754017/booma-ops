/*
 * Message templates (update 63): the wording of every SMS and email Booma sends to customers, editable in
 * Settings › Message templates. Stored in app_settings 'message_templates' as { key: { sms, subject, body } };
 * anything not saved uses the original wording below.
 *
 * Fill-ins are written {first name}, {link} … (case doesn't matter). A part in [square brackets] is left out when a
 * fill-in inside it is empty, e.g. "Your quote {quote number}[ for {quote title}] is ready".
 * In an email body, a blank line starts a new paragraph, **text** is bold and {button} is the coloured action button
 * (View report, View and pay…). Web addresses become links. Booma adds the closing and the email signature itself.
 */
import { currentBrand } from "./brand.js";
import { escapeHtml } from "./http.js";

const SETTING = "message_templates";

/** Every fill-in: what it is, and the sample used in previews and tests. */
export const FILLS = {
  "first name": ["The customer's first name (a business: its contact person)", "Jasmin"],
  "name": ["The customer's full name or business name", "Jasmin Spletter"],
  "business": ["Your business name", "Booma Pest Control"],
  "phone": ["Your business phone number", "1300 004 017"],
  "link": ["The web address for this message (view, pay, sign…)", "https://app.boomapests.com/r/K7QX2MPA"],
  "button": ["Email only: the coloured button that opens the link", ""],
  "address": ["The property / service address", "259 Brighton Road, Sandgate QLD 4017"],
  "report type": ["The report's short name, e.g. general pest service report", "pest service report"],
  "report title": ["The report's full title", "Pest Control Service Report"],
  "report number": ["The report number", "PSR-000123"],
  "pdf note": ["A sentence about the attached PDF (empty when no PDF is attached)", "A PDF copy is attached to this email, or you can view it online:"],
  "company": ["The company the report is issued under", "Conquest Pest Control"],
  "client": ["The homeowner / client on the report", "Jasmin Spletter"],
  subject: ["The report's subject (third party report)", "Bird mite infestation"],
  reference: ["The recipient's own reference, if given (third party report)", "PM-4471"],
  "form 43 note": ["' and the Form 43 (aspect certificate)' when a Form 43 is attached", " and the Form 43 (aspect certificate)"],
  "quote number": ["The quote number", "BPC-Q0042"],
  "quote title": ["The quote's title (may be empty)", "Termite management system"],
  "valid until": ["The date the quote is valid until", "02/01/2027"],
  "invoice number": ["The invoice number", "BPC-INV0123"],
  "amount": ["The amount owing", "$285.00"],
  "due date": ["The invoice due date", "16/12/2026"],
  "due text": ["'is due 16/12/2026' or 'was due 16/12/2026' (overdue)", "was due 16/12/2026"],
  "amount paid": ["The payment just received", "$285.00"],
  "owing text": ["' $X is still owing.' or ' It's now paid in full.'", " It's now paid in full."],
  "date": ["The inspection / service date (may be empty)", "Tue 8 Dec"],
  "inspection type": ["The inspection type on the agreement", "Visual timber pest inspection (AS 4349.3-2010)"],
  "price": ["The agreed price (may be empty)", "$330.00"],
  "agreement number": ["The agreement number", "BPC-A0007"],
  "service": ["'pest control service' or 'rodent control service'", "pest control service"],
  "advice number": ["The pre-service advice number", "BPC-PS0011"],
  "technician": ["The technician's first name", "Sam"],
  "minutes": ["Minutes away", "20"],
  "time": ["Expected arrival time", "10:40am"],
  "place": ["The site name or address (site contacts only; empty for the customer)", "Warehouse 2"],
  "review link": ["Your Google review link (Settings › Email signature › Business details)", "https://g.page/r/booma/review"],
  "months": ["How long since their last service, e.g. 14 months", "14 months"],
  "service due": ["'coming up (due 16/12/2026)' or 'overdue (due 16/12/2026)'", "coming up (due 16/12/2026)"],
  "plan number": ["The termite plan number", "BPC-TP0012"],
  "stage": ["'as treated' for an as-treated plan (otherwise empty)", "as treated"]
};

const BASIC = ["first name", "name", "business", "phone"];

/**
 * key → { group, name, about, fills, sms, subject, body, needs: { sms: [...], email: [...] } }
 * needs: fill-ins that must stay in the template (email "link" is satisfied by {button} or {link}).
 */
export const MESSAGES = {
  "report.ready": {
    group: "Reports", name: "Report ready (to the customer)", about: "Sent from a finished report › Send to customer.",
    fills: [...BASIC, "link", "address", "report type", "report title", "report number", "pdf note", "button"],
    sms: "Hi {first name}, your {report type} from {business} is ready: {link}",
    subject: "Your {report title} – {address}",
    body: "Hi {first name},\n\nThanks for choosing {business}. Your {report type} for {address} is ready.[ {pdf note}]\n\n{button}\n\nIf you have any questions, call us on {phone}.",
    needs: { sms: ["link"], email: ["link"] }
  },
  "report.company": {
    group: "Reports", name: "Report to a subcontract company", about: "A report issued under another company is emailed to that company with the PDF attached.",
    fills: ["company", "client", "address", "report title", "report number", "business", "phone"],
    subject: "{report title} – {address} ({report number})",
    body: "Hi {company},\n\nPlease find attached the {report title} for {address}[ (client: {client})], report {report number}.\n\nIt's issued under your company's name, ready to pass on to your client.",
    needs: { email: [] }
  },
  "report.thirdparty": {
    group: "Reports", name: "Third party report (agent, property manager)", about: "A Third Party Report is emailed to the recipient in Report to, with the PDF attached (update 97).",
    fills: ["first name", "company", "subject", "address", "reference", "report number", "link", "button", "business", "phone"],
    subject: "{subject} – {address}[ (your ref {reference})] – {report number}",
    body: "Hi {first name},\n\nPlease find attached our report on {subject} at {address}[ (your ref {reference})], report {report number}. It covers what we found, the work completed and our proposals with costs.\n\n{button}\n\nPlease let us know if you'd like to go ahead with any of the proposals, or if you have any questions.",
    needs: { email: [] }
  },
  "report.copy": {
    group: "Reports", name: "Certificate copy (e.g. to the certifier)", about: "Sent to each address in \"Email the certificate to\" on a certificate, with the PDF (and Form 43) attached.",
    fills: ["client", "address", "report title", "report number", "form 43 note", "link", "business", "phone"],
    subject: "{report title} {report number} – {address}",
    body: "Hello,\n\nPlease find attached the {report title} {report number}{form 43 note} for {address}[ (client: {client})].\n\n{link}",
    needs: { email: [] }
  },
  "quote.sent": {
    group: "Quotes", name: "Quote sent", about: "Sent from a quote › Send by SMS / email.",
    fills: [...BASIC, "link", "quote number", "quote title", "valid until", "button"],
    sms: "Hi {first name}, your quote {quote number} from {business} is ready. View and accept it here: {link}",
    subject: "Quote {quote number} from {business}",
    body: "Hi {first name},\n\nThanks for the opportunity to quote. Your quote {quote number}[ for {quote title}] is ready and valid until {valid until}.\n\n{button}\n\nAny questions, call us on {phone}.",
    needs: { sms: ["link"], email: ["link"] }
  },
  "invoice.sent": {
    group: "Invoices & payments", name: "Invoice sent", about: "Sent from an invoice › Send by SMS / email. The link is the online invoice.",
    fills: [...BASIC, "link", "invoice number", "amount", "due date", "button"],
    sms: "Hi {first name}, invoice {invoice number} from {business} for {amount} is ready. View and pay: {link}",
    subject: "Invoice {invoice number} from {business}",
    body: "Hi {first name},\n\nThanks for choosing {business}. Invoice {invoice number} for {amount} is due {due date}.\n\n{button}\n\nIf you have any questions, call us on {phone}.",
    needs: { sms: ["link"], email: ["link"] }
  },
  "invoice.reminder": {
    group: "Invoices & payments", name: "Payment reminder", about: "Sent from an invoice › Send payment reminder.",
    fills: [...BASIC, "link", "invoice number", "amount", "due date", "due text", "button"],
    sms: "Hi {first name}, a friendly reminder from {business}: invoice {invoice number} for {amount} {due text}. Pay here: {link} If you've already paid, thank you, please ignore this.",
    subject: "Reminder: invoice {invoice number} from {business}",
    body: "Hi {first name},\n\nJust a friendly reminder that invoice {invoice number} for {amount} {due text}. If you've already paid, thank you, and please ignore this message.\n\n{button}\n\nIf you have any questions, call us on {phone}.",
    needs: { sms: ["link"], email: ["link"] }
  },
  "payment.link": {
    group: "Invoices & payments", name: "Pay-by-card link", about: "Sent from an invoice › Take payment › Text pay link (Stripe).",
    fills: [...BASIC, "link", "invoice number", "amount"],
    sms: "Hi {first name}, here's the link to pay invoice {invoice number} ({amount}) to {business} by card: {link}",
    needs: { sms: ["link"] }
  },
  "payment.received": {
    group: "Invoices & payments", name: "Payment received (receipt)", about: "Sent after each payment, if receipts are on in Settings › Payments. The tax invoice PDF is attached to the email.",
    fills: [...BASIC, "link", "invoice number", "amount paid", "owing text", "pdf note", "button"],
    sms: "Hi {first name}, thanks! We've received your payment of {amount paid} for invoice {invoice number}.{owing text}[ Your tax invoice: {link}] - {business}",
    subject: "Payment received – invoice {invoice number}",
    body: "Hi {first name},\n\nThank you. We've received your payment of **{amount paid}** for invoice {invoice number}.{owing text}[ {pdf note}]\n\n{button}\n\nIf you have any questions, call us on {phone}.",
    needs: { sms: [], email: [] }
  },
  "agreement.send": {
    group: "Bookings", name: "Pre-inspection agreement", about: "Sent when a termite inspection is booked with \"Send pre-inspection agreement\".",
    fills: [...BASIC, "link", "date", "inspection type", "address", "price", "button"],
    sms: "Hi {first name}, it's {business}. Before your termite inspection[ on {date}], please read and sign the inspection agreement here: {link}",
    subject: "Please sign your termite inspection agreement[ on {date}]",
    body: "Hi {first name},\n\nThanks for booking your termite inspection[ on {date}]. We need your signed inspection agreement before the inspection. It takes about two minutes.\n\n{button}\n\nInspection: {inspection type}\nProperty: {address}[\nPrice: {price} (inc. GST)]",
    needs: { sms: ["link"], email: ["link"] }
  },
  "agreement.reminder": {
    group: "Bookings", name: "Pre-inspection agreement reminder", about: "Sent at 6pm the day before when the agreement isn't signed (or Resend).",
    fills: [...BASIC, "link", "date", "inspection type", "address", "price", "button"],
    sms: "Hi {first name}, a reminder from {business}: please sign the inspection agreement before your termite inspection[ on {date}]: {link}",
    subject: "Reminder: please sign your termite inspection agreement[ on {date}]",
    body: "Hi {first name},\n\nA quick reminder: we need your signed inspection agreement before the inspection. It takes about two minutes.\n\n{button}\n\nInspection: {inspection type}\nProperty: {address}[\nPrice: {price} (inc. GST)]",
    needs: { sms: ["link"], email: ["link"] }
  },
  "agreement.signed": {
    group: "Bookings", name: "Signed agreement copy", about: "Emailed when the customer signs and asks for a copy. The signed PDF is attached.",
    fills: [...BASIC, "link", "agreement number"],
    subject: "Your signed inspection agreement {agreement number}",
    body: "Hi {first name},\n\nThanks for signing your termite inspection agreement. A copy is attached, and you can view, print or save it any time here:\n\n{link}",
    needs: { email: ["link"] }
  },
  "advice.send": {
    group: "Bookings", name: "Pre-service advice", about: "Sent when a pest job is booked with \"Send pre-service advice\". The advice itself is edited in Settings › Pre-service advice.",
    fills: [...BASIC, "link", "date", "service", "address", "pdf note", "button"],
    sms: "Hi {first name}, it's {business}. Before your {service}[ on {date}], please read this pre-service advice (how to prepare and safety information): {link}",
    subject: "Pre-service advice for your {service}[ on {date}]",
    body: "Hi {first name},\n\nThanks for booking your {service}[ on {date}]. Please read the pre-service advice before we arrive. It explains how to prepare and has important safety information.[ {pdf note}]\n\n{button}\n\nIf you like, you can tell us about children, pets or anything else your technician should know on the same page. It's optional.\n\nProperty: {address}",
    needs: { sms: ["link"], email: ["link"] }
  },
  "advice.acknowledged": {
    group: "Bookings", name: "Pre-service advice copy", about: "Emailed after the customer acknowledges the advice.",
    fills: [...BASIC, "link", "advice number", "pdf note"],
    subject: "Your pre-service advice {advice number}",
    body: "Hi {first name},\n\nThanks for confirming you've read the pre-service advice.[ {pdf note}] You can view it any time here:\n\n{link}",
    needs: { email: ["link"] }
  },
  "job.onmyway": {
    group: "Bookings", name: "On my way", about: "Sent from a job › On my way. Goes to the site contact when the site has one.",
    fills: [...BASIC, "technician", "minutes", "time", "place"],
    sms: "Hi {first name}, it's {technician} from {business}. I'm on my way[ to {place}] and should be there in about {minutes} minutes (around {time}).",
    needs: { sms: ["minutes"] }
  },
  "job.late": {
    group: "Bookings", name: "Running late", about: "Sent from a job › Text customer › Running late (update 70). Goes to the site contact when the site has one.",
    fills: [...BASIC, "technician", "minutes", "time", "place"],
    sms: "Hi {first name}, it's {technician} from {business}. Sorry, I'm running about {minutes} minutes late[ for {place}] and should be there around {time}. Thanks for your patience.",
    needs: { sms: ["minutes"] }
  },
  "service.rebook": {
    group: "Bookings", name: "Time to rebook", about: "Sent from Services due › Send reminder.",
    fills: [...BASIC, "service due"],
    sms: "Hi {first name}, your next pest service with {business} is {service due}. Reply to this message or call us on {phone} to book a time that suits.",
    subject: "Time for your next pest service",
    body: "Hi {first name},\n\nYour next pest service with {business} is {service due}. Reply to this email or call us on {phone} to book a time that suits.",
    needs: { sms: [], email: [] }
  },
  // Update 102: customer nurture
  "review.request": {
    group: "Bookings", name: "Google review request", about: "Sent by Booma after a job is completed with \"Ask for a review\" ticked (when Settings › Customer nurture is set to Booma), or from Nurture › Reviews.",
    fills: [...BASIC, "review link"],
    sms: "Hi {first name}, thanks for choosing {business}. If you were happy with our service, a quick Google review would mean a lot to our small team: {review link}",
    subject: "How did we go?",
    body: "Hi {first name},\n\nThanks for choosing {business}. If you were happy with our service, a quick Google review would mean a lot to our small team:\n\n{review link}\n\nIf anything wasn't right, just reply to this email and we'll fix it.",
    needs: { sms: ["review link"], email: ["review link"] }
  },
  "customer.winback": {
    group: "Bookings", name: "We haven't seen you in a while", about: "Sent from Nurture › Lapsed to customers whose last service was over a year ago.",
    fills: [...BASIC, "months"],
    sms: "Hi {first name}, it's been about {months} since your last pest service with {business}. Pests don't wait – reply to this message or call {phone} and we'll book you in.",
    subject: "Time for a pest check?",
    body: "Hi {first name},\n\nIt's been about {months} since your last pest service with {business}. Regular treatments keep pests out before they become a problem.\n\nReply to this email or call us on {phone} and we'll find a time that suits.",
    needs: { sms: [], email: [] }
  },
  "plan.email": {
    group: "Termite", name: "Termite management plan", about: "Sent from a termite plan › Email to customer. The plan PDF is attached.",
    fills: [...BASIC, "link", "plan number", "stage", "address", "pdf note"],
    subject: "Your termite management plan {plan number}",
    body: "Hi {first name},\n\nYour termite management plan[ ({stage})] for {address} is ready.[ {pdf note}] It shows where and how each part of the building was treated.\n\n{link}",
    needs: { email: ["link"] }
  }
};

const LIMITS = { sms: 640, subject: 200, body: 8000 };
const TOKEN = /\{([a-z0-9 /]+)\}/gi;
const norm = (s) => String(s).trim().toLowerCase().replace(/\s+/g, " ");

/** The fill-ins used in a piece of text. */
export const tokensIn = (t) => [...String(t || "").matchAll(TOKEN)].map((m) => norm(m[1]));

/** Fills in a template: optional [ … ] parts drop out when a fill-in in them is empty. Returns plain text. */
export function fill(text, vars) {
  const val = (name) => { const v = vars[norm(name)]; return v === undefined || v === null ? "" : String(v); };
  const withParts = String(text || "").replace(/\[([^[\]]*)\]/g, (whole, inner) => {
    const names = tokensIn(inner);
    if (!names.length) return whole;                       // ordinary square brackets stay
    return names.some((n) => !val(n).trim()) ? "" : inner;
  });
  return withParts.replace(TOKEN, (whole, name) => (norm(name) in FILLS ? val(name) : whole));
}

const tidy = (s) => s.replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?])/g, "$1").replace(/[ \t]+\n/g, "\n").trim();

const BUTTON_MARK = "\u0001BUTTON\u0001";
/**
 * An email body as HTML. Plain text with a few marks (update 109 added all but **bold** and {button}):
 *   blank line = new paragraph · **bold** · *italic* · __underline__ · ==brand colour== · "# " big heading · "## " larger text
 *   "- " bullet list · [words](https://…) link · [[Book now](https://…)] button · ![what it shows](https://…) picture
 *   {button} = the message's own button · web addresses become links.
 * Everything is escaped first, so nothing typed can add its own HTML.
 */
export function bodyHtml(text, vars, button) {
  const filled = fill(String(text || "").replace(/\{\s*button\s*\}/gi, BUTTON_MARK), vars || {});
  return tidy(filled).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => {
    if (p === BUTTON_MARK) return button && button.href ? buttonHtml(button) : "";
    return blockHtml(p.replace(new RegExp(BUTTON_MARK, "g"), ""));
  }).join("");
}
function blockHtml(par) {
  const out = []; let lines = [], items = [];
  const flushLines = () => { if (lines.length) { const t = lines.join("<br>"); if (t.trim()) out.push(`<p>${t}</p>`); lines = []; } };
  const flushItems = () => { if (items.length) { out.push(`<ul style="margin:0 0 14px;padding-left:22px">${items.map((i) => `<li style="margin:0 0 4px">${i}</li>`).join("")}</ul>`); items = []; } };
  for (const raw of par.split("\n")) {
    const line = raw.trimEnd(), esc = (t) => inlineHtml(escapeHtml(t));
    let m;
    if ((m = /^#\s+(.+)$/.exec(line))) { flushLines(); flushItems(); out.push(`<p style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700">${esc(m[1])}</p>`); }
    else if ((m = /^##\s+(.+)$/.exec(line))) { flushLines(); flushItems(); out.push(`<p style="margin:0 0 12px;font-size:18px;line-height:1.35;font-weight:600">${esc(m[1])}</p>`); }
    else if ((m = /^[-•]\s+(.+)$/.exec(line))) { flushLines(); items.push(esc(m[1])); }
    else if ((m = /^\s*!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\s*$/.exec(line))) { flushLines(); flushItems(); out.push(`<p>${imageHtml(m[1], m[2])}</p>`); }
    else if ((m = /^\s*\[\[([^\]]+)\]\((https?:\/\/[^\s)]*)\)\]\s*$/.exec(line))) { flushLines(); flushItems(); out.push(buttonHtml({ label: m[1], href: m[2] })); }
    else { flushItems(); lines.push(esc(line)); }
  }
  flushLines(); flushItems();
  return out.join("");
}
const safeUrl = (u) => String(u).replace(/&amp;/g, "&").replace(/"/g, "%22");
const imageHtml = (alt, src) => `<img src="${escapeHtml(safeUrl(src))}" alt="${alt}" style="display:block;max-width:100%;width:560px;height:auto;border:0;border-radius:8px">`;
/** Marks inside a line (the text is already escaped). Links, buttons and pictures are set aside first so web addresses inside them stay whole. */
function inlineHtml(t) {
  const keep = [], hold = (html) => "\u0002" + (keep.push(html) - 1) + "\u0003";
  t = t.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (w, alt, u) => hold(imageHtml(alt, u)))
    .replace(/\[\[([^\]]+)\]\((https?:\/\/[^\s)]*)\)\]/g, (w, l, u) => hold(`<a href="${escapeHtml(safeUrl(u))}" style="display:inline-block;background:${currentBrand().colour};color:#ffffff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600">${l}</a>`))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]*)\)/g, (w, l, u) => hold(`<a href="${escapeHtml(safeUrl(u))}" style="color:${currentBrand().colour}">${l}</a>`))
    .replace(/https?:\/\/[^\s<\u0002\u0003]+[^\s<.,;:!?)\u0002\u0003]/g, (u) => hold(`<a href="${u}">${u}</a>`))
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+?)__/g, "<u>$1</u>")
    .replace(/==([^=\n]+?)==/g, `<span style="color:${currentBrand().colour};font-weight:600">$1</span>`)
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/g, "$1<em>$2</em>");
  return t.replace(/\u0002(\d+)\u0003/g, (w, i) => keep[Number(i)]);
}
const buttonHtml = (b) => `<p><a href="${escapeHtml(b.href)}" style="display:inline-block;background:${currentBrand().colour};color:#ffffff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:600">${escapeHtml(b.label)}</a></p>`;

export async function savedTemplates(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(SETTING).first().catch(() => null);
  try { return row?.value ? JSON.parse(row.value) : {}; } catch { return {}; }
}
export async function saveTemplates(env, all) {
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(SETTING, JSON.stringify(all)).run();
}

/** The wording in use for one message: saved changes over the original. */
export async function templateFor(env, key) {
  const m = MESSAGES[key];
  if (!m) throw new Error("Unknown message template " + key);
  const s = (await savedTemplates(env))[key] || {};
  return { sms: s.sms ?? m.sms ?? null, subject: s.subject ?? m.subject ?? null, body: s.body ?? m.body ?? null };
}

/**
 * The finished message. vars: fill-in values (by name). button: { href, label } for the email.
 * Returns { sms, subject, html } (html without the closing – the caller adds it so the signature works as before).
 */
export async function renderMessage(env, key, vars, { button, wording } = {}) {
  const t = wording || await templateFor(env, key);
  const v = {};
  for (const [k, x] of Object.entries(vars || {})) v[norm(k)] = x;
  return {
    sms: t.sms ? tidy(fill(t.sms, v)).replace(/\s*\n\s*/g, " ") : null,
    subject: t.subject ? tidy(fill(t.subject, v)).replace(/\s*\n\s*/g, " ") : null,
    html: t.body ? bodyHtml(t.body, v, button) : null
  };
}

/** Checks edited wording; returns a list of problems (empty = fine). */
export function checkWording(key, w) {
  const m = MESSAGES[key], problems = [];
  const parts = [["sms", "Text message"], ["subject", "Email subject"], ["body", "Email"]];
  for (const [part, label] of parts) {
    if (w[part] === undefined || w[part] === null) continue;
    if (!m[part]) { problems.push(`${label}: this message has no ${label.toLowerCase()}.`); continue; }
    const t = String(w[part]);
    if (!t.trim()) { problems.push(`${label} can't be empty. Use Reset to original to go back to the standard wording.`); continue; }
    if (t.length > LIMITS[part]) problems.push(`${label} is too long (${t.length} characters; the most is ${LIMITS[part]}).`);
    for (const n of tokensIn(t)) {
      if (!m.fills.includes(n)) problems.push(`${label}: {${n}} isn't a fill-in for this message.`);
      else if (n === "button" && part !== "body") problems.push(`${label}: {button} only works in the email.`);
    }
  }
  const smsT = w.sms ?? m.sms, bodyT = w.body ?? m.body;
  for (const n of (m.needs.sms || [])) if (smsT && !tokensIn(smsT).includes(n)) problems.push(`Text message: keep {${n}} in it – ${n === "link" ? "the customer needs the link" : "it's needed"}.`);
  for (const n of (m.needs.email || [])) {
    const has = tokensIn(bodyT);
    if (bodyT && !(has.includes(n) || (n === "link" && has.includes("button")))) problems.push(`Email: keep {button} or {link} in it – the customer needs the link.`);
  }
  return problems;
}

/** Sample values for previews and tests. */
export function sampleVars(key) {
  const out = {};
  for (const n of MESSAGES[key].fills) out[n] = FILLS[n][1];
  return out;
}

/** SMS parts: 160 characters (or 70 with emoji/special characters) per SMS, fewer when split. */
export function smsParts(text) {
  const s = String(text || ""), gsm = /^[\x20-\x7E\n\r£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà€]*$/.test(s);
  const one = gsm ? 160 : 70, multi = gsm ? 153 : 67;
  return { length: s.length, parts: s.length <= one ? 1 : Math.ceil(s.length / multi), unicode: !gsm };
}
