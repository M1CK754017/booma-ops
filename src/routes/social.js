/*
 * Social posts from job photos and videos (update 80).
 *
 * 1. Anyone takes photos/videos against a job (#/social/job/<appointment>). Photos are re-drawn in the phone's browser
 *    before upload, so GPS and camera details never leave the phone. A job can be marked "Don't post from this job",
 *    and the customer's OK to show faces is recorded (who, when, note).
 * 2. An admin opens the photo/video (#/social/m/<id>). Booma's AI (src/lib/ai.js, Cloudflare) looks for house numbers,
 *    street signs, number plates, faces and readable letters, suggests the best clips from a video, and writes a
 *    caption per platform using the suburb only (never the customer's name or street).
 * 3. Photos: the admin checks the blur boxes and saves a cleaned copy (blurred in the browser). Videos: Booma can't blur
 *    video, so clips avoid moments where something was found, and the admin confirms they've watched each clip.
 * 4. Admin approves each post and picks a time; Booma cuts the clip (Cloudflare Media Transformations, the MEDIA
 *    binding) and schedules it in HighLevel's Social Planner. Nothing is posted without an admin approving it.
 *
 * Media for HighLevel is served from short-lived signed links: /sm/<post>.<exp>.<sig>/<name>.
 */
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch, getContact } from "../lib/ghl.js";
import { currentBrand } from "../lib/brand.js";
import { detect, askImage, askJson, aiSettings, aiUsedThisMonth, AI_DEFAULTS, retiredModels, TEXT_MODEL_CHOICES, gatewayProblem } from "../lib/ai.js";
import { suburbFrom, serviceFromTitle, captionProblems, PLATFORMS, PHOTO_PLATFORMS, VIDEO_PLATFORMS, postShape, hashtagCount } from "../lib/social.js";
import { runResearch, researchDue, researchShape, currentResearch, captionExtra, cleanCompetitor, RESEARCH_LIMITS } from "../lib/research.js";

const PHOTO_MAX = 12 * 1024 * 1024, VIDEO_MAX = 95 * 1024 * 1024, VIDEO_SECONDS_MAX = 600;
const PRIVACY_TARGETS = [["house number", "house number"], ["street sign", "street sign"], ["vehicle number plate", "number plate"], ["face", "face"], ["letter, envelope or document with writing", "letter or document"]];
const GHL_VERSION = "2021-07-28";
const ADMIN = ["admin"];

// ---------- settings ----------
const SOCIAL_DEFAULTS = {
  accounts: {},                 // platform → HighLevel Social Planner account id
  postAsUserId: "",             // HighLevel user the posts are made as (blank: the approving admin's linked user)
  times: ["08:30", "17:30"],    // suggested posting times (Brisbane)
  hashtags: "#brisbanepestcontrol #pestcontrol",
  youtubePrivacy: "public",
  tiktokPrivacy: "PUBLIC_TO_EVERYONE",
  gbpAction: "call",
  // update 81: weekly research
  researchOn: true,             // Monday 5am (Brisbane)
  researchArea: "Brisbane",     // the area search phrases are about
  competitors: [],              // [{ name, url }] – up to 5 local competitors' websites
  searchSuggest: true,          // read Google's search suggestions (unofficial; can stop working)
  ...AI_DEFAULTS
};
export async function socialSettings(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'social'").first().catch(() => null);
  let s = {}; try { s = row ? JSON.parse(row.value) : {}; } catch { s = {}; }
  return { ...SOCIAL_DEFAULTS, ...s, accounts: { ...(s.accounts || {}) }, competitors: Array.isArray(s.competitors) ? s.competitors : [] };
}
async function saveSocialSettings(env, s) {
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('social', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(s)).run();
}

// ---------- the job ----------
async function jobInfo(env, apptId, hint = {}) {
  let ap = null;
  try { const a = await ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(apptId), { version: "2021-04-15" }); ap = a.appointment || a.event || a; } catch { ap = null; }
  const contactId = (ap && ap.contactId) || hint.contactId || null;
  const rec = await env.DB.prepare("SELECT * FROM job_records WHERE appointment_id = ?").bind(apptId).first().catch(() => null);
  const cust = contactId ? await env.DB.prepare("SELECT id, name, address FROM customers WHERE ghl_contact_id = ?").bind(contactId).first().catch(() => null) : null;
  // A customer only in HighLevel: its name and address still have to be kept out of posts.
  const contact = !cust && contactId ? await getContact(env, contactId).catch(() => null) : null;
  const address = (ap && ap.address) || hint.address || (cust && cust.address) || (contact && contact.address) || "";
  const title = (ap && ap.title) || hint.title || (rec && rec.title) || "";
  const date = String((ap && ap.startTime) || hint.date || (rec && rec.job_date) || "").slice(0, 10);
  if (!ap && !rec && !hint.title) throw new HttpError(404, "That job wasn't found.");
  return {
    apptId, contactId, customerId: cust ? cust.id : null, customerName: cust ? cust.name : (contact && contact.name !== "Unnamed Customer" ? contact.name : hint.customerName || ""), address, title, date,
    suburb: suburbFrom(address) || suburbFrom(cust && cust.address) || (contact && contact.suburb ? suburbFrom(contact.suburb + " QLD") : ""), service: (rec && rec.service_type) || serviceFromTitle(title),
    optOut: Boolean(rec && rec.social_opt_out), facesOk: rec && rec.faces_ok_at ? { by: rec.faces_ok_by, at: rec.faces_ok_at, note: rec.faces_ok_note || "" } : null
  };
}
async function ensureJobRecord(env, apptId, contactId) {
  await env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id) VALUES (?, ?)").bind(apptId, contactId || null).run();
}
async function reportFacts(env, apptId) {
  const r = await env.DB.prepare("SELECT data FROM form_submissions WHERE appointment_id = ? AND status = 'submitted' ORDER BY submitted_at DESC LIMIT 1").bind(apptId).first().catch(() => null);
  if (!r) return {};
  let d = {}; try { d = JSON.parse(r.data || "{}"); } catch { d = {}; }
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);
  return { pests: list(d.targetPests).slice(0, 6), services: list(d.serviceType).slice(0, 4) };
}

// ---------- shapes ----------
function mediaShape(m, posts = []) {
  let privacy = []; try { privacy = JSON.parse(m.privacy_json || "[]"); } catch { privacy = []; }
  return {
    id: m.id, jobId: m.appointment_id, kind: m.kind, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height, duration: m.duration_s,
    suburb: m.suburb || "", service: m.service || "", note: m.note || "", outline: m.outline || m.note || "", privacyStatus: m.privacy_status, privacy, status: m.status,
    hasClean: Boolean(m.clean_key), uploadedBy: m.uploader || "", createdAt: m.created_at,
    posts: posts.map(postShape2)
  };
}
function postShape2(p) {
  return { id: p.id, mediaId: p.media_id, platform: p.platform, platformName: PLATFORMS[p.platform]?.name || p.platform, format: p.format, aspect: p.aspect,
    clipStart: p.clip_start, clipLength: p.clip_length, caption: p.caption, title: p.title || "", status: p.status, scheduleAt: p.schedule_at,
    error: p.error || "", ghlPostId: p.ghl_post_id || "", hasFile: Boolean(p.file_key), approvedAt: p.approved_at,
    outline: p.outline || "", canUndo: p.prev_caption != null, writtenBy: p.written_by || "ai" }; // update 85
}
async function loadMedia(env, id) {
  const m = await env.DB.prepare("SELECT m.*, u.name AS uploader FROM social_media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.id = ?").bind(id).first();
  if (!m) throw new HttpError(404, "That photo or video wasn't found.");
  return m;
}
const postsFor = async (env, mediaId) => (await env.DB.prepare("SELECT * FROM social_posts WHERE media_id = ? ORDER BY clip_start, platform").bind(mediaId).all()).results;

