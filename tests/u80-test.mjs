// Update 80: social posts – upload to a job, privacy check, captions per platform, clips, approval, scheduling in HighLevel.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, makeAI, makeMedia, aiState, mediaState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_WEBSITE: "www.boomapests.com.au" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_off','o@b.com','Olive','office',?,NULL), ('u_tech','t@b.com','Sam Nguyen','technician',?,'u_sam')").run(pw, pw, pw);
db.prepare("INSERT INTO customers (id, name, phone, address, ghl_contact_id) VALUES ('cu_j','Jasmin Spletter','0447 895 616','259 Brighton Road, Sandgate QLD 4017','c_jasmin')").run();
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at, appointment_id) VALUES ('s1','pest-service-report',1,'BPC-GPR-1','cu_j','u_tech','submitted',?, ?, 'e1')").run(JSON.stringify({ targetPests: ["German cockroaches"], serviceType: ["Internal"] }), new Date().toISOString());
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const raw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);
  const ct = r.headers.get("Content-Type") || ""; let j;
  if (ct.includes("json")) j = await r.json(); else j = new Uint8Array(await r.arrayBuffer());
  return { status: r.status, j, headers: r.headers };
};
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)]);
const later = (h) => new Date(Date.now() + h * 3600e3).toISOString();

// --- the job page (technician) ---
let r = await call(T, "/api/social/job/e1");
assert.equal(r.status, 200); assert.deepEqual([r.j.job.suburb, r.j.job.service, r.j.job.optOut, r.j.job.facesOk, r.j.media.length], ["Sandgate", "General pest control", false, null, 0]);
assert.equal(JSON.stringify(r.j).includes("Brighton"), false, "the street never goes to the job page");
r = await call(T, "/api/social/job/e1/media?kind=photo&w=1200&h=900&note=Roaches%20behind%20fridge", "POST", jpeg, { "Content-Type": "image/png" });
assert.equal(r.status, 400, "photos must be JPEG (re-drawn in the browser)");
r = await call(T, "/api/social/job/e1/media?kind=photo&w=1200&h=900&note=Roaches%20behind%20fridge", "POST", jpeg, { "Content-Type": "image/jpeg" });
assert.equal(r.status, 200); const photoId = r.j.id;
r = await call(T, "/api/social/job/e1/media?kind=video&w=1080&h=1920&dur=30", "POST", Buffer.alloc(5000, 2), { "Content-Type": "video/quicktime" });
assert.equal(r.status, 200); const videoId = r.j.id;
const row = db.prepare("SELECT * FROM social_media WHERE id = ?").get(photoId);
assert.deepEqual([row.appointment_id, row.customer_id, row.suburb, row.note, row.uploaded_by, row.status, row.privacy_status], ["e1", "cu_j", "Sandgate", "Roaches behind fridge", "u_tech", "new", "pending"]);
assert.equal((await call(T, "/api/social")).status, 403, "only admin reviews");
assert.equal((await call(O, "/api/social")).status, 403, "office can't review either (Michael: admin)");
assert.equal((await call(T, `/api/social/media/${photoId}/file`)).status, 200, "the uploader sees their own");
console.log("✓ technician uploads a photo (JPEG only) and a video to the job; the job page shows the suburb only; review is admin only");

// --- don't post / faces ---
r = await call(T, "/api/social/job/e1/settings", "PUT", { facesOk: true, facesNote: "" }); assert.equal(r.status, 400);
r = await call(T, "/api/social/job/e1/settings", "PUT", { facesOk: true, facesNote: "Asked on site, Jasmin said yes" }); assert.equal(r.status, 200);
r = await call(T, "/api/social/job/e1"); assert.equal(r.j.job.facesOk.by, "Sam Nguyen"); assert.equal(r.j.job.facesOk.note, "Asked on site, Jasmin said yes");
await call(T, "/api/social/job/e1/settings", "PUT", { facesOk: false });
console.log("✓ the customer's OK to show faces is recorded with who, when and how (and can be removed)");

