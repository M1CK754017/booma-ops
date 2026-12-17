/*
 * Update 115: who has left a Google review, so they stop being asked.
 *  - HighLevel's "Review Received" workflow posts to /hooks/review/<key> (the key is made in Settings › Customer nurture › Reviews).
 *    HighLevel only gives the reviewer's name and rating, so Booma matches the name against customers asked in the last 60 days.
 *    A clear match: the customer is marked as reviewed and gets the review-left tag in HighLevel (the Four Touch workflow checks
 *    for it before each message). Unsure: it waits on Home as "Who left this review?".
 *  - A "Left a review" button on the customer page and in Nurture › Reviews does the same by hand.
 *  - Completing a job: "Send review request" starts unticked if the customer has reviewed or was asked in the last 12 months.
 */
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole, timingSafeEqual } from "../lib/auth.js";
import { ghlFetch } from "../lib/ghl.js";
import { addTags } from "../lib/pipeline.js";

export const REVIEW_LEFT_TAG = "review-left";
const WINDOW_DAYS = 60;
const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const words = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z\s'-]/g, " ").replace(/['-]/g, "").split(/\s+/).filter(Boolean);
const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "dr", "the"]);

async function hookKey(env, make) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'review_hook_key'").first();
  if (r && r.value && !make) return r.value;
  if (!make) return null;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const key = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('review_hook_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key).run();
  return key;
}

