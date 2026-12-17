// Update 115: who left a review – HighLevel webhook, name matching, Home "Who left this review?", buttons, 12-month rule.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const R = await import(ROOT + "/src/routes/reviews.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const db = env.DB.raw;
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_adm','a@b.com','Ada','admin',?)").run(await hashPassword("password-123"));
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_tech','t@b.com','Tom','technician',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const J = async (path, method, body) => (await call(A, path, method, body)).body;
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

const now = new Date().toISOString(), daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const cust = (id, name, contact, asked, extra = {}) => db.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone, review_asked_at, kind, contact_person) VALUES (?,?,?,?,?,?,?)").run(id, contact, name, "0400000" + id.slice(-3), asked, extra.kind || "person", extra.person || null);
cust("cus_nar", "Nargis Khan", "c_nar", daysAgo(5));
cust("cus_ae", "Anita Egen", "c_ae", daysAgo(10));
cust("cus_av", "Anita Vitkovic", "c_av", daysAgo(20));
cust("cus_old", "Danny Beeton", "c_db", daysAgo(200));
cust("cus_biz", "Sandgate Body Corporate Pty Ltd", "c_biz", null, { kind: "business", person: "Aaron Goodwin" });
db.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, service_type, review_tagged, kind) VALUES ('ap_biz','c_biz',?,?,'General pest control',1,'job')").run(daysAgo(3), daysAgo(3).slice(0, 10));

// name matching on its own
ok(R.nameScore("Nargis Khan", "Nargis Khan") === 3 && R.nameScore("nargis k.", "Nargis Khan") === 2 && R.nameScore("Nargis", "Nargis Khan") === 1 && R.nameScore("Mrs Nargis Khan", "Nargis Khan") === 3, "names score: full, first + initial, first only, title ignored");
ok(R.nameScore("Anita Smith", "Anita Egen") === 0 && R.nameScore("José Núñez", "Jose Nunez") === 3, "a different surname doesn't match; accents are ignored");
const p = R.readReviewPayload({ customData: { reviewer_name: "Nargis Khan", rating: "FIVE", review_body: "Great job" }, location: { id: "l" } });
ok(p.reviewer === "Nargis Khan" && p.rating === 5 && p.body === "Great job", "the webhook's custom data is read (rating as a word too)");

// webhook security
let r = await call(null, "/hooks/review/nope", "POST", { reviewer_name: "Nargis Khan" });
ok(r.status === 404, "no webhook address made yet: 404");
ok((await call(T, "/api/reviews/hook", "POST")).status === 403, "a technician can't make the webhook address");
const hook = await J("/api/reviews/hook", "POST");
ok(/^https:\/\/t\/hooks\/review\/[0-9a-f]{48}$/.test(hook.url) && hook.tag === "review-left", "the admin gets a private webhook address");
const path = new URL(hook.url).pathname;
ok((await call(null, "/hooks/review/" + "0".repeat(48), "POST", { reviewer_name: "Nargis Khan" })).status === 404, "a wrong key is refused");

// a clear match
ghlState.tagsAdded.length = 0;
r = await call(null, path, "POST", { reviewer_name: "Nargis Khan", rating: 5, review_body: "Very thorough" });
ok(r.status === 200 && r.body.matched && r.body.matched.customerId === "cus_nar", "Nargis's review is matched to Nargis");
ok(ghlState.tagsAdded.some((t) => t.contactId === "c_nar" && t.tags.includes("review-left")), "HighLevel gets the review-left tag on her contact");
ok(db.prepare("SELECT review_left_at, review_left_how FROM customers WHERE id='cus_nar'").get().review_left_how === "auto", "Booma remembers she left a review");

// a business: matched by its contact person (customer asked through the HighLevel tag at job completion)
r = await call(null, path, "POST", { customData: { reviewer_name: "Aaron Goodwin", rating: "5" } });
ok(r.body.matched && r.body.matched.customerId === "cus_biz", "a review from a business's contact person matches the business");

// unsure: two Anitas
r = await call(null, path, "POST", { reviewer_name: "Anita", rating: 5 });
ok(!r.body.matched && r.body.unsure === 2, "\"Anita\" could be either Anita: not guessed");
let home = await J("/api/home");
ok(home.attention.reviewsToMatch === 1, "Home shows 1 review to match");
let rec = await J("/api/reviews/received");
const anita = rec.reviews.find((x) => x.open);
ok(anita && anita.candidates.map((c) => c.id).sort().join() === "cus_ae,cus_av", "both Anitas are offered");
r = await call(A, "/api/reviews/received/" + anita.id, "POST", { customerId: "cus_av" });
ok(r.status === 200 && db.prepare("SELECT review_left_how FROM customers WHERE id='cus_av'").get().review_left_how === "picked", "choosing Anita Vitkovic marks her");
ok((await J("/api/home")).attention.reviewsToMatch === 0, "nothing left to match");

