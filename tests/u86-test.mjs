// Update 86: HighLevel social account ids longer than 64 characters are kept in full; ids cut short before 86 are put back.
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
// Real-shaped ids from Booma's HighLevel (6 Dec 2026): 66, 63, 90, 78 characters; a Google one added
const LOC = "vhOxU6xkOnIWivdarDix";
const FB = `6abccd5f7b3e291e9381497b_${LOC}_875670985626420_page`, IG = `6abccd9aa4c6deed9779fff0_${LOC}_17841478073630527`;
const TT = `6abcce19a4c6deed977a7159_${LOC}_000qmsQYEuAGs9diFN7CMq15MMC32vklGVt_business`, YT = `6abccdfa7b3e291e9381a8b0_${LOC}_UCg9XSLd2FHUTFPWZ_3rQELw_profile`;
const GB = `6abccf01a4c6deed977a8001_${LOC}_12554616564525983496_location`;
assert.deepEqual([FB.length, IG.length, TT.length, YT.length], [66, 63, 90, 78]);
ghlState.social.accounts = [{ id: FB, name: "Booma Pest Control", platform: "facebook" }, { id: IG, name: "boomapestcontrol", platform: "instagram" },
  { id: TT, name: "michaeljohnson66219", platform: "tiktok" }, { id: YT, name: "Booma Pest Contol", platform: "youtube" }];

// 1. ids cut short by the old code are put back when Settings opens
db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('social', ?)").run(JSON.stringify({ accounts: { facebook: FB.slice(0, 64), instagram: IG, youtube: YT.slice(0, 64) } }));
let r = await call(A, "/api/social/settings");
assert.equal(r.status, 200, JSON.stringify(r.j));
assert.deepEqual(r.j.settings.accounts, { facebook: FB, instagram: IG, youtube: YT });
assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM app_settings WHERE key = 'social'").get().value).accounts, { facebook: FB, instagram: IG, youtube: YT }, "and saved");
console.log("✓ Facebook and YouTube ids cut to 64 characters are put back in full");

// 2. saving keeps them whole; Google appears once connected in the Social Planner
ghlState.social.accounts.push({ id: GB, name: "Booma Pest Control", platform: "google" });
r = await call(A, "/api/social/settings", "PUT", { accounts: { facebook: FB, instagram: IG, tiktok: TT, youtube: YT, gbp: GB } });
assert.equal(r.status, 200);
r = await call(A, "/api/social/settings");
assert.deepEqual(r.j.settings.accounts, { facebook: FB, instagram: IG, tiktok: TT, youtube: YT, gbp: GB });
assert.equal(r.j.accounts.find((a) => a.id === GB).booma, "gbp");
console.log("✓ all five accounts save in full (TikTok 90 characters), Google Business shows as gbp");

// 3. an id that matches two accounts, or nothing, isn't guessed
const { repairAccountIds } = await import(ROOT + "/src/routes/social.js");
assert.deepEqual(repairAccountIds({ facebook: "short" }, [{ id: "short_long_one" }]).changed, false, "too short to be a cut id");
const two = "x".repeat(64);
assert.deepEqual(repairAccountIds({ facebook: two }, [{ id: two + "a" }, { id: two + "b" }]).changed, false, "two matches – left alone");

// 4. scheduling repairs too (a cut id saved, settings page never opened)
db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('social', ?)").run(JSON.stringify({ accounts: { facebook: FB.slice(0, 64) } }));
r = await call(T, "/api/social/job/e1/media?kind=photo&w=1200&h=900&note=Roaches", "POST", jpeg, { "Content-Type": "image/jpeg" });
const photoId = r.j.id;
await call(A, `/api/social/media/${photoId}/analyse`, "POST", {});
await call(A, `/api/social/media/${photoId}/clean?privacy=` + encodeURIComponent("[]"), "PUT", jpeg, { "Content-Type": "image/jpeg" });
const fbPost = (await call(A, `/api/social/media/${photoId}`)).j.media.posts.find((p) => p.platform === "facebook");
r = await call(A, `/api/social/posts/${fbPost.id}/schedule`, "POST", { scheduleAt: later(6) });
assert.equal(r.status, 200, JSON.stringify(r.j));
assert.deepEqual(ghlState.social.posts.at(-1).accountIds, [FB], "HighLevel gets the full Facebook id");
console.log("✓ scheduling sends the full id even if the cut one was still saved");
console.log("ALL u86 OK");