/** Pull the reviewer's name, rating and words out of whatever HighLevel sends (custom data or its own review object). */
export function readReviewPayload(b) {
  const flat = {};
  const walk = (o, depth) => { if (!o || typeof o !== "object" || depth > 3) return; for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object") walk(v, depth + 1); else { const nk = k.toLowerCase().replace(/[\s_-]/g, ""); if (!(nk in flat)) flat[nk] = v; } } };
  walk(b, 0);
  const pick = (...keys) => { for (const k of keys) if (flat[k] !== undefined && String(flat[k]).trim()) return String(flat[k]).trim(); return ""; };
  const reviewer = pick("reviewername", "reviewer", "reviewerdisplayname", "displayname", "authorname", "author", "fullname", "name");
  const ratingRaw = pick("rating", "starrating", "stars", "reviewrating");
  const word = { one: 1, two: 2, three: 3, four: 4, five: 5 }[ratingRaw.toLowerCase().replace(/[^a-z]/g, "")];
  const n = word || parseInt(ratingRaw, 10);
  return { reviewer: clip(reviewer, 120), rating: n >= 1 && n <= 5 ? n : null, body: clip(pick("reviewbody", "body", "comment", "reviewtext", "text", "review", "message"), 2000),
    source: clip(pick("source", "platform", "site"), 40) || "Google" };
}

/** Customers asked for a review recently (Booma text, or the HighLevel tag added at job completion). */
async function recentlyAsked(env, now = Date.now()) {
  const since = new Date(now - WINDOW_DAYS * 864e5).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT c.id, c.name, c.ghl_contact_id, c.contact_person FROM customers c
      WHERE c.review_asked_at >= ?
         OR EXISTS (SELECT 1 FROM job_records r WHERE r.contact_id = c.ghl_contact_id AND r.review_tagged = 1 AND r.completed_at >= ?)
      LIMIT 2000`).bind(since, since).all();
  return results.map((c) => ({ id: c.id, name: c.name, contactId: c.ghl_contact_id, person: c.contact_person || "" }));
}

/** How well a reviewer name fits a customer name: 3 full name, 2 first name + surname initial, 1 first name only, 0 no. */
export function nameScore(reviewer, name) {
  const r = words(reviewer).filter((w) => !HONORIFICS.has(w)), n = words(name).filter((w) => !HONORIFICS.has(w));
  if (!r.length || !n.length) return 0;
  if (r[0] !== n[0]) return 0;
  if (r.length === 1) return 1;
  const last = r[r.length - 1], nLast = n[n.length - 1];
  if (last === nLast || (n.length > 2 && n.slice(1).includes(last))) return 3;
  if (last.length === 1 && nLast.startsWith(last)) return 2;
  return 0;
}

/** The customer a review most likely came from, or the list to choose from. */
export function matchReviewer(reviewer, people) {
  const scored = people.map((p) => ({ p, s: Math.max(nameScore(reviewer, p.name), p.person ? nameScore(reviewer, p.person) : 0) })).filter((x) => x.s > 0);
  if (!scored.length) return { match: null, candidates: [] };
  const best = Math.max(...scored.map((x) => x.s)), top = scored.filter((x) => x.s === best);
  if (top.length === 1) return { match: top[0].p, candidates: [] };
  return { match: null, candidates: top.map((x) => ({ id: x.p.id, name: x.p.name })).slice(0, 8) };
}

/** Mark a customer as having left a review; tag them in HighLevel so the review workflow stops. */
export async function markReviewed(env, customerId, how) {
  const c = await env.DB.prepare("SELECT id, name, ghl_contact_id, review_left_at FROM customers WHERE id = ?").bind(customerId).first();
  if (!c) throw new HttpError(404, "Customer not found.");
  await env.DB.prepare("UPDATE customers SET review_left_at = COALESCE(review_left_at, ?), review_left_how = COALESCE(review_left_how, ?) WHERE id = ?").bind(nowIso(), how, c.id).run();
  let tagged = false, tagError = "";
  if (c.ghl_contact_id) {
    try { await addTags(env, c.ghl_contact_id, [REVIEW_LEFT_TAG]); tagged = true; }
    catch (e) { tagError = String(e?.message || e).slice(0, 200); }
  }
  return { customerId: c.id, name: c.name, tagged, tagError };
}

async function unmarkReviewed(env, customerId) {
  const c = await env.DB.prepare("SELECT id, ghl_contact_id FROM customers WHERE id = ?").bind(customerId).first();
  if (!c) throw new HttpError(404, "Customer not found.");
  await env.DB.prepare("UPDATE customers SET review_left_at = NULL, review_left_how = NULL WHERE id = ?").bind(c.id).run();
  if (c.ghl_contact_id) await ghlFetch(env, "/contacts/" + encodeURIComponent(c.ghl_contact_id) + "/tags", { method: "DELETE", body: { tags: [REVIEW_LEFT_TAG] } }).catch(() => {});
}

/** Whether a customer should be asked again: not if they've reviewed, or were asked in the last 12 months. */
export async function reviewAskState(env, { customerId, contactId }) {
  const c = customerId ? await env.DB.prepare("SELECT review_asked_at, review_left_at FROM customers WHERE id = ?").bind(customerId).first()
    : contactId ? await env.DB.prepare("SELECT review_asked_at, review_left_at FROM customers WHERE ghl_contact_id = ?").bind(contactId).first() : null;
  if (!c) return { ask: true, note: "" };
  if (c.review_left_at) return { ask: false, note: "Already left a review (" + c.review_left_at.slice(0, 10) + ")" };
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString();
  if (c.review_asked_at && c.review_asked_at >= yearAgo) return { ask: false, note: "Asked for a review on " + c.review_asked_at.slice(0, 10) };
  return { ask: true, note: "" };
}

export async function unmatchedReviewCount(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM review_events WHERE resolved_at IS NULL").first().catch(() => null);
  return r ? r.n : 0;
}

/** One review from HighLevel. Exported for tests. */
export async function receiveReview(env, body) {
  const p = readReviewPayload(body || {});
  if (!p.reviewer) throw new HttpError(400, "No reviewer name in the webhook. In HighLevel add custom data: reviewer_name, rating, review_body.");
  const id = newId("rev_"), at = nowIso();
  const { match, candidates } = matchReviewer(p.reviewer, await recentlyAsked(env));
  let result = { id, reviewer: p.reviewer, matched: null, unsure: candidates.length };
  if (match) {
    const m = await markReviewed(env, match.id, "auto");
    result.matched = m;
    await env.DB.prepare(`INSERT INTO review_events (id, reviewer, rating, body, source, received_at, customer_id, match_kind, resolved_at, resolved_by, raw)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'auto', ?, 'booma', ?)`).bind(id, p.reviewer, p.rating, p.body, p.source, at, match.id, at, clip(JSON.stringify(body), 4000)).run();
  } else {
    // Nobody we asked recently has that name: still show it, so a review from an older customer can be linked by hand.
    await env.DB.prepare(`INSERT INTO review_events (id, reviewer, rating, body, source, received_at, match_kind, candidates, raw)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, p.reviewer, p.rating, p.body, p.source, at, candidates.length ? null : "none", JSON.stringify(candidates), clip(JSON.stringify(body), 4000)).run();
  }
  return result;
}