// someone not asked recently: kept for linking by hand (here via the HighLevel search, by contact id)
r = await call(null, path, "POST", { reviewer_name: "Danny Beeton", rating: 4 });
ok(!r.body.matched, "Danny wasn't asked in the last 60 days, so it isn't matched automatically");
rec = await J("/api/reviews/received");
const danny = rec.reviews.find((x) => x.reviewer === "Danny Beeton");
ok(danny.open && danny.how === "none", "his review waits to be linked");
r = await call(A, "/api/reviews/received/" + danny.id, "POST", { contactId: "c_db" });
ok(r.status === 200 && db.prepare("SELECT review_left_at FROM customers WHERE id='cus_old'").get().review_left_at, "linking by HighLevel contact works");
r = await call(A, "/api/reviews/received/" + danny.id, "POST", { contactId: "c_unknown" });
ok(r.status === 400, "a HighLevel contact not in Booma gets a clear message");
r = await call(null, path, "POST", { reviewer_name: "Total Stranger" });
const stranger = (await J("/api/reviews/received")).reviews.find((x) => x.reviewer === "Total Stranger");
ok((await call(A, "/api/reviews/received/" + stranger.id, "POST", { notCustomer: true })).status === 200 && !(await J("/api/reviews/received")).reviews.find((x) => x.id === stranger.id).open, "\"Not one of ours\" clears it");
ok((await call(null, path, "POST", { rating: 5 })).status === 400, "no reviewer name: a clear error for whoever set up the webhook");

// the button
cust("cus_btn", "Bella Button", "c_btn", null);
ghlState.tagsAdded.length = 0;
r = await call(A, "/api/customers/cus_btn/review", "PUT", { left: true });
ok(r.status === 200 && r.body.tagged && ghlState.tagsAdded.some((t) => t.contactId === "c_btn"), "\"Left a review\" marks and tags the customer");
ok((await J("/api/customers/cus_btn/review")).leftAt, "the customer page sees it");
ok((await J("/api/customer-page/cus_btn")).customer.review_left_at, "the customer page data includes it");
r = await call(A, "/api/customers/cus_btn/review", "PUT", { left: false });
ok(r.status === 200 && !(await J("/api/customers/cus_btn/review")).leftAt && (ghlState.tagsRemoved || []).some((t) => t.contactId === "c_btn" && t.tags.includes("review-left")), "undo clears it and removes the tag");
ok((await call(T, "/api/customers/cus_btn/review", "PUT", { left: true })).status === 403, "technicians can't change it");

// completing a job: "Send review request" starts unticked when reviewed or asked within 12 months
const info = async (contact) => (await J("/api/schedule/ap_x/complete-info?contactId=" + contact + "&date=" + now.slice(0, 10) + "&title=General%20pest")).defaults;
let d = await info("c_nar");
ok(d.review === false && /Already left a review/.test(d.reviewNote), "Nargis (reviewed): unticked, with the reason");
d = await info("c_btn");
ok(d.review === true, "Bella (never asked): ticked");
db.prepare("UPDATE customers SET review_asked_at = ? WHERE id = 'cus_btn'").run(daysAgo(100));
d = await info("c_btn");
ok(d.review === false && /Asked for a review on/.test(d.reviewNote), "asked 100 days ago: unticked");
db.prepare("UPDATE customers SET review_asked_at = ? WHERE id = 'cus_btn'").run(daysAgo(400));
ok((await info("c_btn")).review === true, "asked over a year ago: ticked again");

// HighLevel mode: completing with the review tag records when they were asked
db.prepare("UPDATE customers SET review_asked_at = NULL WHERE id = 'cus_btn'").run();
r = await J("/api/schedule/ap_btn/complete", "POST", { contactId: "c_btn", completedOn: now.slice(0, 10), serviceType: "General pest control", review: true, nurture: false, pipeline: false });
ok(r.success !== false && db.prepare("SELECT review_asked_at FROM customers WHERE id='cus_btn'").get().review_asked_at, "adding the HighLevel review tag records the ask, so the 12-month rule works");

// Nurture › Reviews and Booma's own texts skip reviewed customers
db.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, service_type, review_tagged, kind) VALUES ('ap_nar','c_nar',?,?,'General pest control',1,'job')").run(daysAgo(2), daysAgo(2).slice(0, 10));
const list = (await J("/api/nurture/reviews?days=30")).reviews;
const nar = list.find((x) => x.customerId === "cus_nar");
ok(nar && nar.leftAt && nar.canAsk === false, "Nurture › Reviews shows Nargis as reviewed and doesn't offer Ask");

console.log(`\n${pass} checks passed`);
