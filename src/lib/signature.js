/*
 * Email signature (update 50).
 * Every email Booma sends ends with: "Kind regards," + the sender's details (name, role, mobile, licence) + the
 * business footer (logo, phone, website, email, ABN, licence, service area, review/social links).
 * Emails sent automatically (reminders, payment receipts, customer-triggered copies) have no sender: business footer only.
 * The same HTML can be copied into Gmail, Outlook and HighLevel so every email matches.
 */
import { currentBrand } from "./brand.js";
import { currentUser } from "./requestContext.js";

const KEY = "email_signature";
const MARK = "<!--booma-signature-->";

export function defaultBusinessSignature(env) {
  return {
    on: true,
    logo: true,
    name: currentBrand().name,
    tagline: "Protecting Brisbane homes and businesses",
    phone: currentBrand().phone,
    email: currentBrand().email,
    website: currentBrand().website,
    abn: currentBrand().abn,
    licence: "",
    area: "",
    reviewUrl: "",
    reviewText: "Happy with our service? Leave us a Google review",
    facebookUrl: "",
    instagramUrl: "",
    disclaimer: "",
    colour: currentBrand().colour
  };
}

const LIMITS = { name: 80, tagline: 120, phone: 30, email: 120, website: 120, abn: 30, licence: 120, area: 160, reviewUrl: 400, reviewText: 120, facebookUrl: 400, instagramUrl: 400, disclaimer: 600, colour: 7 };

