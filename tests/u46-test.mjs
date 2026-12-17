// Update 46: pre-service advice (general pest + rodent) as a link and PDF; agreement PDF attached + downloadable.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { adviceKindFor, adviceSummary, DEFAULT_ADVICE } = await import(ROOT + "/src/forms/service-advice.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_ABN: "12 345 678 901", BUSINESS_EMAIL: "office@boomapests.com.au" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const P = async (path, method = "GET", form) => worker.fetch(new Request("https://t" + path, { method, headers: form ? { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "1.2.3.4" } : {}, body: form ? form : undefined, redirect: "manual" }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => o.url.endsWith("/conversations/messages")).map((o) => o.body);
const notes = () => outbound.filter((o) => /\/contacts\/[^/]+\/notes$/.test(o.url)).map((o) => o.body.body);
const SIG = "data:image/png;base64," + "iVBORw0KGgo" + "A".repeat(400);
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const isPdf = async (res) => { const b = new Uint8Array(await res.arrayBuffer()); return res.status === 200 && String.fromCharCode(...b.slice(0, 5)) === "%PDF-" && b.length > 5000; };

// ---- which advice suits a job
assert.equal(adviceKindFor("General pest – Smith"), "general-pest");
assert.equal(adviceKindFor("Rodent baiting – Shorncliffe Cafe"), "rodent"); assert.equal(adviceKindFor("Rats in roof – Lee"), "rodent"); assert.equal(adviceKindFor("Mice"), "rodent");
assert.equal(adviceKindFor("Termite inspection – Brown"), null);
assert.equal(adviceSummary({ sensitive: ["Dogs, cats or other pets", "Asthma, COPD or respiratory sensitivity"], roof: "No", preparations: "Yes" }), "Sensitive: Dogs, cats or other pets, Asthma, COPD or respiratory sensitivity · Roof access: No");
console.log("✓ advice type from the job title (rodent / general pest; termite gets the agreement)");

// ---- settings
let r = await J(admin, "/api/settings/advice");
assert.equal(r.settings.autoSend, true); assert.match(r.settings.wording["general-pest"], /^Please review this pre-service advice/); assert.match(r.settings.wording.rodent, /rodent control service/);
assert.equal((await J(tech, "/api/settings/advice")).__status, 403);
assert.equal((await J(admin, "/api/settings/advice", "PUT", { wording: { rodent: "short" } })).__status, 400);
r = await J(admin, "/api/settings/advice", "PUT", { autoSend: true, wording: { rodent: DEFAULT_ADVICE.rodent + "\nQ: Extra?\nYes." } });
assert.equal(r.settings.customised.rodent, true); assert.equal(r.settings.customised["general-pest"], false);
console.log("✓ settings: your HighLevel wording for general pest, drafted rodent wording, editable (admin)");