// ---------- analysis: privacy check, clip choice, captions ----------
async function r2Bytes(env, key) { const o = await env.FILES.get(key); if (!o) throw new HttpError(404, "The file is missing."); return new Uint8Array(await o.arrayBuffer()); }

async function videoFrame(env, key, t, width = 720) {
  if (!env.MEDIA || typeof env.MEDIA.input !== "function") throw new HttpError(501, "Cloudflare video tools aren't switched on for Booma yet (the MEDIA binding in wrangler.toml).");
  const obj = await env.FILES.get(key);
  if (!obj) throw new HttpError(404, "The video file is missing.");
  const res = await env.MEDIA.input(obj.body).transform({ width }).output({ mode: "frame", time: `${Math.max(0, Math.floor(t))}s`, format: "jpg" }).response();
  return new Uint8Array(await res.arrayBuffer());
}

const CAPTION_SYSTEM = `You write social media posts for an Australian pest control business. Rules:
- Use Australian English. Friendly, practical, confident; no hype, no fear-mongering, no made-up claims or prices.
- Only mention the suburb given. NEVER mention a customer name, street, house number or anything that identifies the home or person.
- Say what was found or done and one useful tip for locals. End with a short call to action using the business name.
- Facebook: 2–4 short sentences. Instagram: 2–3 sentences then 8–15 relevant hashtags (local + pest). TikTok: one punchy line + 3–6 hashtags.
- YouTube Shorts: a title under 70 characters (include the pest and suburb) and a 1–2 sentence description ending with #Shorts.
- Google Business Profile: 2–3 sentences, plain text, no hashtags, mention the suburb and service for local search.
Reply with JSON only.`;

// Update 85: rewriting from the owner's outline – their facts only.
const REWRITE_SYSTEM = CAPTION_SYSTEM.replace("Reply with JSON only.", `- The owner's outline is the story of the post. Build every post around it, in the order that reads best for each platform.
- Use ONLY facts from the outline, the photo description and the details given. Never add product or chemical names, prices, guarantees, warranties, lab or government confirmation, numbers, dates or outcomes that aren't stated. If the outline says something was recommended, don't say it was done.
- You may add one general, well-known tip for locals that makes no claim about this job.
- Open with a strong first line (a hook) that makes locals stop scrolling, without exaggerating.
Reply with JSON only.`);
const TONES = { friendly: "friendly and helpful", expert: "expert and reassuring – explain briefly why it matters", urgent: "a clear heads-up for locals, still calm and factual", light: "light and a bit playful, still professional" };

function captionPrompt(biz, m, facts, scene, platforms, extra = "") {
  return `Business: ${biz.name} (phone ${biz.phone || "n/a"}, website ${biz.website || "n/a"}).
Suburb: ${m.suburb || "Brisbane"}. Service: ${m.service || "Pest control"}.
${facts.pests?.length ? "Pests on the report: " + facts.pests.join(", ") + ".\n" : ""}${m.outline ? "What this post is about (the owner's outline – build the post around it, add no facts beyond it): " + m.outline + "\n" : m.note ? "Technician's note: " + m.note + "\n" : ""}What the ${m.kind} shows: ${scene || "a pest control job"}.
Always-include hashtags (Instagram/TikTok): ${biz.hashtags}.
${extra}
Write posts for: ${platforms.join(", ")}.
JSON shape: {"facebook":{"caption":""},"instagram":{"caption":""},"tiktok":{"caption":""},"youtube":{"title":"","caption":""},"gbp":{"caption":""}} (only the platforms asked for).`;
}

function fallbackCaptions(biz, m, facts) {
  const what = (facts.pests && facts.pests.length ? facts.pests.join(", ").toLowerCase() : (m.service || "pest control").toLowerCase());
  const where = m.suburb || "Brisbane";
  const base = `${m.service || "Pest control"} in ${where} today – ${what}. Seeing signs at your place? Call ${biz.name}${biz.phone ? " on " + biz.phone : ""}.`;
  const tags = `${biz.hashtags} #${where.replace(/\s+/g, "").toLowerCase()}`;
  return { facebook: { caption: base }, instagram: { caption: base + "\n\n" + tags }, tiktok: { caption: `${m.service || "Pest control"} in ${where} ${tags}` },
    youtube: { title: `${m.service || "Pest control"} in ${where}`.slice(0, 90), caption: base + " #Shorts" }, gbp: { caption: base } };
}