export function registerPublicReviewRoutes(router) {
  router.post("/hooks/review/:key", async ({ env, request, params }) => {
    const key = await hookKey(env, false);
    if (!key || !timingSafeEqual(String(params.key || ""), key)) return json({ success: false, error: "Not found" }, 404);
    let body = {};
    try { body = await request.json(); } catch { try { body = Object.fromEntries(new URLSearchParams(await request.text())); } catch { body = {}; } }
    try { return json({ success: true, ...(await receiveReview(env, body)) }); }
    catch (e) { return json({ success: false, error: String(e?.message || e) }, e instanceof HttpError ? e.status : 500); }
  });
}

export function registerReviewRoutes(router) {
  // Settings: the webhook address to paste into HighLevel (admin only). ?new=1 makes a new key (the old address stops working).
  router.get("/api/reviews/hook", async ({ env, user, url }) => {
    requireRole(user, "admin");
    const key = await hookKey(env, false);
    const origin = env.PUBLIC_BASE_URL || url.origin;
    return json({ success: true, url: key ? origin.replace(/\/$/, "") + "/hooks/review/" + key : null, tag: REVIEW_LEFT_TAG });
  });
  router.post("/api/reviews/hook", async ({ env, user, url }) => {
    requireRole(user, "admin");
    const key = await hookKey(env, true);
    return json({ success: true, url: (env.PUBLIC_BASE_URL || url.origin).replace(/\/$/, "") + "/hooks/review/" + key, tag: REVIEW_LEFT_TAG });
  });

  // Reviews still to link to a customer (Home: "Who left this review?") and the latest ones received.
  router.get("/api/reviews/received", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare(
      `SELECT e.*, c.name AS customer_name FROM review_events e LEFT JOIN customers c ON c.id = e.customer_id ORDER BY (e.resolved_at IS NULL) DESC, e.received_at DESC LIMIT 60`).all();
    return json({ success: true, reviews: results.map((e) => ({ id: e.id, reviewer: e.reviewer, rating: e.rating, body: e.body || "", source: e.source || "", receivedAt: e.received_at,
      customerId: e.customer_id || null, customerName: e.customer_name || null, how: e.match_kind || null, open: !e.resolved_at,
      candidates: (() => { try { return JSON.parse(e.candidates || "[]"); } catch { return []; } })() })) });
  });
  // Link a received review to a customer (or say it isn't one of ours).
  router.post("/api/reviews/received/:id", async ({ env, user, params, request }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const e = await env.DB.prepare("SELECT * FROM review_events WHERE id = ?").bind(params.id).first();
    if (!e) throw new HttpError(404, "Review not found.");
    if (b.notCustomer) {
      await env.DB.prepare("UPDATE review_events SET match_kind = 'none', resolved_at = ?, resolved_by = ? WHERE id = ?").bind(nowIso(), user.id, e.id).run();
      return json({ success: true });
    }
    let customerId = clip(b.customerId, 80);
    if (!customerId && b.contactId) { // picked from the HighLevel search
      const c = await env.DB.prepare("SELECT id FROM customers WHERE ghl_contact_id = ?").bind(clip(b.contactId, 100)).first();
      if (!c) throw new HttpError(400, "That customer isn't in Booma yet. Open them once in Booma, then try again.");
      customerId = c.id;
    }
    if (!customerId) throw new HttpError(400, "Choose the customer who left this review.");
    const m = await markReviewed(env, customerId, "picked");
    await env.DB.prepare("UPDATE review_events SET customer_id = ?, match_kind = 'picked', resolved_at = ?, resolved_by = ? WHERE id = ?").bind(customerId, nowIso(), user.id, e.id).run();
    return json({ success: true, ...m });
  });

  // The button: this customer has (or hasn't) left a review.
  router.get("/api/customers/:id/review", async ({ env, params }) => {
    const c = await env.DB.prepare("SELECT review_asked_at, review_left_at, review_left_how FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    return json({ success: true, askedAt: c.review_asked_at || null, leftAt: c.review_left_at || null, how: c.review_left_how || null });
  });
  router.put("/api/customers/:id/review", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    if (b.left === false) { await unmarkReviewed(env, params.id); return json({ success: true, leftAt: null }); }
    const m = await markReviewed(env, params.id, "manual");
    return json({ success: true, ...m });
  });
}
