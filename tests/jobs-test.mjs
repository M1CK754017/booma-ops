import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { seriesDates } = await import(new URL("../src/routes/jobs.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, redirect: "manual", headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json(); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();
// a weekday at least a week out, to book on
let day = plusD(today, 7); while ([0, 6].includes(dow(day))) day = plusD(day, 1);

// ---- recurring date rules
for (const [f, n] of [["yearly", 10], ["quarterly", 20], ["monthly", 24], ["weekly", 52], ["6-monthly", 10]]) {
  const ds = seriesDates("2026-11-19", f, n);
  assert.equal(ds.length, n); assert.ok(ds.every((d) => d.length === 10 && ![0, 6].includes(dow(d)) && dow(d) === 4), f + " all Thursdays");
  for (let k = 1; k < n; k++) assert.ok(ds[k] > ds[k - 1]);
}
const y = seriesDates("2026-11-19", "yearly", 10);
assert.ok(y.every((d) => { const md = d.slice(5); return md >= "11-15" && md <= "11-23"; }), "yearly stays near 19 Nov: " + y.join(","));
assert.deepEqual(seriesDates("2026-11-21", "yearly", 2)[0], "2026-11-20", "Saturday start moves to Friday");
console.log("✓ dates: same weekday, never a weekend, no drift. Yearly:", y.map((d) => d.slice(5)).join(" "));

// ---- settings matched by name
let s = (await J(admin, "/api/settings/jobs")).settings;
assert.deepEqual([s.pipelineName, s.bookedStageName, s.completedStageName, s.reviewTag, s.nurtureTag], ["Quotes", "Booked - Job Confirmed", "Job Completed", "review-request-ready", "service-completed-12-month-nurture"]);
assert.equal((await call(tech, "/api/settings/jobs", "PUT", {})).status, 403);
console.log("✓ settings found the Quotes pipeline and stages by name; tags default as agreed");

// ---- book confirmed -> opportunity created in Booked; not-confirmed -> no pipeline
let r = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Quarterly pest – Spletter", date: day, start: "09:00", end: "10:00", technicianId: "u_mj", calendarId: "cal_a" });
assert.equal(r.__status, 201); assert.deepEqual(r.pipeline, { ok: true, action: "created" });
assert.deepEqual(ghlState.opps.map((o) => [o.contactId, o.pipelineId, o.pipelineStageId]), [["c_jasmin", "pl_q", "st_booked"]]);
const firstId = r.id;
r = await J(admin, "/api/schedule", "POST", { contactId: "c_other", title: "Maybe job", date: day, start: "13:00", technicianId: "u_mj", calendarId: "cal_a", status: "new" });
assert.equal(r.pipeline, null); assert.equal(ghlState.events.find((e) => e.id === r.id).appointmentStatus, "new");
console.log("✓ confirmed booking moved the customer to Booked - Job Confirmed (new opportunity); 'not yet' booking left the pipeline alone");

// ---- recurring series (quarterly x 4) with a clash on job 2
const dates = (await J(admin, "/api/schedule/series/preview", "POST", { date: day, frequency: "quarterly", count: 4 })).dates;
ghlState.events.push({ id: "e_clash", calendarId: "cal_b", title: "Termite inspection", startTime: dates[1] + "T08:30:00+10:00", endTime: dates[1] + "T10:15:00+10:00", appointmentStatus: "confirmed", assignedUserId: "u_mj", contactId: "c_x" });
r = await J(admin, "/api/schedule/series", "POST", { appointmentId: firstId, contactId: "c_jasmin", calendarId: "cal_a", technicianId: "u_mj", title: "Quarterly pest – Spletter", date: day, start: "09:00", end: "10:00", frequency: "quarterly", count: 4 });
assert.equal(r.__status, 201); const seriesId = r.seriesId; assert.deepEqual(r.dates, dates);
const made = [];
for (let i = 1; i < 4; i++) made.push(await J(admin, `/api/schedule/series/${seriesId}/jobs`, "POST", { index: i, date: dates[i] }));
assert.deepEqual(made.map((m) => [m.start, m.moved]), [["10:15", true], ["09:00", false], ["09:00", false]]);
const ev2 = ghlState.events.find((e) => e.id === made[0].id);
assert.equal(ev2.appointmentStatus, "new"); assert.match(ev2.notes, /Recurring job 2 of 4.*Not confirmed/s); assert.equal(ev2.assignedUserId, "u_mj");
assert.equal((await J(admin, `/api/schedule/series/${seriesId}/jobs`, "POST", { index: 1 })).already, true);
assert.equal((await J(admin, "/api/schedule/series", "POST", { appointmentId: firstId, contactId: "c_jasmin", date: day, start: "09:00", frequency: "yearly", count: 3 })).__status, 409);
console.log("✓ series: 3 more jobs, not confirmed; job 2 clashed with an 8:30–10:15 job so it went to 10:15 (next in sequence); no double series");
let sch = await J(admin, `/api/schedule?from=${dates[1]}&to=${dates[1]}`);
const j2 = sch.jobs.find((x) => x.id === made[0].id);
assert.deepEqual([j2.seriesIndex, j2.seriesCount, j2.frequency, j2.status, j2.calendarId], [1, 4, "quarterly", "new", "cal_a"]);
// confirming it moves the pipeline (already in Booked -> "already")
r = await J(admin, "/api/schedule/" + made[0].id, "PUT", { status: "confirmed", contactId: "c_jasmin", title: "Quarterly pest – Spletter" });
assert.deepEqual(r.pipeline, { ok: true, action: "already" });
console.log("✓ schedule shows job 2 of 4 (quarterly, not confirmed); confirming it keeps the customer in Booked");

// ---- a report on the job day using a SAGR product (follow-up 35 days)
let p = await J(admin, "/api/settings/products", "POST", { name: "Ratsak Fast Action Blocks", active_constituent: "Brodifacoum 0.05 g/kg", default_unit: "Blocks", followup_days: 35 });
assert.equal(p.product.followup_days, 35); const sagr = p.product.id;
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const sub = (await J(admin, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).submission;
const data = { ...sub.data, serviceDate: day, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 25, baitStationsServiced: "No",
  products: [...(sub.data.products || []), { productId: sagr, area: ["External"], rate: "1 block", totalApplied: 4, unit: "Blocks" }] };
r = await J(admin, `/api/submissions/${sub.id}/submit`, "POST", { data }); assert.equal(r.__status, 200, JSON.stringify(r));
const info = await J(admin, `/api/schedule/${firstId}/complete-info?contactId=c_jasmin&date=${day}&title=Quarterly%20pest`);
const d = info.defaults;
assert.equal(d.submissionId, sub.id); assert.equal(d.serviceType, "General pest control"); assert.equal(d.review, true);
assert.equal(d.nextDue, plusD(day, 0).slice(0, 4) && seriesDates(day, "quarterly", 2)[1].slice(0, 7) <= d.nextDue.slice(0, 7) ? d.nextDue : "x");
assert.match(d.followUp.reason, /Ratsak.*35 days/); assert.equal(d.followUp.due, plusD(day, 35));
assert.ok(d.followUp.date <= plusD(day, 29) && d.followUp.date >= plusD(day, 26) && ![0, 6].includes(dow(d.followUp.date)), "follow-up ~day 28 on a weekday: " + d.followUp.date);
console.log("✓ complete-info: found report", r.submission?.report_number || "", "· next due", d.nextDue, "· follow-up", d.followUp.date, "due by", d.followUp.due);

// ---- complete
ghlState.events.find((e) => e.id === firstId).startTime = day + "T09:00:00+10:00";
r = await J(admin, `/api/schedule/${firstId}/complete`, "POST", { contactId: "c_jasmin", title: "Quarterly pest – Spletter", completedOn: day, nextDue: d.nextDue, serviceType: d.serviceType,
  submissionId: sub.id, review: true, nurture: true, pipeline: true, followUp: { date: d.followUp.date, start: "09:00", due: d.followUp.due, reason: d.followUp.reason, technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Rd" } });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.equal(r.allOk, true, JSON.stringify(r.results));
console.log("  steps:", r.results.map((x) => (x.ok ? "✓ " : "✗ ") + x.step + (x.detail ? " (" + x.detail + ")" : "")).join(" | "));
assert.equal(ghlState.events.find((e) => e.id === firstId).appointmentStatus, "showed");
assert.deepEqual(ghlState.tagsAdded.pop(), { contactId: "c_jasmin", tags: ["review-request-ready", "service-completed-12-month-nurture"] });
assert.equal(ghlState.opps[0].pipelineStageId, "st_done");
const cf = ghlState.contactUpdates.pop().body.customFields; assert.deepEqual(cf.map((c) => c.fieldValue), ["General pest control", day, d.nextDue]);
const fuEv = ghlState.events.find((e) => e.id === r.followUp.id);
assert.match(fuEv.title, /^Follow-up – /); assert.equal(fuEv.appointmentStatus, "new"); assert.match(fuEv.notes, /due by/);
sch = await J(admin, `/api/schedule?from=${day}&to=${day}`); assert.equal(sch.jobs.find((x) => x.id === firstId).completed, true);
sch = await J(admin, `/api/schedule?from=${r.followUp.date}&to=${r.followUp.date}`); const fj = sch.jobs.find((x) => x.id === r.followUp.id);
assert.deepEqual([fj.kind, fj.followupDue], ["followup", d.followUp.due]);
console.log("✓ completed: appointment Showed, both tags, Job Completed stage, contact service fields, follow-up booked (not confirmed)");

// ---- later job in the series: review off by default; pipeline failure doesn't stop the rest
const info2 = await J(admin, `/api/schedule/${made[0].id}/complete-info?contactId=c_jasmin&date=${dates[1]}`);
assert.equal(info2.defaults.review, false); assert.match(info2.defaults.reviewNote, /first job/);
ghlState.oppsFail = true;
r = await J(admin, `/api/schedule/${made[0].id}/complete`, "POST", { contactId: "c_jasmin", completedOn: dates[1], serviceType: "General pest control", review: false, nurture: true, pipeline: true });
assert.equal(r.allOk, false); const bad = r.results.find((x) => !x.ok); assert.match(bad.detail, /Opportunities permissions/);
assert.deepEqual(ghlState.tagsAdded.pop().tags, ["service-completed-12-month-nurture"]);
ghlState.oppsFail = false;
console.log("✓ job 2: review untick by default (first job only); missing pipeline permission reported, other steps done:", bad.detail);

// ---- stop the series from job 3
r = await J(admin, `/api/schedule/series/${seriesId}/stop`, "POST", { fromIndex: 2 });
assert.deepEqual(r.jobs.map((x) => x.series_index), [2, 3]);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM job_records WHERE series_id = ?").get(seriesId).n, 2);
console.log("✓ stop series from job 3: 2 jobs returned to cancel; jobs 1–2 untouched");
assert.equal((await call(tech, `/api/schedule/${firstId}/complete`, "POST", { contactId: "c_jasmin", completedOn: day, serviceType: "x" })).status, 403);

// ---- invoice issue date
const back = plusD(today, -10);
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, issuedOn: back, reference: "Backdated", lineItems: [{ description: "General pest", quantity: 1, unitPrice: 220 }] });
assert.equal(r.__status, 201, JSON.stringify(r)); assert.equal(r.invoice.issued_on, back);
const xp = xeroState.invoices[xeroState.invoices.length - 1]; assert.equal(xp.sent.Date, back, JSON.stringify(xp.sent));
assert.equal(r.invoice.due_date, plusD(back, 3));
assert.equal((await J(admin, "/api/invoices", "POST", { customerId: cust.id, issuedOn: plusD(today, 90), lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] })).__status, 400);
r = await J(admin, "/api/invoice-drafts", "POST", { customerId: cust.id, issuedOn: plusD(today, 2), lineItems: [{ description: "Rodent follow-up", quantity: 1, unitPrice: 150 }] });
assert.equal(r.draft.issued_on, plusD(today, 2));
console.log("✓ invoice issue date: backdated", back, "sent to Xero as the invoice date, due 3 days later; drafts keep their issue date");

// ---- quotes: withdraw, public page, reopen; delete draft
const q = (await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Rodent proofing", options: [{ lineItems: [{ description: "Seal entry points", quantity: 1, unitPrice: 600 }] }] })).quote;
const sent = await J(admin, `/api/quotes/${q.id}/send`, "POST", { method: "link" });
r = await J(admin, `/api/quotes/${q.id}/withdraw`, "POST", {}); assert.equal(r.quote.status, "withdrawn");
const page = await (await worker.fetch(new Request(sent.link), env, ctx)).text(); assert.match(page, /no longer available/);
const acc = await worker.fetch(new Request(sent.link + "/accept", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "option=0&name=Jas" }), env, ctx);
assert.equal(env.DB.raw.prepare("SELECT status FROM quotes WHERE id = ?").get(q.id).status, "withdrawn");
assert.equal((await J(admin, `/api/quotes?status=withdrawn`)).quotes.length, 1);
assert.equal((await J(admin, `/api/quotes/${q.id}/withdraw`, "POST", {})).__status, 409);
r = await J(admin, `/api/quotes/${q.id}/reopen`, "POST", {}); assert.equal(r.quote.status, "sent");
const q2 = (await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Draft to delete", options: [{ lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] }] })).quote;
assert.equal((await call(admin, "/api/quotes/" + q2.id, "DELETE")).status, 200);
console.log("✓ quote withdrawn: customer link says no longer available, accepting does nothing; reopened; draft quote deleted");

// ---- home income
await J(admin, `/api/quotes/${q.id}/accept`, "POST", { option: 0, name: "Jasmin" });
const h = await J(admin, "/api/home");
assert.deepEqual([h.money.draftInvoices, h.money.draftInvoicesCount, h.money.acceptedToInvoice, h.money.acceptedToInvoiceCount], [150, 1, 600, 1]);
assert.equal(h.money.months[5].coming, 750);
console.log("✓ home income: draft invoices $150, accepted quotes to invoice $600, this month's bar shows $750 coming");
console.log("JOBS TESTS PASSED");