/** Cleans the business part sent from Settings. Throws a message for anything that would break the email. */
export function cleanBusinessSignature(env, b) {
  const d = defaultBusinessSignature(env), out = { on: b.on !== false, logo: b.logo !== false };
  for (const k of Object.keys(LIMITS)) {
    const v = b[k] === undefined ? d[k] : String(b[k] ?? "").trim();
    if (v.length > LIMITS[k]) throw new Error("That " + k + " is too long (" + LIMITS[k] + " characters at most).");
    out[k] = v;
  }
  if (!out.name) throw new Error("The business name can't be empty.");
  if (!/^#[0-9a-f]{6}$/i.test(out.colour)) throw new Error("The colour should look like #159447.");
  for (const k of ["reviewUrl", "facebookUrl", "instagramUrl"]) if (out[k] && !/^https:\/\/[^\s<>"]+$/i.test(out[k])) throw new Error("Links must start with https:// (check the " + k.replace("Url", "") + " link).");
  if (out.website && !/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/[^\s<>"]*)?$/i.test(out.website)) throw new Error("The website doesn't look right (e.g. boomapests.com.au).");
  if (out.email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(out.email)) throw new Error("The business email doesn't look right.");
  return out;
}

export async function loadBusinessSignature(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(KEY).first().catch(() => null);
  let saved = {};
  try { saved = row ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  return { ...defaultBusinessSignature(env), ...saved };
}

export async function saveBusinessSignature(env, b) {
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(KEY, JSON.stringify(b)).run();
}

/** The person's part: from the users table (title, mobile, licence numbers). */
export function personFromUser(u) {
  if (!u) return null;
  return { on: u.sig_on === undefined || u.sig_on === null ? true : !!Number(u.sig_on), name: u.name || "", title: u.sig_title || "", mobile: u.sig_mobile || u.phone || "",
    licence: Number(u.sig_show_licence ?? 1) ? (u.licence_numbers || "") : "" };
}

export async function loadPerson(env, userId) {
  if (!userId) return null;
  const u = await env.DB.prepare("SELECT id, name, phone, licence_numbers, sig_title, sig_mobile, sig_show_licence, sig_on FROM users WHERE id = ?").bind(userId).first().catch(() => null);
  return personFromUser(u);
}

export async function appOrigin(env) {
  if (env.PUBLIC_BASE_URL) return String(env.PUBLIC_BASE_URL).replace(/\/$/, "");
  if (env.REQUEST_ORIGIN) return env.REQUEST_ORIGIN;
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'app_origin'").first().catch(() => null);
  return row?.value || "";
}

const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const tel = (p) => "tel:" + String(p).replace(/[^\d+]/g, "");
const site = (w) => (/^https?:\/\//i.test(w) ? w : "https://" + w);
const siteLabel = (w) => String(w).replace(/^https?:\/\//i, "").replace(/\/$/, "");

/**
 * The signature block (email-safe: tables, inline styles, no data: images – Gmail blocks those).
 * person may be null (business footer only).
 */
export function signatureHtml(biz, person, origin) {
  const c = biz.colour || currentBrand().colour, font = "font-family:Arial,Helvetica,sans-serif;";
  const link = (href, text) => `<a href="${e(href)}" style="color:${c};text-decoration:none">${e(text)}</a>`;
  let top = "";
  if (person && person.on && person.name) {
    top = `<tr><td style="${font}padding:0 0 10px;font-size:13px;line-height:1.5;color:#1f2933">` +
      `<strong style="font-size:15px;color:#111827">${e(person.name)}</strong>` +
      (person.title ? `<br><span style="color:${c};font-weight:bold">${e(person.title)}</span>` : "") +
      (person.mobile ? `<br>Mobile ${link(tel(person.mobile), person.mobile)}` : "") +
      (person.licence ? `<br><span style="color:#6b7280;font-size:12px">Licence ${e(person.licence)}</span>` : "") +
      `</td></tr>`;
  }
  const lines = [];
  if (biz.tagline) lines.push(`<span style="color:#9a7400">${e(biz.tagline)}</span>`);
  const contact = [biz.phone ? "P " + link(tel(biz.phone), biz.phone) : "", biz.website ? "W " + link(site(biz.website), siteLabel(biz.website)) : ""].filter(Boolean).join(" &nbsp;·&nbsp; ");
  if (contact) lines.push(contact);
  if (biz.email) lines.push("E " + link("mailto:" + biz.email, biz.email));
  const ids = [biz.abn ? "ABN " + e(biz.abn) : "", biz.licence ? "Licence " + e(biz.licence) : ""].filter(Boolean).join(" &nbsp;·&nbsp; ");
  if (ids) lines.push(`<span style="color:#6b7280">${ids}</span>`);
  if (biz.area) lines.push(`<span style="color:#6b7280">${e(biz.area)}</span>`);
  const social = [biz.reviewUrl ? `<a href="${e(biz.reviewUrl)}" style="color:${c};font-weight:bold;text-decoration:none">★ ${e(biz.reviewText || "Leave us a Google review")}</a>` : "",
    biz.facebookUrl ? link(biz.facebookUrl, "Facebook") : "", biz.instagramUrl ? link(biz.instagramUrl, "Instagram") : ""].filter(Boolean).join(" &nbsp;·&nbsp; ");
  if (social) lines.push(social);
  const logo = biz.logo && origin ? `<td style="padding:0 14px 0 0;vertical-align:middle"><img src="${e(origin)}/e/logo.png" width="130" alt="${e(biz.name)}" style="display:block;border:0;width:130px;height:auto"></td>` : "";
  const footer = `<tr><td style="border-top:3px solid ${c};padding:10px 0 0">` +
    `<table cellpadding="0" cellspacing="0" border="0" role="presentation"><tr>${logo}` +
    `<td style="${font}vertical-align:middle;font-size:12px;line-height:1.55;color:#1f2933;${logo ? "border-left:1px solid #e5e7eb;padding-left:14px" : ""}">` +
    `<strong style="font-size:13px;color:#111827">${e(biz.name)}</strong>` + (lines.length ? "<br>" + lines.join("<br>") : "") +
    `</td></tr></table></td></tr>`;
  const disc = biz.disclaimer ? `<tr><td style="${font}padding:10px 0 0;font-size:10px;line-height:1.4;color:#9ca3af;max-width:520px">${e(biz.disclaimer)}</td></tr>` : "";
  return `<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="${font}max-width:560px;margin-top:4px">${top}${footer}${disc}</table>`;
}

/** Replaces the email's closing "Kind regards, …" paragraph with "Kind regards," + the signature. */
export function withSignature(html, sig) {
  const body = String(html || "");
  if (!sig || body.includes(MARK)) return body;
  const closing = /<p>\s*(Kind regards|Regards|Thanks|Cheers),?(?:(?!<p>)[\s\S])*?<\/p>\s*$/i;
  const m = closing.exec(body);
  const signOff = m ? `<p>${e(m[1])},</p>` : "<p>Kind regards,</p>";
  return (m ? body.slice(0, m.index) : body) + MARK + signOff + sig;
}

/** Used by every email (ghl.sendConversationMessage). Never stops an email going out. */
export async function applySignature(env, html, sender) {
  try {
    const biz = await loadBusinessSignature(env);
    if (!biz.on) return html;
    const user = sender === undefined ? currentUser() : sender;
    const person = user ? await loadPerson(env, user.id) : null;
    return withSignature(html, signatureHtml(biz, person, await appOrigin(env)));
  } catch (err) {
    console.error("Email signature skipped", err);
    return html;
  }
}