// ---- book a general pest job with advice → SMS + email with the PDF attached
let before = msgs().length;
const job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Spletter", date: plusD(today, 2), start: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road", advice: { kind: "general-pest" } });
assert.equal(job.__status, 201); assert.ok(job.advice, JSON.stringify(job)); assert.equal(job.adviceError, null);
const adv = job.advice;
assert.equal(adv.number, "BPC-PS0001"); assert.equal(adv.kind, "general-pest"); assert.equal(adv.status, "sent");
let sent = msgs().slice(before);
assert.equal(sent.length, 2);
assert.match(sent[0].message, /^Hi Jasmin, it's Booma Pest Control\. Before your pest control service on .+, please read this pre-service advice .+: https:\/\/t\/s\/[2-9A-HJ-NP-Z]{8}$/);
assert.equal(sent[1].type, "Email"); assert.match(sent[1].subject, /^Pre-service advice for your pest control service on /);
assert.deepEqual(sent[1].attachments, [adv.link + "/pdf/BPC-PS0001.pdf"]);
const code = adv.link.split("/s/")[1];
console.log("✓ booking a pest job sends the advice: SMS + email with PDF attached,", adv.number);

// ---- the PDF (blank questions) and the customer's page
let res = await P(`/s/${code}/pdf/BPC-PS0001.pdf`);
assert.ok(await isPdf(res), "advice PDF"); assert.match(res.headers.get("Content-Disposition"), /^inline; filename="BPC-PS0001.pdf"/);
res = await P(`/s/${code}/pdf?download=1`); assert.match(res.headers.get("Content-Disposition"), /^attachment/);
res = await P("/s/" + code); let page = await res.text();
assert.equal(res.status, 200);
assert.match(page, /Pre-Service Advice – General Pest/); assert.match(page, /<h3>Before We Arrive<\/h3>/); assert.match(page, /<li>Secure pets away from treatment areas\.<\/li>/);
assert.match(page, /Will these preparations be completed before your appointment\?/); assert.match(page, /name="sensitive" value="Fish or aquarium"/); assert.match(page, /Is the roof-space access point available/);
assert.match(page, /<p class="faq-q">Does general pest control treat termites\?<\/p>/); assert.match(page, /Send optional information/); assert.match(page, /BPC-J260\d\d/, "job number shown");
assert.ok(env.DB.raw.prepare("SELECT opened_at FROM service_advice WHERE code = ?").get(code).opened_at);
assert.equal((await P("/s/ZZZZZZZZ")).status, 404);
console.log("✓ customer page: wording, optional questions, FAQs; PDF inline or download");

// ---- acknowledging (optional answers)
const form = (o) => { const f = new URLSearchParams(); for (const [k, v] of Object.entries(o)) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x)); return f; };
res = await P(`/s/${code}/ack`, "POST", form({ name: "Jasmin", email: "j@x.com", sensitive: ["Dogs, cats or other pets"] }));
assert.equal(res.status, 400); page = await res.text(); assert.match(page, /tick the box/); assert.match(page, /value="Dogs, cats or other pets" checked/, "answers kept");
res = await P(`/s/${code}/ack`, "POST", form({ agree: "1", name: "Jasmin Spletter", email: "bad" })); assert.equal(res.status, 400);
const notesBefore = notes().length; before = msgs().length;
res = await P(`/s/${code}/ack`, "POST", form({ agree: "1", name: "Jasmin Spletter", email: "Jasmin@Example.com", preparations: "I need to discuss this with Booma Pest Control", roof: "No",
  sensitive: ["Dogs, cats or other pets", "Asthma, COPD or respiratory sensitivity", "made up"], sensitiveOther: "Tortoise", details: "Dog is in the back yard.", comments: "Please call on arrival.", signature: SIG }));
assert.equal(res.status, 303); assert.equal(res.headers.get("Location"), `/s/${code}?m=thanks`);
const row = env.DB.raw.prepare("SELECT * FROM service_advice WHERE code = ?").get(code);
assert.equal(row.status, "acknowledged"); assert.equal(row.ack_email, "jasmin@example.com"); assert.equal(row.ack_via, "online"); assert.ok(row.signature_key);
assert.deepEqual(JSON.parse(row.answers).sensitive, ["Dogs, cats or other pets", "Asthma, COPD or respiratory sensitivity"], "only real options kept");
assert.match(notes().slice(notesBefore)[0], /^Pre-service advice BPC-PS0001 acknowledged online by Jasmin Spletter\. Sensitive: Dogs, cats or other pets, Asthma, COPD or respiratory sensitivity, Tortoise · Preparations: I need to discuss/);
const copy = msgs().slice(before)[0];
assert.equal(copy.type, "Email"); assert.deepEqual(copy.attachments, [adv.link + "/pdf/BPC-PS0001-acknowledged.pdf"]);
page = await (await P(`/s/${code}?m=thanks`)).text();
assert.match(page, /Thank you, Jasmin/); assert.match(page, /Tortoise/); assert.match(page, /Dog is in the back yard/); assert.ok(!/Send optional information/.test(page));
res = await P(`/s/${code}/pdf/BPC-PS0001-acknowledged.pdf`); assert.ok(await isPdf(res), "acknowledged PDF");
res = await P(`/s/${code}/ack`, "POST", form({ agree: "1", name: "Someone else", email: "a@b.com" })); assert.equal(res.status, 303);
assert.equal(env.DB.raw.prepare("SELECT ack_name FROM service_advice WHERE code = ?").get(code).ack_name, "Jasmin Spletter", "can't be overwritten");
console.log("✓ acknowledgement: optional answers + signature; HighLevel note; copy emailed with the PDF; can't be changed after");

// ---- the job window and job sheet show the answers
r = await J(tech, "/api/advice?job=" + job.id);
assert.equal(r.advice.status, "acknowledged"); assert.match(r.advice.summary, /^Sensitive: Dogs/); assert.match(r.advice.pdfUrl, /BPC-PS0001-acknowledged\.pdf\?download=1$/);
const { sheetSections } = await import(ROOT + "/src/routes/jobsheets.js");
const sec = await sheetSections(env, plusD(today, 2), plusD(today, 2), "all");
assert.match(sec.sections.flatMap((s) => s.jobs).find((x) => x.id === job.id).advice, /^Acknowledged · Sensitive: Dogs/);
// resending an acknowledged advice just sends the link again
before = msgs().length;
r = await J(tech, "/api/advice", "POST", { contactId: "c_jasmin", appointmentId: job.id });
assert.equal(r.advice.number, "BPC-PS0001"); assert.equal(r.advice.status, "acknowledged"); assert.equal(msgs().length - before, 2);
console.log("✓ job window + job sheet show what the technician should know; resend keeps the answers");

