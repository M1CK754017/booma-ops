// Update 97: Third Party Report – no customer needed, past recipients, link/unlink any time, starting wording (mites…),
// AI write-up from notes, proposals table + quote, emailed to the recipient through a booma-third-party contact.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, makeAI, aiState } from "./shims.mjs";
stubFetch();
const sent = []; const realFetch = globalThis.fetch;
globalThis.fetch = async (u, init) => { if (String(u).includes("/conversations/messages")) sent.push(JSON.parse(init.body)); return realFetch(u, init); };
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  GHL_CALENDAR_ID: "cal_a", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_tech2", "tech2@b.com", "technician", "Other Tech"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, "PMT14286925");
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com"), tech2 = await login("tech2@b.com");

// ---- the form and its starting wording ----
assert.ok((await J(tech, "/api/forms/templates")).templates.some((t) => t.key === "third-party-report" && t.shortTitle === "Third Party Report"));
const presets = (await J(tech, "/api/presets?template=third-party-report")).presets;
assert.deepEqual(presets.map((p) => p.name), ["Bird mites", "Rodent mites", "Dust mites (allergy)", "Bites reported – no pest found", "Rodent activity", "Bed bugs", "General pest report"]);
console.log("✓ Third Party Report listed, with 7 starting wordings (bird, rodent and dust mites, no pest found, rodents, bed bugs, general)");

// ---- started with no customer, from the bird mites wording ----
let r = await J(tech, "/api/submissions", "POST", { templateKey: "third-party-report", presetId: "pre_tpr_bird_mites" });
assert.equal(r.__status, 201, JSON.stringify(r).slice(0, 200));
const sub = r.submission; let d = sub.data;
assert.equal(sub.customer_id, null);
assert.equal(d.subject, "Bird mite infestation");
assert.match(d.likelyCause, /Indian mynas/);
assert.equal(d.proposals.length, 2); assert.equal(d.proposals[0].priceIncGst, undefined, "prices left blank");
assert.match(d.limitations, /not medical advice/);
console.log("✓ starts without a customer; bird mite wording fills background, cause, 2 proposals (no prices), recommendations and limitations");

// ---- AI write-up ----
r = await J(tech, `/api/submissions/${sub.id}/ai-draft`, "POST", { notes: "short" });
assert.equal(r.__status, 400);
r = await J(tech2, `/api/submissions/${sub.id}/ai-draft`, "POST", { notes: "Tenant reported bites in main bedroom for 2 weeks." });
assert.equal(r.__status, 403, "another technician can't");
r = await J(tech, `/api/submissions/${sub.id}/ai-draft`, "POST", { notes: "Tenant reported bites in main bedroom for 2 weeks. Bird mites on window sill and under eaves, myna nest in roof void above bedroom. Removed nest, treated roof void and bedroom. Seal gap at eave, follow up 14 days.", data: { siteAddress: "12 Smith St, Sandgate QLD 4017", recipientCompany: "Ray White Sandgate" } });
assert.equal(r.__status, 200, JSON.stringify(r));
assert.deepEqual(Object.keys(r.sections).sort(), ["background", "findings", "likelyCause", "recommendations", "workCompleted"]);
assert.match(aiState.lastReportPrompt, /Subject: Bird mite infestation/); assert.match(aiState.lastReportPrompt, /Property: 12 Smith St/); assert.match(aiState.lastReportPrompt, /myna nest/);
console.log("✓ Write it up from my notes: the AI gets the subject, property and notes; returns the five sections");

// ---- fill in and submit ----
const prods = (await J(admin, "/api/settings/products")).products;
d = { ...d, ...r.sections, recipientCompany: "Ray White Sandgate", recipientContact: "Sarah Lee", recipientRole: "Property Manager", recipientEmail: "Sarah.Lee@raywhite.example",
  recipientPhone: "07 3269 0000", recipientRef: "PM-4471", siteAddress: "12 Smith St, Sandgate QLD 4017", clientName: "", attendedDates: "3 December 2026", requestedBy: "Sarah Lee",
  pestsFound: ["Bird mites"], severity: "Moderate",
  products: [{ productId: prods[0].id, area: ["Internal", "Roof void"], rate: "10 mL per L", whereTreated: "Main bedroom and roof void above", totalApplied: 2, unit: "L" }],
  proposals: [{ ...d.proposals[0], priceIncGst: 385 }, { ...d.proposals[1], priceIncGst: 220 }] };
r = await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: d });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 400));
assert.equal(r.submission.report_number, "TPR-000001");
const chem = env.DB.raw.prepare("SELECT site_address, rate FROM chemical_applications WHERE submission_id = ?").all(sub.id);
assert.equal(chem.length, 1); assert.equal(chem[0].site_address, "12 Smith St, Sandgate QLD 4017");
const tp = (await J(tech, "/api/third-parties")).thirdParties;
assert.equal(tp.length, 1); assert.equal(tp[0].company, "Ray White Sandgate"); assert.equal(tp[0].email, "sarah.lee@raywhite.example");
console.log("✓ submitted as TPR-000001; products in the chemical register; Ray White remembered as a past recipient");