function cleanCaption(platform, c, info, biz) {
  let caption = String(c?.caption || "").trim().slice(0, PLATFORMS[platform].captionMax);
  if (platform === "gbp") caption = caption.replace(/#[\p{L}\p{N}_]+/gu, "").replace(/\s{2,}/g, " ").trim();
  if (platform === "instagram" && hashtagCount(caption) > 30) { let n = 0; caption = caption.replace(/#[\p{L}\p{N}_]+/gu, (h) => (++n > 30 ? "" : h)).trim(); }
  const title = platform === "youtube" ? String(c?.title || "").trim().slice(0, 100) : null;
  const probs = captionProblems(caption + " " + (title || ""), info, biz.phone);
  return { caption, title, probs };
}

/** Run the AI check and make the draft posts. Safe to run again (replaces the drafts). */
export async function analyseMedia(env, id, { userId = null } = {}) {
  const m = await loadMedia(env, id);
  if (m.status === "rejected") throw new HttpError(400, "That photo or video was rejected.");
  const info = await jobInfo(env, m.appointment_id).catch(() => ({ customerName: "", address: "", suburb: m.suburb }));
  const facts = await reportFacts(env, m.appointment_id);
  const s = await socialSettings(env);
  const b = currentBrand();
  const biz = { name: b.name, phone: b.phone, website: b.website, hashtags: s.hashtags };
  const faces = Boolean(info.facesOk);
  let privacy = [], privacyStatus = "clear", scene = "", clips = [];
  let aiError = "";
  try {
    if (m.kind === "photo") {
      const bytes = await r2Bytes(env, m.original_key);
      for (const [target, label] of PRIVACY_TARGETS) {
        for (const box of await detect(env, bytes, target, { width: m.width || 1, height: m.height || 1 })) privacy.push({ label, box, blur: !(label === "face" && faces) });
      }
      scene = await askImage(env, bytes, "In one short sentence, what pest-control work or pest problem does this photo show? Don't describe people or say where it is.", { purpose: "captions" }).catch(() => "");
    } else {
      const dur = Math.min(VIDEO_SECONDS_MAX, m.duration_s || 30);
      const step = Math.max(2, dur / 12);
      const timeline = [];
      for (let t = 0; t < dur; t += step) {
        const frame = await videoFrame(env, m.original_key, t);
        const ans = await askImage(env, frame, 'Reply with JSON only: {"scene":"one short sentence about the pest-control work shown","found":[]} where found lists any of: "house number","street sign","number plate","face","letter or document" that can be read or recognised in this frame.');
        let parsed = null; try { parsed = JSON.parse(ans.replace(/^[^{]*/, "").replace(/[^}]*$/, "")); } catch { parsed = null; }
        const found = Array.isArray(parsed?.found) ? parsed.found.map(String).filter((f) => !(f === "face" && faces)) : (/house number|street sign|plate|letter|document|face/i.test(ans) ? ["something identifying"] : []);
        timeline.push({ t: Math.round(t * 10) / 10, scene: String(parsed?.scene || ans).slice(0, 160), found });
        for (const f of found) privacy.push({ label: f, t: Math.round(t * 10) / 10 });
      }
      scene = timeline.map((x) => x.scene).filter(Boolean).slice(0, 4).join(" ");
      const flagged = timeline.filter((x) => x.found.length).map((x) => x.t);
      const pick = await askJson(env, "You choose short social media clips from a pest-control job video. Reply with JSON only.",
        `Video length: ${Math.round(dur)} s. Frames (seconds: description): ${timeline.map((x) => `${x.t}s: ${x.scene}${x.found.length ? " [AVOID: " + x.found.join(", ") + "]" : ""}`).join(" | ")}
Choose 1 to 3 clips that each make sense on their own: start (s) and length (s, 6–45, inside the video), avoiding any second within 2 s of an [AVOID] frame. Prefer the most interesting moments (pests, damage, treatment). JSON: {"clips":[{"start":0,"length":15,"why":""}]}`, { purpose: "clips", maxTokens: 500 }).catch(() => null);
      clips = sanitizeClips(pick?.clips, dur, flagged);
      if (!clips.length) clips = fallbackClips(dur, flagged);
    }
    privacyStatus = privacy.length ? "found" : "clear";
  } catch (err) {
    aiError = err.message || String(err);
    privacyStatus = "failed";
    if (m.kind === "video") clips = fallbackClips(Math.min(VIDEO_SECONDS_MAX, m.duration_s || 30), []);
  }

  const platforms = m.kind === "photo" ? PHOTO_PLATFORMS : VIDEO_PLATFORMS;
  let captions = null;
  if (!aiError) captions = await askJson(env, CAPTION_SYSTEM, captionPrompt(biz, m, facts, scene, platforms, captionExtra(await currentResearch(env).catch(() => null))), { purpose: "captions" }).catch(() => null);
  const fb = fallbackCaptions(biz, m, facts);
  await env.DB.prepare("DELETE FROM social_posts WHERE media_id = ? AND status = 'draft'").bind(id).run();
  const now = nowIso();
  const stmts = [];
  const clipList = m.kind === "photo" ? [null] : clips;
  for (const clip of clipList) for (const p of platforms) {
    const c = cleanCaption(p, (captions && captions[p]) || fb[p], info, biz);
    const use = c.probs.length ? cleanCaption(p, fb[p], info, biz) : c; // the AI wrote something private: use the plain wording
    const shape = postShape(m.kind, p);
    const fileKey = m.kind === "photo" && m.clean_key ? (p === "instagram" ? m.clean_key.replace(/\.jpg$/, "-4x5.jpg") : m.clean_key) : null;
    stmts.push(env.DB.prepare("INSERT INTO social_posts (id, media_id, platform, format, clip_start, clip_length, aspect, file_key, file_mime, caption, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)")
      .bind(newId("sp_"), id, p, shape.format, clip ? clip.start : null, clip ? clip.length : null, shape.aspect, fileKey, fileKey ? "image/jpeg" : null, use.caption, use.title, now, now));
  }
  if (stmts.length) await env.DB.batch(stmts);
  await env.DB.prepare("UPDATE social_media SET privacy_status = ?, privacy_json = ?, scene = ?, status = CASE WHEN status = 'new' THEN 'ready' ELSE status END WHERE id = ?")
    .bind(privacyStatus, JSON.stringify(privacy), scene ? String(scene).slice(0, 600) : null, id).run(); // update 85: scene kept for rewrites
  return { privacyStatus, found: privacy.length, clips: clips.length, aiError, usedAi: !aiError && Boolean(captions) };
}

export function sanitizeClips(list, dur, flagged = []) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    let start = Math.max(0, Math.round(Number(c.start) * 10) / 10), length = Math.round(Number(c.length) * 10) / 10;
    if (!Number.isFinite(start) || !Number.isFinite(length)) continue;
    length = Math.min(60, Math.max(3, length));
    if (start >= dur - 1) continue;
    if (start + length > dur) length = Math.max(3, Math.round((dur - start) * 10) / 10);
    if (flagged.some((t) => t >= start - 2 && t <= start + length + 2)) continue;
    if (out.some((o) => start < o.start + o.length && o.start < start + length)) continue;
    out.push({ start, length });
    if (out.length === 3) break;
  }
  return out;
}
export function fallbackClips(dur, flagged = []) {
  // the longest stretch at least 2 s away from anything found, up to 30 s
  const bad = flagged.map((t) => [Math.max(0, t - 2), Math.min(dur, t + 2)]).sort((x, y) => x[0] - y[0]);
  let from = 0, best = null;
  for (const [a, z] of [...bad, [dur, dur]]) {
    if (a - from > (best ? best.z - best.a : 0)) best = { a: from, z: a };
    from = Math.max(from, z);
  }
  if (!best || best.z - best.a < 3) return [];
  return [{ start: Math.round(best.a * 10) / 10, length: Math.min(30, Math.round((best.z - best.a) * 10) / 10) }];
}

// ---------- files for posts ----------
async function makePostFile(env, m, p) {
  if (p.file_key) return p.file_key;
  if (m.kind === "photo") throw new HttpError(400, "Save the checked (blurred) photo first.");
  if (!env.MEDIA || typeof env.MEDIA.input !== "function") throw new HttpError(501, "Cloudflare video tools aren't switched on for Booma yet (the MEDIA binding in wrangler.toml).");
  const obj = await env.FILES.get(m.original_key);
  if (!obj) throw new HttpError(404, "The video file is missing.");
  let key, mime, res;
  if (p.platform === "gbp") {
    key = `social/${m.id}/still-${p.clip_start}.jpg`; mime = "image/jpeg";
    res = await env.MEDIA.input(obj.body).transform({ width: 1200, height: 900, fit: "cover" }).output({ mode: "frame", time: `${Math.floor((p.clip_start || 0) + 1)}s`, format: "jpg" }).response();
  } else {
    key = `social/${m.id}/clip-${p.clip_start}-${p.clip_length}.mp4`; mime = "video/mp4";
    const have = env.FILES.head ? await env.FILES.head(key).catch(() => null) : null;
    if (!have) res = await env.MEDIA.input(obj.body).transform({ width: 1080, height: 1920, fit: "cover" }).output({ mode: "video", time: `${p.clip_start || 0}s`, duration: `${p.clip_length || 15}s` }).response();
  }
  if (res) {
    if (!res.ok && res.status && res.status >= 400) throw new HttpError(502, "Cloudflare couldn't cut the video. If it's an iPhone video, set Settings › Camera › Formats to \"Most Compatible\" and film it again.");
    await env.FILES.put(key, await res.arrayBuffer(), { httpMetadata: { contentType: mime } });
  }
  await env.DB.prepare("UPDATE social_posts SET file_key = ?, file_mime = ? WHERE id = ?").bind(key, mime, p.id).run();
  return key;
}

async function hmacHex(secret, value) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(value)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function secret(env) { if (!env.SESSION_SECRET) throw new HttpError(500, "SESSION_SECRET isn't set."); return env.SESSION_SECRET; }
export async function signedMediaUrl(env, origin, p, scheduleAt) {
  const exp = Math.floor(Date.parse(scheduleAt) / 1000) + 14 * 86400;
  const tok = `${p.id}.${exp}.${(await hmacHex(secret(env), `socialmedia:${p.id}.${exp}`)).slice(0, 32)}`;
  const ext = String(p.file_mime || "").includes("video") ? "mp4" : "jpg";
  return `${origin}/sm/${tok}/${(currentBrand().shortName || "post").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}-${p.platform}.${ext}`;
}

// ---------- HighLevel ----------
async function ghlAccounts(env) {
  const r = await ghlFetch(env, `/social-media-posting/${encodeURIComponent(env.GHL_LOCATION_ID)}/accounts`, { version: GHL_VERSION });
  const list = r?.results?.accounts || r?.accounts || [];
  return list.map((a) => ({ id: a.id || a._id, name: a.name || a.meta?.name || "", platform: String(a.platform || "").toLowerCase(), type: a.type || "", expired: Boolean(a.isExpired || a.expired) }));
}
// Update 86: HighLevel account ids are often longer than 64 characters (oauthId_locationId_pageId_page). Before update 86 Booma
// saved only the first 64, so Facebook/YouTube/TikTok came back as "not posting". Put back any cut-short id that matches one account.
export function repairAccountIds(saved, accounts) {
  const out = { ...saved }; let changed = false;
  for (const [plat, id] of Object.entries(saved || {})) {
    if (!id || accounts.some((a) => a.id === id)) continue;
    const hits = accounts.filter((a) => id.length >= 40 && String(a.id).startsWith(id));
    if (hits.length === 1) { out[plat] = hits[0].id; changed = true; }
  }
  return { accounts: out, changed };
}
async function repairSavedAccounts(env, s, list) {
  const fixed = repairAccountIds(s.accounts, list);
  if (fixed.changed) { s.accounts = fixed.accounts; await saveSocialSettings(env, s); }
  return s;
}
const PLATFORM_OF = (p) => (/google|gmb|gbp/.test(p) ? "gbp" : /youtube/.test(p) ? "youtube" : /tiktok/.test(p) ? "tiktok" : /instagram/.test(p) ? "instagram" : /facebook/.test(p) ? "facebook" : p);

function ghlBody(p, m, s, url, scheduleAt, userId) {
  const body = { type: p.platform === "gbp" || m.kind === "photo" ? "post" : "reel", accountIds: [s.accounts[p.platform]], summary: p.caption, status: "scheduled", scheduleDate: new Date(scheduleAt).toISOString(),
    media: [{ url, type: String(p.file_mime || "image/jpeg") }] };
  if (userId) body.userId = userId;
  if (p.platform === "instagram") body.instagramPostDetails = { type: m.kind === "photo" ? "post" : "reel", ...(m.kind === "video" ? { showOnFeed: true } : {}) };
  if (p.platform === "youtube") body.youtubePostDetails = { type: "short", title: p.title || p.caption.slice(0, 90), privacyLevel: s.youtubePrivacy || "public" };
  if (p.platform === "tiktok") body.tiktokPostDetails = { privacyLevel: s.tiktokPrivacy || "PUBLIC_TO_EVERYONE", enableComment: true, enableDuet: false, enableStitch: false, videoDisclosure: false };
  if (p.platform === "gbp") {
    const site = currentBrand().website ? "https://" + String(currentBrand().website).replace(/^https?:\/\//, "") : "";
    body.gmbPostDetails = s.gbpAction === "learn_more" && site ? { gmbEventType: "STANDARD", actionType: "learn_more", url: site } : { gmbEventType: "STANDARD", actionType: "call" };
  }
  if (p.platform === "facebook" && m.kind === "video") body.facebookPostDetails = { type: "reel" };
  return body;
}

// ---------- routes ----------
export function registerSocialRoutes(router) {
  // The job page: its photos/videos, "don't post", customer's OK to show faces.
  router.get("/api/social/job/:id", async ({ env, params, url }) => {
    const info = await jobInfo(env, params.id, { contactId: url.searchParams.get("c"), title: url.searchParams.get("t"), address: url.searchParams.get("a"), date: url.searchParams.get("d") });
    const { results } = await env.DB.prepare("SELECT m.*, u.name AS uploader FROM social_media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.appointment_id = ? ORDER BY m.created_at DESC").bind(params.id).all();
    const posts = (await env.DB.prepare("SELECT * FROM social_posts WHERE media_id IN (SELECT id FROM social_media WHERE appointment_id = ?)").bind(params.id).all()).results;
    const rs = await currentResearch(env).catch(() => null); // update 81: "worth filming this week"
    return json({ success: true, job: { id: params.id, suburb: info.suburb, title: info.title, date: info.date, service: info.service, optOut: info.optOut, facesOk: info.facesOk },
      media: results.map((m) => mediaShape(m, posts.filter((p) => p.media_id === m.id))), filmThisWeek: rs && Array.isArray(rs.result.film) ? rs.result.film : [] });
  });

  router.put("/api/social/job/:id/settings", async ({ env, params, request, user }) => {
    const b = await readJson(request);
    const info = await jobInfo(env, params.id, { contactId: b.contactId, title: b.title, address: b.address });
    await ensureJobRecord(env, params.id, info.contactId);
    if (typeof b.optOut === "boolean") {
      await env.DB.prepare("UPDATE job_records SET social_opt_out = ? WHERE appointment_id = ?").bind(b.optOut ? 1 : 0, params.id).run();
      if (b.optOut) await env.DB.prepare("UPDATE social_posts SET status = 'cancelled', updated_at = ? WHERE status = 'draft' AND media_id IN (SELECT id FROM social_media WHERE appointment_id = ?)").bind(nowIso(), params.id).run();
    }
    if (b.facesOk === true) {
      const note = typeof b.facesNote === "string" ? b.facesNote.trim().slice(0, 200) : "";
      if (note.length < 3) throw new HttpError(400, "Say how the customer agreed (e.g. \"Asked on site, Jo said yes\").");
      await env.DB.prepare("UPDATE job_records SET faces_ok_by = ?, faces_ok_at = ?, faces_ok_note = ? WHERE appointment_id = ?").bind(user.name || user.id, nowIso(), note, params.id).run();
    } else if (b.facesOk === false) {
      await env.DB.prepare("UPDATE job_records SET faces_ok_by = NULL, faces_ok_at = NULL, faces_ok_note = NULL WHERE appointment_id = ?").bind(params.id).run();
    }
    return json({ success: true });
  });

  // Upload one photo (already re-drawn as JPEG in the browser) or video (MP4/MOV) to the job.
  router.post("/api/social/job/:id/media", async ({ env, params, request, user, url }) => {
    const kind = url.searchParams.get("kind");
    if (!["photo", "video"].includes(kind)) throw new HttpError(400, "Say whether it's a photo or a video.");
    const mime = String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (kind === "photo" && mime !== "image/jpeg") throw new HttpError(400, "Photos must be sent as JPEG.");
    if (kind === "video" && !["video/mp4", "video/quicktime"].includes(mime)) throw new HttpError(400, "Videos must be MP4 or MOV.");
    const info = await jobInfo(env, params.id, { contactId: url.searchParams.get("c"), title: url.searchParams.get("t"), address: url.searchParams.get("a"), date: url.searchParams.get("d") });
    if (info.optOut) throw new HttpError(409, "This job is marked \"Don't post from this job\".");
    const buf = new Uint8Array(await request.arrayBuffer());
    if (!buf.length) throw new HttpError(400, "The file was empty.");
    if (buf.length > (kind === "photo" ? PHOTO_MAX : VIDEO_MAX)) throw new HttpError(413, kind === "photo" ? "That photo is too big." : "That video is over 95 MB. Film at 1080p (Settings › Camera › Record Video) or trim it, then try again.");
    const dur = Number(url.searchParams.get("dur")) || null;
    if (kind === "video" && dur && dur > VIDEO_SECONDS_MAX) throw new HttpError(413, "Videos can be up to 10 minutes long.");
    const id = newId("smd_"), ext = kind === "photo" ? "jpg" : mime === "video/quicktime" ? "mov" : "mp4";
    const key = `social/${id}/original.${ext}`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: mime } });
    await ensureJobRecord(env, params.id, info.contactId);
    const note = (url.searchParams.get("note") || "").trim().slice(0, 300);
    await env.DB.prepare("INSERT INTO social_media (id, appointment_id, customer_id, kind, original_key, mime, bytes, width, height, duration_s, suburb, service, note, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, params.id, info.customerId, kind, key, mime, buf.length, Number(url.searchParams.get("w")) || null, Number(url.searchParams.get("h")) || null, dur, info.suburb || null, info.service || null, note || null, user.id).run();
    return json({ success: true, id });
  });

  // A file, for previews in the app (signed in). Originals: admin or the person who took it.
  router.get("/api/social/media/:id/file", async ({ env, params, user, url }) => {
    const m = await loadMedia(env, params.id);
    if (user.role !== "admin" && m.uploaded_by !== user.id) throw new HttpError(403, "You don't have access to this.");
    const which = url.searchParams.get("v") || "original";
    let key = m.original_key;
    if (which === "clean") key = m.clean_key;
    if (which === "post") { const p = await env.DB.prepare("SELECT file_key FROM social_posts WHERE id = ? AND media_id = ?").bind(url.searchParams.get("post"), m.id).first(); key = p && p.file_key; }
    if (which === "frame") {
      const jpg = await videoFrame(env, m.original_key, Number(url.searchParams.get("t")) || 0, 480);
      return new Response(jpg, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } });
    }
    if (!key) throw new HttpError(404, "Not made yet.");
    const obj = await env.FILES.get(key);
    if (!obj) throw new HttpError(404, "The file is missing.");
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || m.mime, "Cache-Control": "private, max-age=3600" } });
  });

  // ---- admin ----
  router.get("/api/social", async ({ env, user }) => {
    requireRole(user, ...ADMIN);
    const media = (await env.DB.prepare("SELECT m.*, u.name AS uploader FROM social_media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.status IN ('new','ready') ORDER BY m.created_at DESC LIMIT 100").all()).results;
    const drafts = (await env.DB.prepare("SELECT media_id, COUNT(*) AS n FROM social_posts WHERE status = 'draft' GROUP BY media_id").all()).results;
    const posts = (await env.DB.prepare("SELECT p.*, m.kind, m.suburb FROM social_posts p JOIN social_media m ON m.id = p.media_id WHERE p.status IN ('scheduled','posted','failed') ORDER BY CASE p.status WHEN 'scheduled' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, p.schedule_at DESC LIMIT 150").all()).results;
    const s = await socialSettings(env);
    return json({ success: true,
      review: media.map((m) => ({ ...mediaShape(m), drafts: (drafts.find((d) => d.media_id === m.id) || {}).n || 0 })),
      posts: posts.map((p) => ({ ...postShape2(p), kind: p.kind, suburb: p.suburb })),
      setup: { accounts: Object.keys(s.accounts).filter((k) => s.accounts[k]), ai: Boolean(env.AI), media: Boolean(env.MEDIA), aiUsed: await aiUsedThisMonth(env), aiLimit: s.monthlyLimit },
      ideas: await ideasTeaser(env, s) });
  });

  // ---- update 81: weekly research → post ideas, search phrases, hashtags ----
  router.get("/api/social/research", async ({ env, url, user }) => {
    requireRole(user, ...ADMIN);
    const id = url.searchParams.get("id");
    const row = id ? await env.DB.prepare("SELECT * FROM social_research WHERE id = ?").bind(id).first()
      : await env.DB.prepare("SELECT * FROM social_research ORDER BY created_at DESC LIMIT 1").first();
    if (id && !row) throw new HttpError(404, "That week's research wasn't found.");
    const weeks = (await env.DB.prepare("SELECT id, week, status, reason, created_at FROM social_research ORDER BY created_at DESC LIMIT 30").all()).results
      .map((w) => ({ id: w.id, week: w.week, status: w.status, reason: w.reason, createdAt: w.created_at }));
    const s = await socialSettings(env);
    return json({ success: true, research: researchShape(row), weeks,
      setup: { on: s.researchOn !== false, area: s.researchArea, competitors: s.competitors.length, searchSuggest: s.searchSuggest !== false, ai: Boolean(env.AI) } });
  });
  router.post("/api/social/research/run", async ({ env, user }) => {
    requireRole(user, ...ADMIN);
    const last = await env.DB.prepare("SELECT created_at FROM social_research ORDER BY created_at DESC LIMIT 1").first();
    if (last && Date.now() - Date.parse(last.created_at) < 2 * 60e3) throw new HttpError(429, "Research ran a moment ago – give it a couple of minutes.");
    const r = await runResearch(env, await socialSettings(env), { reason: "manual", userId: user.id });
    return json({ success: true, research: r });
  });
  router.put("/api/social/research/:id/ideas/:n", async ({ env, params, request, user }) => {
    requireRole(user, ...ADMIN);
    const b = await readJson(request);
    const row = await env.DB.prepare("SELECT result_json FROM social_research WHERE id = ?").bind(params.id).first();
    if (!row) throw new HttpError(404, "That week's research wasn't found.");
    let r = {}; try { r = JSON.parse(row.result_json || "{}"); } catch { r = {}; }
    const n = Number(params.n);
    if (!Array.isArray(r.ideas) || !Number.isInteger(n) || !r.ideas[n]) throw new HttpError(404, "That idea wasn't found.");
    r.ideas[n].used = Boolean(b.used);
    await env.DB.prepare("UPDATE social_research SET result_json = ? WHERE id = ?").bind(JSON.stringify(r), params.id).run();
    return json({ success: true, idea: r.ideas[n] });
  });

  router.get("/api/social/media/:id", async ({ env, params, user }) => {
    requireRole(user, ...ADMIN);
    const m = await loadMedia(env, params.id);
    const info = await jobInfo(env, m.appointment_id).catch(() => null);
    const s = await socialSettings(env);
    return json({ success: true, media: mediaShape(m, await postsFor(env, m.id)),
      job: info ? { id: info.apptId, title: info.title, date: info.date, suburb: info.suburb, customerName: info.customerName, optOut: info.optOut, facesOk: info.facesOk } : null,
      accounts: s.accounts, times: s.times, limits: Object.fromEntries(Object.entries(PLATFORMS).map(([k, v]) => [k, v.captionMax])),
      ideas: ((await currentResearch(env).catch(() => null))?.result?.ideas || []).filter((i) => !i.used).slice(0, 8).map((i) => ({ title: i.title, hook: i.hook || "" })) }); // update 85
  });

  // ---- update 85: "What's this post about?" → the AI rewrites the draft posts from the owner's outline ----
  router.post("/api/social/media/:id/rewrite", async ({ env, params, request, user }) => {
    requireRole(user, ...ADMIN);
    const m = await loadMedia(env, params.id), b = await readJson(request);
    const outline = String(b.outline || "").replace(/\s+/g, " ").trim().slice(0, 1200);
    if (outline.length < 8) throw new HttpError(400, "Write a line or two about what the post should say.");
    const clip = b.clipStart == null || b.clipStart === "" ? null : Number(b.clipStart);
    let posts = (await postsFor(env, m.id)).filter((p) => p.status === "draft" || p.status === "failed" || p.status === "cancelled");
    if (clip !== null) posts = posts.filter((p) => Number(p.clip_start) === clip);
    if (b.platform) posts = posts.filter((p) => p.platform === b.platform);
    if (!posts.length) throw new HttpError(409, "There are no draft posts to rewrite – cancel a scheduled post first to change it.");
    if (clip === null && !b.platform) await env.DB.prepare("UPDATE social_media SET outline = ? WHERE id = ?").bind(outline, m.id).run();
    const info = await jobInfo(env, m.appointment_id).catch(() => ({ customerName: "", address: "", suburb: m.suburb }));
    const facts = await reportFacts(env, m.appointment_id), s = await socialSettings(env), br = currentBrand();
    const biz = { name: br.name, phone: br.phone, website: br.website, hashtags: s.hashtags };
    let scene = m.scene || "";
    if (!scene && m.kind === "photo") scene = await askImage(env, await r2Bytes(env, m.clean_key || m.original_key), "In one short sentence, what pest-control work or pest problem does this photo show? Don't describe people or say where it is.", { purpose: "captions" }).catch(() => "");
    const platforms = [...new Set(posts.map((p) => p.platform))];
    const tone = ["friendly", "expert", "urgent", "light"].includes(b.tone) ? b.tone : "friendly";
    const out = await askJson(env, REWRITE_SYSTEM, captionPrompt(biz, { ...m, outline }, facts, scene, platforms,
      `Tone: ${TONES[tone]}\n` + captionExtra(await currentResearch(env).catch(() => null))), { purpose: "captions", maxTokens: 1800 });
    if (!out) throw new HttpError(502, "The AI's answer couldn't be read – try again.");
    const updated = [], skipped = [], at = nowIso();
    for (const p of posts) {
      const c = cleanCaption(p.platform, out[p.platform], info, biz);
      if (!c.caption) { skipped.push({ platform: p.platform, why: "The AI didn't write one" }); continue; }
      if (c.probs.length) { skipped.push({ platform: p.platform, why: "It mentioned " + c.probs.join(", ") + " – not used" }); continue; }
      await env.DB.prepare("UPDATE social_posts SET prev_caption = caption, prev_title = title, caption = ?, title = ?, outline = ?, written_by = 'ai-outline', updated_at = ? WHERE id = ?")
        .bind(c.caption, p.platform === "youtube" ? c.title || p.title : p.title, outline, at, p.id).run();
      updated.push(p.id);
    }
    return json({ success: true, updated: updated.length, skipped, media: mediaShape(await loadMedia(env, m.id), await postsFor(env, m.id)) });
  });
  router.post("/api/social/posts/:id/undo", async ({ env, params, user }) => {
    requireRole(user, ...ADMIN);
    const p = await env.DB.prepare("SELECT * FROM social_posts WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That post wasn't found.");
    if (p.status === "scheduled" || p.status === "posted") throw new HttpError(409, "It's already scheduled – cancel it first.");
    if (p.prev_caption == null) throw new HttpError(409, "There's nothing to undo.");
    await env.DB.prepare("UPDATE social_posts SET caption = prev_caption, title = prev_title, prev_caption = caption, prev_title = title, updated_at = ? WHERE id = ?").bind(nowIso(), p.id).run();
    return json({ success: true });
  });

  router.post("/api/social/media/:id/analyse", async ({ env, params, user }) => {
    requireRole(user, ...ADMIN);
    return json({ success: true, ...(await analyseMedia(env, params.id, { userId: user.id })) });
  });

  // Photos: the admin's blur choices and the cleaned copy (blurred and re-drawn in the browser; ?variant=4x5 for Instagram).
  router.put("/api/social/media/:id/clean", async ({ env, params, request, user, url }) => {
    requireRole(user, ...ADMIN);
    const m = await loadMedia(env, params.id);
    if (m.kind !== "photo") throw new HttpError(400, "Only photos have a cleaned copy.");
    if (String(request.headers.get("Content-Type") || "").split(";")[0] !== "image/jpeg") throw new HttpError(400, "Send the cleaned photo as JPEG.");
    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.length < 500 || buf.length > PHOTO_MAX) throw new HttpError(400, "The cleaned photo didn't come through.");
    const variant = url.searchParams.get("variant") === "4x5" ? "-4x5" : "";
    const key = `social/${m.id}/clean${variant}.jpg`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: "image/jpeg" } });
    if (!variant) {
      let items = null; try { items = JSON.parse(url.searchParams.get("privacy") || "null"); } catch { items = null; }
      await env.DB.prepare("UPDATE social_media SET clean_key = ?, privacy_status = 'checked'" + (Array.isArray(items) ? ", privacy_json = ?" : "") + " WHERE id = ?")
        .bind(...[key, ...(Array.isArray(items) ? [JSON.stringify(items.slice(0, 80))] : []), m.id]).run();
    }
    await env.DB.prepare("UPDATE social_posts SET file_key = ?, file_mime = 'image/jpeg' WHERE media_id = ? AND status = 'draft' AND " + (variant ? "platform = 'instagram'" : "platform <> 'instagram'")).bind(key, m.id).run();
    return json({ success: true });
  });

  // Videos: the admin has watched the clips and nothing identifies the customer.
  router.post("/api/social/media/:id/checked", async ({ env, params, user }) => {
    requireRole(user, ...ADMIN);
    const m = await loadMedia(env, params.id);
    if (m.kind !== "video") throw new HttpError(400, "Photos are checked by saving the blurred copy.");
    await env.DB.prepare("UPDATE social_media SET privacy_status = 'checked' WHERE id = ?").bind(m.id).run();
    return json({ success: true });
  });

  router.post("/api/social/media/:id/reject", async ({ env, params, user }) => {
    requireRole(user, ...ADMIN);
    await loadMedia(env, params.id);
    await env.DB.batch([env.DB.prepare("UPDATE social_media SET status = 'rejected' WHERE id = ?").bind(params.id),
      env.DB.prepare("UPDATE social_posts SET status = 'cancelled', updated_at = ? WHERE media_id = ? AND status = 'draft'").bind(nowIso(), params.id)]);
    return json({ success: true });
  });

  // Change a draft: caption, title, clip times.
  router.put("/api/social/posts/:id", async ({ env, params, request, user }) => {
    requireRole(user, ...ADMIN);
    const p = await env.DB.prepare("SELECT * FROM social_posts WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That post wasn't found.");
    if (p.status !== "draft") throw new HttpError(400, "Only drafts can be changed. Cancel the scheduled post first.");
    const b = await readJson(request);
    const caption = typeof b.caption === "string" ? b.caption.trim().slice(0, PLATFORMS[p.platform].captionMax) : p.caption;
    const title = p.platform === "youtube" && typeof b.title === "string" ? b.title.trim().slice(0, 100) : p.title;
    let start = p.clip_start, length = p.clip_length;
    if (p.clip_start != null && (b.clipStart != null || b.clipLength != null)) {
      const m = await loadMedia(env, p.media_id);
      const c = sanitizeClips([{ start: b.clipStart ?? start, length: b.clipLength ?? length }], m.duration_s || 600, []);
      if (!c.length) throw new HttpError(400, "That clip doesn't fit in the video.");
      if (c[0].start !== start || c[0].length !== length) {
        ({ start, length } = c[0]);
        // the clip changed: every platform post for this clip follows, and their files are made again
        await env.DB.prepare("UPDATE social_posts SET clip_start = ?, clip_length = ?, file_key = NULL WHERE media_id = ? AND status = 'draft' AND clip_start = ? AND clip_length = ?").bind(start, length, p.media_id, p.clip_start, p.clip_length).run();
      }
    }
    await env.DB.prepare("UPDATE social_posts SET caption = ?, title = ?, written_by = CASE WHEN caption = ? AND IFNULL(title,'') = IFNULL(?,'') THEN written_by ELSE 'owner' END, updated_at = ? WHERE id = ?").bind(caption, title, caption, title, nowIso(), p.id).run();
    return json({ success: true });
  });

  // Approve and schedule one post in HighLevel.
  router.post("/api/social/posts/:id/schedule", async ({ env, params, request, user, url }) => {
    requireRole(user, ...ADMIN);
    const p = await env.DB.prepare("SELECT * FROM social_posts WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That post wasn't found.");
    if (p.status !== "draft" && p.status !== "failed") throw new HttpError(400, "That post is already " + p.status + ".");
    const m = await loadMedia(env, p.media_id);
    if (m.status === "rejected") throw new HttpError(400, "That photo or video was rejected.");
    const info = await jobInfo(env, m.appointment_id).catch(() => ({ customerName: "", address: "", optOut: false }));
    if (info.optOut) throw new HttpError(409, "This job is marked \"Don't post from this job\".");
    if (m.kind === "photo" && (!m.clean_key || m.privacy_status !== "checked")) throw new HttpError(400, "Check the blur boxes and save the photo first.");
    if (m.kind === "video" && !["clear", "checked"].includes(m.privacy_status)) throw new HttpError(400, "Watch the clips and tick \"I've watched these clips\" first.");
    const probs = captionProblems(p.caption + " " + (p.title || ""), info, currentBrand().phone);
    if (probs.length) throw new HttpError(400, "The post " + probs.join("; ") + ". Change it before scheduling.");
    if (!p.caption.trim() && p.platform !== "instagram") throw new HttpError(400, "Write a caption first.");
    const b = await readJson(request);
    const at = Date.parse(b.scheduleAt);
    if (!Number.isFinite(at)) throw new HttpError(400, "Pick a date and time.");
    if (at < Date.now() + 5 * 60e3) throw new HttpError(400, "Pick a time at least 5 minutes from now.");
    if (at > Date.now() + 180 * 864e5) throw new HttpError(400, "Pick a time within the next 6 months.");
    const s = await socialSettings(env);
    if (s.accounts[p.platform] && s.accounts[p.platform].length === 64) await repairSavedAccounts(env, s, await ghlAccounts(env).catch(() => [])); // update 86
    if (!s.accounts[p.platform]) throw new HttpError(400, `Choose the ${PLATFORMS[p.platform].name} account in Settings › Business › Social media first.`);
    await makePostFile(env, m, p);
    const fresh = await env.DB.prepare("SELECT * FROM social_posts WHERE id = ?").bind(p.id).first();
    const origin = env.PUBLIC_BASE_URL || url.origin;
    const mediaUrl = await signedMediaUrl(env, origin, fresh, new Date(at).toISOString());
    const me = await env.DB.prepare("SELECT ghl_user_id FROM users WHERE id = ?").bind(user.realUser ? user.realUser.id : user.id).first().catch(() => null);
    const userId = s.postAsUserId || (me && me.ghl_user_id) || null;
    let ghlId = null;
    try {
      const r = await ghlFetch(env, `/social-media-posting/${encodeURIComponent(env.GHL_LOCATION_ID)}/posts`, { method: "POST", version: GHL_VERSION, body: ghlBody(fresh, m, s, mediaUrl, at, userId) });
      ghlId = r?.results?.post?._id || r?.results?.post?.id || r?.post?._id || r?.id || null;
    } catch (err) {
      await env.DB.prepare("UPDATE social_posts SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(String(err.message).slice(0, 300), nowIso(), p.id).run();
      throw err;
    }
    await env.DB.prepare("UPDATE social_posts SET status = 'scheduled', schedule_at = ?, ghl_post_id = ?, error = NULL, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?")
      .bind(new Date(at).toISOString(), ghlId, user.id, nowIso(), nowIso(), p.id).run();
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_posts WHERE media_id = ? AND status = 'draft'").bind(m.id).first();
    if (!left.n) await env.DB.prepare("UPDATE social_media SET status = 'done' WHERE id = ?").bind(m.id).run();
    return json({ success: true, ghlPostId: ghlId });
  });

  router.post("/api/social/posts/:id/cancel", async ({ env, params, user }) => {
    requireRole(user, ...ADMIN);
    const p = await env.DB.prepare("SELECT * FROM social_posts WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That post wasn't found.");
    if (p.status === "posted") throw new HttpError(400, "That post has already gone out. Delete it on the platform itself.");
    let warning = "";
    if (p.status === "scheduled" && p.ghl_post_id) {
      try { await ghlFetch(env, `/social-media-posting/${encodeURIComponent(env.GHL_LOCATION_ID)}/posts/${encodeURIComponent(p.ghl_post_id)}`, { method: "DELETE", version: GHL_VERSION }); }
      catch (err) { warning = "HighLevel didn't confirm the delete – check Social Planner. (" + err.message + ")"; }
    }
    await env.DB.prepare("UPDATE social_posts SET status = 'draft', ghl_post_id = NULL, schedule_at = NULL, error = ?, updated_at = ? WHERE id = ?").bind(warning || null, nowIso(), p.id).run();
    await env.DB.prepare("UPDATE social_media SET status = 'ready' WHERE id = ? AND status = 'done'").bind(p.media_id).run();
    return json({ success: true, warning });
  });

  // ---- settings (admin) ----
  router.get("/api/social/settings", async ({ env, user }) => {
    requireRole(user, ...ADMIN);
    const s = await socialSettings(env);
    let accounts = [], accountsError = "";
    try { accounts = await ghlAccounts(env); await repairSavedAccounts(env, s, accounts); } catch (err) { accountsError = err.message; }
    return json({ success: true, settings: s, accounts: accounts.map((a) => ({ ...a, booma: PLATFORM_OF(a.platform) })), accountsError,
      ai: { on: Boolean(env.AI), media: Boolean(env.MEDIA), used: await aiUsedThisMonth(env), defaults: AI_DEFAULTS, retired: await retiredModels(env), choices: TEXT_MODEL_CHOICES, gatewayProblem: await gatewayProblem(env) } }); // update 98: AI Gateway // update 90: retired models
  });
  router.put("/api/social/settings", async ({ env, request, user }) => {
    requireRole(user, ...ADMIN);
    const b = await readJson(request);
    const s = await socialSettings(env);
    const out = { ...s };
    if (b.accounts && typeof b.accounts === "object") out.accounts = Object.fromEntries(Object.keys(PLATFORMS).map((k) => [k, typeof b.accounts[k] === "string" ? b.accounts[k].trim().slice(0, 200) : ""]).filter(([, v]) => v));
    if (Array.isArray(b.times)) {
      const t = b.times.map(String).filter((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
      if (!t.length) throw new HttpError(400, "Give at least one posting time, like 08:30.");
      out.times = [...new Set(t)].sort().slice(0, 6);
    }
    if (typeof b.hashtags === "string") out.hashtags = b.hashtags.replace(/[^\p{L}\p{N}_# ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (typeof b.postAsUserId === "string") out.postAsUserId = b.postAsUserId.trim().slice(0, 64);
    if (["public", "unlisted", "private"].includes(b.youtubePrivacy)) out.youtubePrivacy = b.youtubePrivacy;
    if (["PUBLIC_TO_EVERYONE", "SELF_ONLY"].includes(b.tiktokPrivacy)) out.tiktokPrivacy = b.tiktokPrivacy;
    if (["call", "learn_more"].includes(b.gbpAction)) out.gbpAction = b.gbpAction;
    if (typeof b.textModel === "string") out.textModel = b.textModel.trim().slice(0, 100) || AI_DEFAULTS.textModel;
    if (typeof b.visionModel === "string") out.visionModel = b.visionModel.trim().slice(0, 100) || AI_DEFAULTS.visionModel;
    // update 98: the AI Gateway name (letters, numbers and dashes, as Cloudflare allows)
    if (typeof b.aiGateway === "string") out.aiGateway = b.aiGateway.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 64) || AI_DEFAULTS.aiGateway;
    // update 81: weekly research
    if (typeof b.researchOn === "boolean") out.researchOn = b.researchOn;
    if (typeof b.searchSuggest === "boolean") out.searchSuggest = b.searchSuggest;
    if (typeof b.researchArea === "string") out.researchArea = b.researchArea.replace(/[^\p{L}\p{N} '\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Brisbane";
    if (Array.isArray(b.competitors)) {
      const list = b.competitors.map(cleanCompetitor).filter(Boolean);
      if (list.length > RESEARCH_LIMITS.competitors) throw new HttpError(400, `List up to ${RESEARCH_LIMITS.competitors} competitors.`);
      out.competitors = list.filter((c, i) => list.findIndex((x) => new URL(x.url).hostname.replace(/^www\./, "") === new URL(c.url).hostname.replace(/^www\./, "")) === i);
    }
    if (b.monthlyLimit != null) {
      const n = Math.round(Number(b.monthlyLimit));
      if (!Number.isFinite(n) || n < 0 || n > 20000) throw new HttpError(400, "The monthly AI limit must be between 0 and 20,000.");
      out.monthlyLimit = n;
    }
    await saveSocialSettings(env, out);
    return json({ success: true });
  });
}

/** Public: the file for one scheduled post, for HighLevel to fetch (signed, expires 14 days after the post time). */
export async function socialMediaPublic(request, env) {
  const m = /^\/sm\/([A-Za-z0-9_-]+)\.(\d+)\.([0-9a-f]{32})\/[A-Za-z0-9._-]+$/.exec(new URL(request.url).pathname);
  if (!m) return new Response("Not found", { status: 404 });
  const [, id, exp, sig] = m;
  if (Number(exp) * 1000 < Date.now()) return new Response("This link has expired", { status: 410 });
  if ((await hmacHex(secret(env), `socialmedia:${id}.${exp}`)).slice(0, 32) !== sig) return new Response("Not found", { status: 404 });
  const p = await env.DB.prepare("SELECT p.file_key, p.file_mime, p.status, m.status AS media_status FROM social_posts p JOIN social_media m ON m.id = p.media_id WHERE p.id = ?").bind(id).first();
  if (!p || !p.file_key || p.status === "cancelled" || p.media_status === "rejected") return new Response("Not found", { status: 404 });
  const obj = await env.FILES.get(p.file_key);
  if (!obj) return new Response("Not found", { status: 404 });
  return new Response(obj.body, { headers: { "Content-Type": p.file_mime || "application/octet-stream", "Cache-Control": "public, max-age=86400", ...(obj.size ? { "Content-Length": String(obj.size) } : {}) } });
}

/** The Social posts page's "This week's ideas" card. */
async function ideasTeaser(env, s) {
  const r = await currentResearch(env).catch(() => null);
  if (!r) return { none: true, on: s.researchOn !== false, competitors: s.competitors.length };
  const ideas = Array.isArray(r.result.ideas) ? r.result.ideas : [];
  return { id: r.id, week: r.week, status: r.status, summary: r.result.summary || "", ideas: ideas.length, open: ideas.filter((i) => !i.used).slice(0, 3).map((i) => i.title) };
}

/** Update 81: Monday 5am (Brisbane) – the weekly research. Called from the hourly cron. */
export async function socialResearchCron(env, now = new Date()) {
  const s = await socialSettings(env);
  if (!(await researchDue(env, s, now))) return { ran: false };
  const r = await runResearch(env, s, { reason: "weekly", now });
  return { ran: true, status: r.status, ideas: (r.result.ideas || []).length };
}

/** Hourly: check new uploads (up to 3), and ask HighLevel how scheduled posts went. */
export async function socialCron(env) {
  const out = { analysed: 0, updated: 0 };
  const { results: pending } = await env.DB.prepare("SELECT id FROM social_media WHERE status = 'new' AND privacy_status = 'pending' ORDER BY created_at LIMIT 3").all();
  for (const r of pending) { try { await analyseMedia(env, r.id); out.analysed++; } catch (err) { console.error("social analyse", r.id, err.message); } }
  const { results: due } = await env.DB.prepare("SELECT id, ghl_post_id FROM social_posts WHERE status = 'scheduled' AND ghl_post_id IS NOT NULL AND schedule_at < ? LIMIT 30").bind(new Date(Date.now() - 15 * 60e3).toISOString()).all();
  for (const p of due) {
    try {
      const r = await ghlFetch(env, `/social-media-posting/${encodeURIComponent(env.GHL_LOCATION_ID)}/posts/${encodeURIComponent(p.ghl_post_id)}`, { version: GHL_VERSION });
      const post = r?.results?.post || r?.post || {};
      const st = String(post.status || "").toLowerCase();
      if (st === "published") { await env.DB.prepare("UPDATE social_posts SET status = 'posted', updated_at = ? WHERE id = ?").bind(nowIso(), p.id).run(); out.updated++; }
      else if (st === "failed" || st === "deleted") { await env.DB.prepare("UPDATE social_posts SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(String(post.error?.message || post.error || "HighLevel says: " + st).slice(0, 300), nowIso(), p.id).run(); out.updated++; }
    } catch (err) { console.error("social status", p.id, err.message); }
  }
  return out;
}