// --- photo: AI check, captions ---
r = await call(A, `/api/social/media/${photoId}/analyse`, "POST", {});
assert.equal(r.status, 200, JSON.stringify(r.j)); assert.deepEqual([r.j.privacyStatus, r.j.found, r.j.usedAi], ["found", 2, true]);
r = await call(A, `/api/social/media/${photoId}`);
const pm = r.j.media;
assert.deepEqual(pm.privacy.map((x) => [x.label, x.blur]), [["house number", true], ["face", true]]);
assert.deepEqual(pm.privacy[1].box, [0.083, 0.056, 0.25, 0.278], "pixel boxes become fractions");
assert.deepEqual(pm.posts.map((p) => p.platform).sort(), ["facebook", "gbp", "instagram"]);
const gbp = pm.posts.find((p) => p.platform === "gbp");
assert.ok(!gbp.caption.includes("#"), "no hashtags on Google: " + gbp.caption);
assert.equal(r.j.job.customerName, "Jasmin Spletter", "admin sees who it was for, for context");
console.log("✓ AI finds a house number and a face (both to blur) and writes Facebook, Instagram and Google posts (no hashtags on Google)");

// AI writes something private → plain wording instead
aiState.privateCaption = true;
await call(A, `/api/social/media/${photoId}/analyse`, "POST", {});
r = await call(A, `/api/social/media/${photoId}`);
const fb = r.j.media.posts.find((p) => p.platform === "facebook");
assert.ok(!/Jasmin|Brighton|259/.test(fb.caption) && /Sandgate/.test(fb.caption), fb.caption);
aiState.privateCaption = false;
console.log("✓ if the AI mentions the customer or street, Booma swaps in plain wording with the suburb only");

// can't schedule before the photo is checked
const fbId = fb.id;
r = await call(A, `/api/social/posts/${fbId}/schedule`, "POST", { scheduleAt: later(3) }); assert.equal(r.status, 400); assert.match(r.j.error, /blur boxes/);
// save the cleaned photo + Instagram 4:5
r = await call(A, `/api/social/media/${photoId}/clean?privacy=` + encodeURIComponent(JSON.stringify([{ label: "house number", box: [0.62, 0.2, 0.7, 0.26], blur: true }, { label: "face", box: [0.1, 0.1, 0.2, 0.2], blur: false, staff: true }])), "PUT", jpeg, { "Content-Type": "image/jpeg" });
assert.equal(r.status, 200);
await call(A, `/api/social/media/${photoId}/clean?variant=4x5`, "PUT", jpeg, { "Content-Type": "image/jpeg" });
r = await call(A, `/api/social/media/${photoId}`);
assert.equal(r.j.media.privacyStatus, "checked"); assert.ok(r.j.media.posts.every((p) => p.hasFile));
assert.equal(db.prepare("SELECT file_key FROM social_posts WHERE id = (SELECT id FROM social_posts WHERE media_id = ? AND platform = 'instagram')").get(photoId).file_key, `social/${photoId}/clean-4x5.jpg`);
console.log("✓ the admin's checked, blurred copy is saved (Instagram gets its 4:5 copy)");

// caption guard on edit + schedule
await call(A, `/api/social/posts/${fbId}`, "PUT", { caption: "Thanks Jasmin! Call 0447 895 616" });
r = await call(A, `/api/social/posts/${fbId}/schedule`, "POST", { scheduleAt: later(3) });
assert.equal(r.status, 400); assert.match(r.j.error, /Jasmin/); assert.match(r.j.error, /phone number/);
await call(A, `/api/social/posts/${fbId}`, "PUT", { caption: "Cockroach control in Sandgate today. Call Booma Pest Control on 1300 004 017." });
r = await call(A, `/api/social/posts/${fbId}/schedule`, "POST", { scheduleAt: later(3) });
assert.equal(r.status, 400); assert.match(r.j.error, /Choose the Facebook account/);
console.log("✓ scheduling refuses posts that name the customer or have their phone; the business number is fine");

