// Update 126: Conquest job sheets → work orders → the company's customers and bookings (made-up people only).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, makeAI, stubFetch, ghlState, outbound } from "./shims.mjs";
import * as fakeImap from "./fake-imap.mjs";
import { makeJobSheets, makeInvoice, SAMPLE } from "./fixtures/jobsheet-pdf.mjs";
stubFetch();
await fakeImap.start(1996); globalThis.__fakeImapPort = 1996;
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { pdfPages } = await import(ROOT + "/src/lib/pdftext.js");
const { readJobSheets, phoneOf, splitAddress, reportsFor } = await import(ROOT + "/src/lib/jobsheets.js");
const { inboxCron } = await import(ROOT + "/src/lib/inbox.js");
const { runReminders } = await import(ROOT + "/src/routes/reminders.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), AI: makeAI(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "w".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_EMAIL: "admin@boomapests.com.au", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name, ghl] of [["u_admin", "michael@boomapests.com.au", "admin", "Michael Johnson", "u_mj"], ["u_off", "office@b.com", "office", "Sarah Office", null], ["u_tech", "tech@b.com", "technician", "Sam Nguyen", "u_sam"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, ghl);
env.DB.raw.prepare("INSERT INTO companies (id, name, email, report_email) VALUES ('co_cq','Conquest Pest and Termite Control','admin@conquestpests.example','reports@conquestpests.example')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; } return Object.assign(j, { __status: r.status, __type: r.headers.get("Content-Type") }); };
const upload = async (c, files, companyId = "co_cq") => { const fd = new FormData(); fd.set("companyId", companyId); for (const [name, bytes] of files) fd.append("files", new Blob([bytes], { type: "application/pdf" }), name);
  const r = await worker.fetch(new Request("https://t/api/work-orders/upload", { method: "POST", headers: { Cookie: c }, body: fd }), env, ctx); return Object.assign(await r.json(), { __status: r.status }); };
const admin = await login("michael@boomapests.com.au"), office = await login("office@b.com"), tech = await login("tech@b.com");
const q = (sql, ...a) => env.DB.raw.prepare(sql).all(...a).map((r) => ({ ...r }));
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

// ---------- reading ----------
const sheets = await makeJobSheets(SAMPLE);
const jobs = readJobSheets(await pdfPages(sheets));
ok(jobs.length === 4 && jobs.map((j) => j.jobNumber).join() === "26345/1,26443/1,27332/1,27320/1", "4 jobs with their job numbers");
const j1 = jobs[0];
ok(j1.date === "2026-12-18" && j1.start === "07:30" && j1.end === "10:00" && j1.technician === "Michael Johnson", "date, time window and technician: " + j1.technician);
ok(j1.firstName === "Harriet" && j1.lastName === "Mockington" && j1.address.full === "4 Example Crescent, Albany Creek QLD 4035", "name and address tidied: " + j1.address.full);
ok(j1.phones[0] === "0491 570 006" && j1.phones[1] === "(07) 3405 0000" && j1.email === "harriet@example.com", "mobile first, a Brisbane landline gets its area code");
ok(/Side gate will be open\. Nick will be home by 12\.30$/.test(j1.instructions) && /rodent and wasp service\) to premises$/.test(j1.service), "multi-line service and instructions joined");
ok(j1.fee.total === 475 && j1.fee.ex === 431.82 && j1.type === "Special" && j1.duration === "2.5 Hours", "fee, type, duration");
ok(JSON.stringify(jobs.map((j) => j.reports)) === JSON.stringify([["termite-inspection-report", "pest-service-report"], ["termite-inspection-report", "pest-service-report"], ["pest-service-report"], ["termite-inspection-report"]]),
  "reports suggested: Special → both, Redo → pest, Term → termite");
ok(jobs[2].lastName === "Ruddock Smith" && jobs[2].address.street === "61 Demo Street" && jobs[2].title === "Redo – cockroaches", "capitals tidied; redo titled");
ok(phoneOf("34806512").number === "(07) 3480 6512" && splitAddress("1 A ST, B, NSW 2000").state === "NSW" && reportsFor("Term", "") [0] === "termite-inspection-report", "helpers");

// ---------- upload: sheets + an invoice ----------
ok((await upload(tech, [["s.pdf", sheets]])).__status === 403, "technicians can't upload job sheets");
ok((await upload(admin, [["s.pdf", sheets]], "")).__status === 400, "the company must be chosen");
const notSheet = await makeInvoice([["Hello there", "Nothing to see"]]);
ok((await upload(admin, [["x.pdf", notSheet]])).__status === 422, "a PDF with no job sheets is refused with a reason");
const invoice = await makeInvoice([["Conquest Pest and Termite Control", "TAX INVOICE 88812", "Job No: 27320", "Annie Placeholder, 6 Mock Court", "Total $275.00"],
  ["Conquest Pest and Termite Control", "TAX INVOICE 88813", "Ruddock Smith – 61 Demo Street", "Total $0.00"]]);
let r = await upload(office, [["Michaels job sheets.pdf", sheets], ["Invoices.pdf", invoice]]);
ok(r.__status === 201 && r.jobs === 4 && r.invoices === 2, "uploaded: 4 jobs, 2 invoices matched (by job number, and by surname + street number): " + JSON.stringify(r));
const woId = r.id;
r = await J(office, "/api/work-orders");
const wo = r.workOrders[0];
ok(r.__status === 200 && wo.companyName.startsWith("Conquest") && wo.jobs.length === 4 && wo.jobs.every((j) => j.status === "new") && wo.files.length === 2, "listed for the office");
ok(r.technicians.some((t) => t.id === "u_mj"), "technicians to choose from");
const byNum = (n) => wo.jobs.find((j) => j.jobNumber === n);
ok(byNum("27320/1").invoice.pages.join() === "1" && byNum("27332/1").invoice.pages.join() === "2" && !byNum("26345/1").invoice, "each invoice page on its job");
ok((await J(tech, "/api/work-orders")).__status === 403, "technicians don't see the work orders list");
const h = await J(admin, "/api/home");
ok(h.attention.workOrderJobs === 4, "Home: 4 jobs to set up");
const ag = await J(admin, "/api/agents");
ok(ag.waiting.workOrders === 4 && ag.waiting.operations >= 4, "AI team › Operations is waiting on them");

// ---------- create one (with a fix), then the rest ----------
const evBefore = ghlState.events.length, custBefore = q("SELECT COUNT(*) n FROM customers")[0].n;
r = await J(office, `/api/work-orders/jobs/${byNum("26345/1").id}/create`, "POST", { edits: { instructions: "Side gate open; Nick home by 12.30" } });
ok(r.__status === 200 && r.appointmentId && r.technicianId === "u_mj" && !r.reusedCustomer, "created: booked with Michael (matched by name): " + JSON.stringify(r));
const cust = q("SELECT * FROM customers WHERE id = ?", r.customerId)[0];
ok(cust.owner_company_id === "co_cq" && cust.name === "Harriet Mockington" && !cust.lead_source, "the customer is Conquest's (no lead source)");
const made = ghlState.created.find((c) => c.id === cust.ghl_contact_id);
ok(made && made.tags.includes("booma-subcontract") && made.phone === "+61491570006" && made.address1 === "4 Example Crescent" && made.city === "Albany Creek", "HighLevel contact tagged booma-subcontract, mobile and address");
const ev = ghlState.events.find((e) => e.id === r.appointmentId);
ok(ev && ev.calendarId === "cal_a" && ev.appointmentStatus === "confirmed" && ev.assignedUserId === "u_mj" && /^2026-12-18T07:30:00\+10:00$/.test(ev.startTime) && /10:00:00/.test(ev.endTime), "booked 7:30–10:00, confirmed");
ok(/Termite inspection \+ pest service – Harriet Mockington \(Conquest #26345\/1\)/.test(ev.title), "title says what and whose: " + ev.title);
const bookBody = outbound.filter((o) => o.url.endsWith("/calendars/events/appointments")).pop().body;
ok(/Instructions: Side gate open; Nick home by 12\.30/.test(bookBody.notes) && /Other phone: \(07\) 3405 0000/.test(bookBody.notes) && /Conquest's fee: \$475\.00 incl GST/.test(bookBody.notes), "notes: instructions (as fixed), other phone, Conquest's fee");
ok(q("SELECT COUNT(*) n FROM job_records WHERE appointment_id = ?", r.appointmentId)[0].n === 1, "a Booma job record");
ok((await J(office, `/api/work-orders/jobs/${byNum("26345/1").id}/create`, "POST", {})).__status === 409, "can't create the same job twice");
r = await J(office, `/api/work-orders/${woId}/create-all`, "POST", {});
ok(r.created === 3 && r.failed === 0, "Create all: the other 3");
ok(ghlState.events.length === evBefore + 4 && q("SELECT COUNT(*) n FROM customers")[0].n === custBefore + 4, "4 bookings, 4 customers");
ok(q("SELECT status FROM work_orders WHERE id = ?", woId)[0].status === "done" && (await J(admin, "/api/home")).attention.workOrderJobs === 0, "work order done; Home clear");

// ---------- the job window ----------
const appt = q("SELECT appointment_id FROM work_order_jobs WHERE job_number = '27320/1'")[0].appointment_id;
const anne = q("SELECT ghl_contact_id FROM customers WHERE name = 'Annie Placeholder'")[0].ghl_contact_id;
r = await J(tech, `/api/schedule/${appt}/paperwork?contactId=${anne}&title=x`);
ok(r.workOrder && r.workOrder.jobNumber === "27320/1" && r.workOrder.reports.join() === "termite-inspection-report" && r.workOrder.invoice && r.workOrder.invoice.pages.join() === "1", "job window: Conquest job, suggested report, invoice to print");
const file = await J(tech, "/api/work-orders/files/" + r.workOrder.invoice.fileId);
ok(file.__status === 200 && file.__type === "application/pdf" && String(file.raw || "").startsWith("%PDF"), "the technician can open the invoice PDF");

// ---------- a re-sent sheet: same → already set up; new time → changed, then moved ----------
const moved = SAMPLE.map((s) => (s.number === "27332" ? { ...s, time: "12:00 - 13:00" } : s));
r = await upload(admin, [["again.pdf", await makeJobSheets(moved)]]);
const wo2 = (await J(admin, "/api/work-orders")).workOrders.find((w) => w.id === r.id);
ok(wo2.jobs.filter((j) => j.status === "duplicate").length === 3 && wo2.jobs.find((j) => j.jobNumber === "27332/1").status === "changed", "re-sent: 3 already set up, 1 changed");
const ch = wo2.jobs.find((j) => j.status === "changed");
ok(/Was 2026-12-18 13:30–14:30/.test(ch.note), "it says what it was: " + ch.note);
r = await J(office, `/api/work-orders/jobs/${ch.id}/apply-change`, "POST");
const evMoved = ghlState.events.find((e) => e.id === ch.appointmentId);
ok(r.__status === 200 && /T12:00:00\+10:00$/.test(evMoved.startTime) && /T13:00:00\+10:00$/.test(evMoved.endTime), "Move booking: now 12:00–1:00");
ok(ghlState.events.length === evBefore + 4, "no new booking for a re-sent sheet");

// ---------- the same customer again: reused, still Conquest's ----------
const next = [{ ...SAMPLE[0], number: "28001", time: "08:00 - 09:00", type: "Redo", service: ["Redo service for Ants."], fee: ["0.00", "0.00", "0.00"] }];
r = await upload(admin, [["next.pdf", await makeJobSheets(next, { date: "08/01/27" })]]);
const wj = (await J(admin, "/api/work-orders")).workOrders.find((w) => w.id === r.id).jobs[0];
r = await J(admin, `/api/work-orders/jobs/${wj.id}/create`, "POST", { technicianId: "u_sam" });
ok(r.reusedCustomer && r.customerId === cust.id && r.technicianId === "u_sam", "same phone → the same Conquest customer; technician changed on the card");

// ---------- skip / put back ----------
r = await upload(admin, [["skip.pdf", await makeJobSheets([{ ...SAMPLE[1], number: "29999" }])]]);
const sj = (await J(admin, "/api/work-orders")).workOrders.find((w) => w.id === r.id).jobs[0];
ok((await J(admin, `/api/work-orders/jobs/${sj.id}/skip`, "POST")).__status === 200 && q("SELECT status FROM work_orders WHERE id = ?", r.id)[0].status === "done", "Skip: the work order closes");
ok((await J(admin, `/api/work-orders/jobs/${sj.id}/restore`, "POST")).__status === 200 && q("SELECT status FROM work_order_jobs WHERE id = ?", sj.id)[0].status === "new", "Put back");

// ---------- Booma sends Conquest's customers nothing ----------
const nOut = outbound.filter((o) => o.url.endsWith("/conversations/messages")).length;
await J(admin, "/api/settings/reminders/on", "PUT", { on: true });
await runReminders(env, "https://t", { now: Date.parse("2026-12-17T09:05:00+10:00") });
ok(outbound.filter((o) => o.url.endsWith("/conversations/messages")).length === nOut, "no reminder texts to Conquest's customers the day before");
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
ok(!r.items.some((i) => i.kind === "message"), "Coming up shows no texts for them either");

// ---------- from the Inbox: Conquest emails contact@ ----------
fakeImap.addUser("contact@boomapests.com.au", "pw-c");
await J(admin, "/api/inbox/settings", "PUT", { mailboxes: [{ address: "contact@boomapests.com.au", password: "pw-c" }], server: "ventraip.email", port: 993, on: true });
const b64 = (u8) => Buffer.from(u8).toString("base64").replace(/.{76}/g, "$&\r\n");
const email = [
  "From: Conquest Admin <admin@conquestpests.example>", "To: contact@boomapests.com.au", "Subject: Michaels job sheets 9 January 2027", "Message-ID: <js-1@conquestpests.example>", "Date: Thu, 07 Jan 2027 13:30:00 +1000",
  'Content-Type: multipart/mixed; boundary="xx"', "", "--xx", "Content-Type: text/plain", "", "Hi Michael, job sheets attached.", "--xx",
  'Content-Type: application/pdf; name="Michaels_job_sheets_9_January_2027.pdf"', "Content-Transfer-Encoding: base64", 'Content-Disposition: attachment; filename="Michaels_job_sheets_9_January_2027.pdf"', "",
  b64(await makeJobSheets([{ ...SAMPLE[3], number: "30123" }, { ...SAMPLE[1], number: "30124", name: "Bea NEWPERSON", phone: "0491571266" }], { date: "09/01/27", day: "SAT" })), "--xx--", ""].join("\r\n");
fakeImap.addMail("contact@boomapests.com.au", "INBOX", email);
const cr = await inboxCron(env, new Date(), { force: true });
if (process.env.DEBUG) console.log(JSON.stringify(cr), JSON.stringify(q("SELECT * FROM inbox_state")), fakeImap.imap.log.slice(-8));
await inboxCron(env, new Date(), { force: true });
const em = q("SELECT * FROM inbox_messages WHERE subject LIKE 'Michaels job sheets 9%'")[0];
const ewo = q("SELECT * FROM work_orders WHERE inbox_message_id = ?", em.id);
ok(em.category === "company" && ewo.length === 1, "the Inbox handed the email to Work orders (once, though it checked twice)");
ok(q("SELECT COUNT(*) n FROM work_order_jobs WHERE work_order_id = ?", ewo[0].id)[0].n === 2 && /2 jobs read/.test(em.summary) && em.status === "done", "2 jobs read; the email says so and isn't waiting for a reply");
ok(fakeImap.imap.log.some((l) => /^FULL /.test(l)), "the whole email was fetched only for this one (BODY.PEEK – stays unread)");
r = await J(admin, "/api/inbox/messages/" + em.id);
ok(r.workOrder && r.workOrder.jobs === 2, "the email links to its work order");
console.log(`\nupdate 126 API checks passed (${pass})`);
process.exit(0);
