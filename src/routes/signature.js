/*
 * Email signature settings (update 50).
 * Everyone edits their own part (role, mobile, licence shown, on/off); admin/office edit the business footer.
 * Preview, "Send me a test" (to your own staff contact in HighLevel), and the HTML to copy into Gmail/Outlook/HighLevel.
 * Public: /e/logo.png – the logo for emails (mail apps can't sign in, and Gmail blocks embedded images).
 */
import { brandLogo } from "../lib/brand.js";
import { HttpError, json, readJson } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch, sendConversationMessage } from "../lib/ghl.js";
import { loadBusinessSignature, saveBusinessSignature, cleanBusinessSignature, personFromUser, loadPerson, signatureHtml, appOrigin } from "../lib/signature.js";

const str = (v, max) => String(v ?? "").trim().slice(0, max);

async function meRow(env, id) {
  return env.DB.prepare("SELECT id, name, email, phone, licence_numbers, ghl_contact_id, sig_title, sig_mobile, sig_show_licence, sig_on FROM users WHERE id = ?").bind(id).first();
}

function cleanPerson(b, row) {
  const title = str(b.title, 80), mobile = str(b.mobile, 30);
  if (mobile && !/^[+\d][\d\s()-]{5,}$/.test(mobile)) throw new HttpError(400, "The mobile number doesn't look right.");
  return { title, mobile, showLicence: b.showLicence !== false, on: b.on !== false, name: row.name, licence: row.licence_numbers || "" };
}
const personView = (p) => ({ on: p.on, name: p.name, title: p.title, mobile: p.mobile, licence: p.showLicence ? p.licence : "" });

export function registerPublicSignatureRoutes(router) {
  router.get("/e/logo.png", async ({ env, url }) => {
    const logo = await brandLogo(env, url.origin, { svgOk: false }); // update 65: the uploaded logo, else public/brand/logo.png
    // Update 69: no logo yet on a new business's copy – an invisible pixel (email apps don't show SVG text logos).
    if (!logo) return new Response(Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="), (c) => c.charCodeAt(0)), { headers: { "Content-Type": "image/png", "Cache-Control": "no-cache" } });
    return new Response(logo.body, { headers: { "Content-Type": logo.type, "Cache-Control": "public, max-age=3600" } });
  });
}

export function registerSignatureRoutes(router) {
  router.get("/api/signature", async ({ env, user }) => {
    const row = await meRow(env, user.id), biz = await loadBusinessSignature(env), origin = await appOrigin(env);
    const me = { title: row.sig_title || "", mobile: row.sig_mobile || row.phone || "", showLicence: !!Number(row.sig_show_licence ?? 1), on: !!Number(row.sig_on ?? 1), name: row.name, licence: row.licence_numbers || "" };
    return json({ success: true, business: biz, me, canEditBusiness: user.role !== "technician", linked: !!row.ghl_contact_id,
      html: signatureHtml(biz, personFromUser(row), origin) });
  });

  // Preview unsaved changes (nothing is stored).
  router.post("/api/signature/preview", async ({ env, user, request }) => {
    const b = await readJson(request), row = await meRow(env, user.id);
    let biz = await loadBusinessSignature(env);
    if (b.business && user.role !== "technician") { try { biz = cleanBusinessSignature(env, b.business); } catch (err) { throw new HttpError(400, err.message); } }
    const person = b.me ? personView(cleanPerson(b.me, row)) : personFromUser(row);
    return json({ success: true, html: signatureHtml(biz, person, await appOrigin(env)) });
  });

  router.put("/api/signature/me", async ({ env, user, request }) => {
    const row = await meRow(env, user.id), p = cleanPerson(await readJson(request), row);
    await env.DB.prepare("UPDATE users SET sig_title = ?, sig_mobile = ?, sig_show_licence = ?, sig_on = ? WHERE id = ?")
      .bind(p.title || null, p.mobile || null, p.showLicence ? 1 : 0, p.on ? 1 : 0, user.id).run();
    return json({ success: true });
  });

  router.put("/api/signature/business", async ({ env, user, request }) => {
    requireRole(user, "admin", "office");
    let biz;
    try { biz = cleanBusinessSignature(env, await readJson(request)); } catch (err) { throw new HttpError(400, err.message); }
    await saveBusinessSignature(env, biz);
    return json({ success: true, business: biz });
  });

  // Emails a sample to the person's own staff contact in HighLevel (made on first use, tagged booma-staff).
  router.post("/api/signature/test", async ({ env, user }) => {
    const row = await meRow(env, user.id);
    const contactId = await staffContactId(env, user.id);
    await sendConversationMessage(env, { contactId, type: "Email", subject: "Test: your Booma email signature",
      html: `<p>Hi ${String(row.name).split(" ")[0].replace(/[<>&"]/g, "")},</p><p>This is how your signature looks at the bottom of emails Booma sends for you (reports, quotes, invoices and more).</p><p>Kind regards,</p>` });
    return json({ success: true, sentTo: row.email });
  });
}


/** The signed-in person's own HighLevel contact (made on first use, tagged booma-staff) – for "Send me a test". */
export async function staffContactId(env, userId) {
  const row = await meRow(env, userId);
  if (row.ghl_contact_id) return row.ghl_contact_id;
  const [first, ...rest] = String(row.name).split(" ");
  const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, email: row.email, firstName: first, lastName: rest.join(" "), phone: row.phone || undefined, tags: ["booma-staff"], source: "Booma Operations (staff)" } });
  const contactId = r.contact?.id || r.id;
  if (!contactId) throw new HttpError(502, "HighLevel didn't return a contact for you.");
  await env.DB.prepare("UPDATE users SET ghl_contact_id = ? WHERE id = ?").bind(contactId, userId).run();
  return contactId;
}
