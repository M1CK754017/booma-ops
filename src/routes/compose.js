/*
 * Update 109: see a text or email exactly as the customer will before sending, and pictures in emails.
 *   POST /api/customers/:id/message/preview   {type, message, subject} → what would be sent (email with "Kind regards" + signature)
 *   POST /api/email-images                     raw JPEG/PNG/WebP/GIF (≤ 5 MB, already shrunk by the app) → { url }
 *   GET  /e/img/:name                          public: the picture, for the customer's email app (same /e/ path as the email logo)
 */
import { HttpError, json } from "../lib/http.js";
import { bodyHtml, smsParts } from "../lib/templates.js";
import { applySignature, appOrigin } from "../lib/signature.js";
import { businessFromEnv } from "./forms.js";
import { customerById, emailClosing } from "./contact.js";

const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const MAX_IMAGE = 5 * 1024 * 1024;
const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** A whole email page as the customer's email app would show it (preview only). */
export function emailPage(inner) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">` +
    `<style>body{margin:0;padding:18px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2933;background:#fff}img{max-width:100%}</style></head><body>${inner}</body></html>`;
}

export function registerComposeRoutes(router) {
  router.post("/api/customers/:id/message/preview", async ({ env, params, request, user }) => {
    const c = await customerById(env, params.id), b = await request.json().catch(() => ({})), biz = businessFromEnv(env);
    if (b.type === "sms") {
      const text = str(b.message, 1000);
      return json({ success: true, sms: { text, to: c.phone || "", from: biz.name, ...smsParts(text) } });
    }
    const html = await applySignature(env, bodyHtml(str(b.message, 8000), {}) + emailClosing(biz), user);
    return json({ success: true, email: { subject: str(b.subject, 200), to: c.email || "", from: biz.name, html, page: emailPage(html) } });
  });

  router.post("/api/email-images", async ({ env, request, user }) => {
    if (!user) throw new HttpError(401, "Sign in first.");
    const type = String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!TYPES[type]) throw new HttpError(400, "Choose a photo (JPEG, PNG, WebP or GIF).");
    const body = await request.arrayBuffer();
    if (!body.byteLength) throw new HttpError(400, "The picture was empty.");
    if (body.byteLength > MAX_IMAGE) throw new HttpError(400, "That picture is too big (the most is 5 MB).");
    const bytes = crypto.getRandomValues(new Uint8Array(15));
    const name = [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("") + "." + TYPES[type];
    await env.FILES.put("email-img/" + name, body, { httpMetadata: { contentType: type }, customMetadata: { by: String(user.id) } });
    return json({ success: true, url: (await appOrigin(env)) + "/e/img/" + name, name });
  });
}

export function registerPublicComposeRoutes(router) {
  router.get("/e/img/:name", async ({ env, params }) => {
    if (!/^[0-9a-f]{30}\.(jpg|png|webp|gif)$/.test(params.name)) return new Response("Not found", { status: 404 });
    const obj = await env.FILES.get("email-img/" + params.name);
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
  });
}