// settings: accounts from HighLevel
r = await call(A, "/api/social/settings");
assert.deepEqual(r.j.accounts.map((a) => [a.id, a.booma]), [["acc_fb", "facebook"], ["acc_ig", "instagram"], ["acc_tt", "tiktok"], ["acc_yt", "youtube"], ["acc_gbp", "gbp"]]);
assert.equal(r.j.ai.on, true); assert.equal(r.j.settings.textModel, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
r = await call(A, "/api/social/settings", "PUT", { accounts: { facebook: "acc_fb", instagram: "acc_ig", tiktok: "acc_tt", youtube: "acc_yt", gbp: "acc_gbp" }, times: ["17:30", "08:30", "bad"], hashtags: "#brisbanepestcontrol #sandgate <script>", monthlyLimit: 300 });
assert.equal(r.status, 200);
r = await call(A, "/api/social/settings"); assert.deepEqual(r.j.settings.times, ["08:30", "17:30"]); assert.equal(r.j.settings.hashtags, "#brisbanepestcontrol #sandgate script");
assert.equal((await call(O, "/api/social/settings")).status, 403);
console.log("✓ Settings › Social media lists the HighLevel accounts and saves which is which, times, hashtags and the AI limit");

// schedule photo posts
assert.equal((await call(A, `/api/social/posts/${fbId}/schedule`, "POST", { scheduleAt: later(0.02) })).status, 400, "at least 5 minutes ahead");
r = await call(A, `/api/social/posts/${fbId}/schedule`, "POST", { scheduleAt: later(3) });
assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.ghlPostId, "gp_1");
const sent = ghlState.social.posts[0];
assert.deepEqual([sent.type, sent.accountIds, sent.status, sent.userId, sent.media[0].type], ["post", ["acc_fb"], "scheduled", "u_mj", "image/jpeg"]);
assert.match(sent.media[0].url, /^https:\/\/app\.example\.com\/sm\/sp_[A-Za-z0-9_-]+\.\d+\.[0-9a-f]{32}\/booma-facebook\.jpg$/);
// HighLevel fetches the file without signing in
const pub = await worker.fetch(new Request(sent.media[0].url), env, ctx);
assert.equal(pub.status, 200); assert.equal(pub.headers.get("Content-Type"), "image/jpeg");
const bad = await worker.fetch(new Request(sent.media[0].url.replace(/\.([0-9a-f]{32})\//, ".00000000000000000000000000000000/")), env, ctx);
assert.equal(bad.status, 404, "a changed link is refused");
const igId = (await call(A, `/api/social/media/${photoId}`)).j.media.posts.find((p) => p.platform === "instagram").id;
const gbpId = (await call(A, `/api/social/media/${photoId}`)).j.media.posts.find((p) => p.platform === "gbp").id;
await call(A, `/api/social/posts/${igId}/schedule`, "POST", { scheduleAt: later(4) });
await call(A, `/api/social/posts/${gbpId}/schedule`, "POST", { scheduleAt: later(5) });
assert.deepEqual(ghlState.social.posts[1].instagramPostDetails, { type: "post" });
assert.deepEqual(ghlState.social.posts[2].gmbPostDetails, { gmbEventType: "STANDARD", actionType: "call" });
assert.equal(db.prepare("SELECT status FROM social_media WHERE id = ?").get(photoId).status, "done", "every post scheduled: the photo leaves the review list");
console.log("✓ approved posts go to HighLevel as scheduled posts with a signed public file link (Instagram post, Google 'Call' button)");

// cancel
r = await call(A, `/api/social/posts/${gbpId}/cancel`, "POST", {});
assert.equal(r.status, 200); assert.deepEqual(ghlState.social.deleted, ["gp_3"]);
assert.equal(db.prepare("SELECT status FROM social_posts WHERE id = ?").get(gbpId).status, "draft");
assert.equal((await worker.fetch(new Request(ghlState.social.posts[2].media[0].url), env, ctx)).status, 200, "draft again: file still there for a new schedule");
console.log("✓ cancelling deletes it in HighLevel and puts it back to draft");

// --- video: frames, clips, posts per clip ---
aiState.frameFinds = { 3: ["house number"] }; // the 4th frame (7.5 s) shows a house number
r = await call(A, `/api/social/media/${videoId}/analyse`, "POST", {});
assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.privacyStatus, "found");
r = await call(A, `/api/social/media/${videoId}`);
const vposts = r.j.media.posts;
assert.equal(new Set(vposts.map((p) => p.clipStart + "/" + p.clipLength)).size, 1, "the clip at 0–10 s touches the 7.5 s house number and is dropped; the 12–26 s clip stays");
assert.deepEqual([vposts[0].clipStart, vposts[0].clipLength], [12, 14]);
assert.deepEqual(vposts.map((p) => p.platform + ":" + p.format).sort(), ["facebook:reel", "gbp:post", "instagram:reel", "tiktok:reel", "youtube:short"]);
const yt = vposts.find((p) => p.platform === "youtube");
assert.equal(yt.title, "Cockroach treatment in Sandgate");
r = await call(A, `/api/social/posts/${yt.id}/schedule`, "POST", { scheduleAt: later(6) });
assert.equal(r.status, 400); assert.match(r.j.error, /watched/);
await call(A, `/api/social/media/${videoId}/checked`, "POST", {});
r = await call(A, `/api/social/posts/${yt.id}/schedule`, "POST", { scheduleAt: later(6) });
assert.equal(r.status, 200, JSON.stringify(r.j));
const cut = mediaState.calls.find((c) => c.o.mode === "video");
assert.deepEqual([cut.t, cut.o.time, cut.o.duration], [{ width: 1080, height: 1920, fit: "cover" }, "12s", "14s"]);
const ytSent = ghlState.social.posts.at(-1);
assert.deepEqual([ytSent.type, ytSent.youtubePostDetails, ytSent.media[0].type], ["reel", { type: "short", title: "Cockroach treatment in Sandgate", privacyLevel: "public" }, "video/mp4"]);
const tt = vposts.find((p) => p.platform === "tiktok");
await call(A, `/api/social/posts/${tt.id}/schedule`, "POST", { scheduleAt: later(7) });
assert.equal(mediaState.calls.filter((c) => c.o.mode === "video").length, 2, "TikTok uses its own copy of the same clip");
assert.deepEqual(ghlState.social.posts.at(-1).tiktokPostDetails.privacyLevel, "PUBLIC_TO_EVERYONE");
console.log("✓ video: frames checked, clips avoid the house number, 9:16 clip cut by Cloudflare, YouTube Short + TikTok scheduled");

// change the clip of a draft → all its platform drafts follow
const ig = vposts.find((p) => p.platform === "instagram");
r = await call(A, `/api/social/posts/${ig.id}`, "PUT", { clipStart: 14, clipLength: 10 }); assert.equal(r.status, 200);
assert.deepEqual(db.prepare("SELECT DISTINCT clip_start, clip_length FROM social_posts WHERE media_id = ? AND status = 'draft'").all(videoId).map((x) => [x.clip_start, x.clip_length]), [[14, 10]]);
assert.equal((await call(A, `/api/social/posts/${ig.id}`, "PUT", { clipStart: 40, clipLength: 10 })).status, 400);
console.log("✓ changing a clip's times moves every draft for that clip");

// video cut failure gives the iPhone advice
mediaState.fail = true;
const fbv = vposts.find((p) => p.platform === "facebook");
r = await call(A, `/api/social/posts/${fbv.id}/schedule`, "POST", { scheduleAt: later(8) });
assert.equal(r.status, 502); assert.match(r.j.error, /Most Compatible/);
mediaState.fail = false;
console.log("✓ if Cloudflare can't cut the video, the message says how to film it on an iPhone");

// HighLevel refuses → failed, retry works
ghlState.social.postFail = "Instagram account disconnected";
r = await call(A, `/api/social/posts/${ig.id}/schedule`, "POST", { scheduleAt: later(9) });
assert.equal(r.status, 422); assert.equal(db.prepare("SELECT status FROM social_posts WHERE id = ?").get(ig.id).status, "failed");
ghlState.social.postFail = "";
r = await call(A, `/api/social/posts/${ig.id}/schedule`, "POST", { scheduleAt: later(9) }); assert.equal(r.status, 200);
console.log("✓ a HighLevel refusal marks the post failed with the reason; it can be tried again");

// hourly: status from HighLevel
db.prepare("UPDATE social_posts SET schedule_at = ? WHERE ghl_post_id IN ('gp_1','gp_2')").run(new Date(Date.now() - 3600e3).toISOString());
ghlState.social.status = { gp_1: "published", gp_2: "failed" };
await worker.scheduled({ scheduledTime: Date.parse("2026-12-06T03:00:00Z") }, env, ctx); await Promise.all(ctx.tasks); ctx.tasks = [];
assert.deepEqual(db.prepare("SELECT ghl_post_id, status, error FROM social_posts WHERE ghl_post_id IN ('gp_1','gp_2') ORDER BY ghl_post_id").all().map((x) => [x.ghl_post_id, x.status, x.error]),
  [["gp_1", "posted", null], ["gp_2", "failed", "Media could not be downloaded"]]);
console.log("✓ every hour Booma asks HighLevel how scheduled posts went (posted / failed with the reason)");

// list for admin
r = await call(A, "/api/social");
assert.ok(r.j.review.some((m) => m.id === videoId)); assert.equal(r.j.review.find((m) => m.id === photoId).drafts, 1, "the cancelled Google post brings the photo back to review");
assert.ok(r.j.posts.some((p) => p.status === "posted")); assert.ok(r.j.posts.some((p) => p.status === "failed"));
assert.deepEqual(r.j.setup.accounts.sort(), ["facebook", "gbp", "instagram", "tiktok", "youtube"]);
console.log("✓ Social posts list: to review, scheduled, posted and failed");

// opt-out blocks uploads and scheduling
await call(A, "/api/social/job/e1/settings", "PUT", { optOut: true });
{ const x = await call(T, "/api/social/job/e1/media?kind=photo", "POST", jpeg, { "Content-Type": "image/jpeg" }); assert.equal(x.status, 409, JSON.stringify(x.j)); }
{ const x = await call(A, `/api/social/posts/${fbv.id}/schedule`, "POST", { scheduleAt: later(8) }); assert.equal(x.status, 400); assert.match(x.j.error, /cancelled/); }
assert.equal(db.prepare("SELECT COUNT(*) n FROM social_posts WHERE media_id = ? AND status = 'draft'").get(videoId).n, 0, "drafts cancelled");
await call(A, "/api/social/job/e1/settings", "PUT", { optOut: false });
console.log("✓ \"Don't post from this job\" stops uploads and scheduling, and cancels the drafts");

// AI down → manual check, plain captions; AI limit
aiState.fail = true;
r = await call(T, "/api/social/job/e2/media?kind=photo&t=Cockroach%20treatment&a=12%20Board%20St%2C%20Deagon%20QLD%204017", "POST", jpeg, { "Content-Type": "image/jpeg" });
r = await call(A, `/api/social/media/${r.j.id}/analyse`, "POST", {});
assert.equal(r.j.privacyStatus, "failed", JSON.stringify(r.j)); assert.match(r.j.aiError, /AI didn't answer/); assert.equal(r.j.usedAi, false);
aiState.fail = false;
await call(A, "/api/social/settings", "PUT", { monthlyLimit: 0 });
r = await call(T, "/api/social/job/e2/media?kind=photo", "POST", jpeg, { "Content-Type": "image/jpeg" });
r = await call(A, `/api/social/media/${r.j.id}/analyse`, "POST", {});
assert.equal(r.j.privacyStatus, "failed"); assert.match(r.j.aiError, /AI limit/);
console.log("✓ if the AI is down or the monthly limit is reached, Booma still makes plain-wording drafts and asks for a manual check");

// reject
await call(A, `/api/social/media/${videoId}/reject`, "POST", {});
assert.equal(db.prepare("SELECT status FROM social_media WHERE id = ?").get(videoId).status, "rejected");
console.log("UPDATE 80 TESTS PASSED");