// ---- the report ----
const html = await (await worker.fetch(new Request(`https://t/reports/${sub.id}`, { headers: { Cookie: tech } }), env, ctx)).text();
assert.match(html, /<h1>Pest Report<\/h1><div class="subtitle">Bird mite infestation<\/div>/);
assert.match(html, /Prepared for<\/span><span class="v">Ray White Sandgate<span class="cv-role"> · Attn Sarah Lee, Property Manager<\/span><span class="cv-role"> · Your ref PM-4471/);
assert.match(html, /<th class="num">Price \(incl GST\)<\/th>/); assert.match(html, /Option A – Nest removal and mite treatment/); assert.match(html, /\$385\.00/);
assert.match(html, /<h2>Limitations<\/h2>/); assert.match(html, /The myna nest in the roof void/);
const got = await J(tech, `/api/submissions/${sub.id}`);
assert.equal(got.submission.pdfName, "Ray White Sandgate - 12 Smith St Sandgate - Third Party Report TPR-000001.pdf");
const list = await J(admin, "/api/submissions?status=submitted");
assert.equal((list.submissions || []).find((x) => x.id === sub.id)?.client_name, "Ray White Sandgate");
console.log("✓ report: subject on the cover, prepared for the agent (attn + their ref), proposals priced incl GST; file named after the agent; listed by recipient");

// ---- link and unlink, any time ----
r = await J(tech2, `/api/submissions/${sub.id}/links`, "PUT", { ghlContactId: "c_jasmin" });
assert.equal(r.__status, 403);
r = await J(tech, `/api/submissions/${sub.id}/links`, "PUT", { appointmentId: "appt_x" });
assert.equal(r.__status, 400, "a job needs a customer first");
r = await J(tech, `/api/submissions/${sub.id}/links`, "PUT", { ghlContactId: "c_jasmin" });
assert.equal(r.__status, 200); assert.match(r.message, /Linked to Jasmin/);
const custId = r.customer.id;
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, title, job_date, job_seq) VALUES ('appt_1', 'c_jasmin', 'Mite treatment', '2026-12-03', 7)").run();
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, title, job_date) VALUES ('appt_other', 'c_other', 'Someone else', '2026-12-03')").run();
assert.equal((await J(tech, `/api/submissions/${sub.id}/links`, "PUT", { appointmentId: "appt_other" })).__status, 400, "another customer's job refused");
r = await J(tech, `/api/submissions/${sub.id}/links`, "PUT", { appointmentId: "appt_1" });
assert.equal(r.__status, 200);
const linked = (await J(tech, `/api/submissions/${sub.id}`)).submission;
assert.equal(linked.customer.name.split(" ")[0], "Jasmin"); assert.equal(linked.job.title, "Mite treatment"); assert.ok(linked.job.jobNumber);
const timeline = await J(admin, `/api/customers/${custId}/timeline`).catch(() => null);
r = await J(admin, `/api/submissions/${sub.id}/links`, "PUT", { customerId: null });
assert.equal(r.__status, 200); const un = (await J(tech, `/api/submissions/${sub.id}`)).submission;
assert.equal(un.customer_id, null); assert.equal(un.appointment_id, null, "unlinking the customer unlinks the job too");
await J(tech, `/api/submissions/${sub.id}/links`, "PUT", { ghlContactId: "c_jasmin" });
console.log("✓ link a customer and their job after submitting; other customers' jobs refused; unlink clears both");

// ---- send to the agent ----
r = await J(tech, `/api/submissions/${sub.id}/send`, "POST", { method: "email" });
assert.equal(r.__status, 200, JSON.stringify(r));
assert.equal(r.sentTo, "sarah.lee@raywhite.example");
const up = ghlState.upserts.at(-1);
assert.deepEqual(up.tags, ["booma-third-party"]); assert.equal(up.companyName, "Ray White Sandgate"); assert.equal(up.firstName, "Sarah");
const m = sent.at(-1);
assert.equal(m.contactId, "c_staff_sarah.lee"); assert.equal(m.type, "Email");
assert.match(m.subject, /Bird mite infestation – 12 Smith St, Sandgate QLD 4017 \(your ref PM-4471\) – TPR-000001/);
assert.match(m.attachments[0], /\/pdf\/Ray-White-Sandgate-12-Smith-St-Sandgate-Third-Party-Report-TPR-000001\.pdf$/);
assert.match(m.html, /Hi Sarah/);
const upserts = ghlState.upserts.length;
await J(tech, `/api/submissions/${sub.id}/send`, "POST", { method: "email" });
assert.equal(ghlState.upserts.length, upserts, "the HighLevel contact is made once");
console.log("✓ emailed to the agent with the PDF through a HighLevel contact tagged booma-third-party (made once)");

// ---- proposals → quote ----
assert.equal((await J(tech, `/api/submissions/${sub.id}/quote`, "POST", {})).__status, 403, "office/admin only");
r = await J(admin, `/api/submissions/${sub.id}/quote`, "POST", { for: "recipient" });
assert.equal(r.__status, 201, JSON.stringify(r));
const quote = (await J(admin, `/api/quotes/${r.quote.id}`)).quote;
assert.equal(quote.options.length, 2);
assert.equal(quote.options[0].name, "Nest removal and mite treatment"); assert.equal(quote.options[0].lineItems[0].unitPrice, 385);
assert.match(quote.intro, /TPR-000001 \(your ref PM-4471\)/);
const agentCust = env.DB.raw.prepare("SELECT c.name, c.kind FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.id = ?").get(r.quote.id);
assert.deepEqual({ ...agentCust }, { name: "Ray White Sandgate", kind: "business" });
assert.equal((await J(admin, `/api/submissions/${sub.id}/quote`, "POST", { for: "recipient" })).__status, 409, "one quote per report");
console.log("✓ proposals → draft quote " + r.quote.quote_number + " for Ray White (a business customer), prices incl GST, refers to the report");

// ---- a second report picks the same recipient; a draft with no proposals can't be quoted ----
r = await J(admin, "/api/submissions", "POST", { templateKey: "third-party-report", ghlContactId: "c_jasmin" });
assert.equal(r.submission.data.siteAddress.length > 0, true, "address from the customer");
assert.equal((await J(admin, `/api/submissions/${r.submission.id}/quote`, "POST", {})).__status, 409);
console.log("\nAll update 97 checks passed.");