// ---- rodent job from the job window; switching type; on this phone
const rj = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Rodent baiting – Spletter", date: plusD(today, 3), start: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road" });
r = await J(tech, "/api/advice", "POST", { contactId: "c_jasmin", appointmentId: rj.id });
assert.equal(r.advice.kind, "rodent", "type from the job title"); const rodent = r.advice;
page = await (await P("/s/" + rodent.link.split("/s/")[1])).text();
assert.match(page, /Pre-Service Advice – Rodent Control/); assert.match(page, /Do not open, move or remove bait stations/); assert.match(page, /Extra\?/, "edited wording used");
r = await J(tech, "/api/advice", "POST", { contactId: "c_jasmin", appointmentId: rj.id, kind: "general-pest" });
assert.equal(r.advice.kind, "general-pest"); assert.notEqual(r.advice.id, rodent.id);
assert.equal(env.DB.raw.prepare("SELECT status FROM service_advice WHERE id = ?").get(rodent.id).status, "void");
assert.equal((await P("/s/" + rodent.link.split("/s/")[1])).status, 404, "old link stops working");
r = await J(tech, "/api/advice/on-site", "POST", { contactId: "c_jasmin", appointmentId: rj.id });
assert.match(r.url, /\/s\/[2-9A-HJ-NP-Z]{8}\?onsite=1$/);
res = await P(r.url.replace("https://t", "").replace("?onsite=1", "") + "/ack?onsite=1", "POST", form({ agree: "1", name: "Jasmin Spletter", email: "j@x.com" }));
assert.equal(res.status, 303);
assert.equal(env.DB.raw.prepare("SELECT ack_via, signature_key FROM service_advice WHERE appointment_id = ? AND status = 'acknowledged'").get(rj.id).ack_via, "on site");
console.log("✓ rodent advice; switching type voids the old link; acknowledge on the technician's phone (signature optional)");

// ---- pre-inspection agreement: PDF attached to the email, downloadable, signed copy
before = msgs().length;
const tj = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Termite inspection – Spletter", date: plusD(today, 4), start: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road", agreement: { price: 299 } });
const ag = tj.agreement; assert.ok(ag);
sent = msgs().slice(before);
assert.deepEqual(sent.find((m) => m.type === "Email").attachments, [ag.link + "/pdf/" + ag.number + ".pdf"]);
assert.equal(ag.pdfUrl, ag.link + "/pdf/" + ag.number + ".pdf?download=1");
const acode = ag.link.split("/a/")[1];
res = await P(`/a/${acode}/pdf/${ag.number}.pdf`); assert.ok(await isPdf(res), "unsigned agreement PDF");
const k1 = env.DB.raw.prepare("SELECT pdf_key FROM agreements WHERE id = ?").get(ag.id).pdf_key; assert.ok(k1);
res = await P(`/a/${acode}/pdf`); assert.ok(await isPdf(res), "served again from storage");
before = msgs().length;
res = await P(`/a/${acode}/sign`, "POST", form({ name: "Jasmin Spletter", agree: "1", signature: "data:image/png;base64," + "iVBORw0KGgo" + "A".repeat(400), copy: "yes" }));
assert.equal(res.status, 303);
const signedCopy = msgs().slice(before).find((m) => m.type === "Email");
assert.deepEqual(signedCopy.attachments, [ag.link + "/pdf/" + ag.number + "-signed.pdf"]);
res = await P(`/a/${acode}/pdf/${ag.number}-signed.pdf?download=1`);
assert.ok(await isPdf(res)); assert.match(res.headers.get("Content-Disposition"), /^attachment; filename="BPC-A0001-signed.pdf"/);
assert.notEqual(env.DB.raw.prepare("SELECT pdf_key FROM agreements WHERE id = ?").get(ag.id).pdf_key, k1, "signed copy is a new PDF");
page = await (await P(`/a/${acode}`)).text(); assert.match(page, /Download PDF/);
r = await J(tech, "/api/agreements?job=" + tj.id); assert.match(r.agreement.pdfUrl, /-signed\.pdf\?download=1$/);
console.log("✓ agreement: PDF attached to the email, signed copy PDF emailed and downloadable");

console.log("\nALL UPDATE 46 TESTS PASSED");
