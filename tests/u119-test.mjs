// Update 119: revenue account on every invoice line + revenue by account; lead sources (picked, from HighLevel, bulk) + report + spend;
// invoice linking from reports and "Show all"; "No need to send" for reports and setting the company after submitting.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, xeroState, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { guessLeadSource } = await import(new URL("../src/routes/leads.js", import.meta.url).pathname);
const { applyLineAccounts } = await import(new URL("../src/lib/items.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Olivia Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const run = (sql, ...a) => env.DB.raw.prepare(sql).run(...a);
const row = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

// ================= Part 1: revenue accounts =================
{
  const items = new Map([["BPC-GP-STD", { sales_account: "1000" }]]);
  const lines = [{ description: "GP", unitPrice: 229, itemCode: "BPC-GP-STD" }, { description: "Typed", unitPrice: 50, accountCode: "1006" }, { description: "Less deposit", unitPrice: -100 }, { description: "No acc", unitPrice: 10 }];
  const missing = applyLineAccounts(lines, items);
  ok(lines[0].accountCode === "1000" && lines[1].accountCode === "1006" && lines[2].accountCode === "1000" && missing.join() === "3", "line accounts: item's, chosen, a 'less' line follows the first line, missing reported");
}
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
// Before the price list has accounts nothing is required (no change for Booma until the list is loaded).
let r = await J(admin, "/api/revenue-accounts");
ok(r.required === false, "no accounts required until the price list carries sales accounts");
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, requireAccounts: true, lineItems: [{ description: "Typed line", quantity: 1, unitPrice: 100 }] });
ok(r.__status === 201 || r.__status === 200, "typed line still allowed while no price list accounts: " + r.__status);
ok(!xeroState.invoices.at(-1).sent.LineItems[0].AccountCode || xeroState.invoices.at(-1).sent.LineItems[0].AccountCode === "200", "…and goes to the default account");
// Load two items with accounts (as the Paste a table would)
const paste = "Item code\tItem name\tSales account\tPricing basis\tPrice incl GST\nBPC-GP-STD\tGeneral Pest Control - Standard\t1000\tFixed\t$229.00\nBPC-RC-COM\tCommercial Rodent Control\t1011\tQuoted\t\n";
r = await J(admin, "/api/settings/services/import", "POST", { text: paste, apply: true });
ok(r.added === 2, "price list loaded with accounts");
xeroState.revenueAccounts = ["1000", "1006", "1011"];
r = await J(office, "/api/revenue-accounts");
ok(r.required === true && ["1000", "1006", "1011"].every((c) => r.accounts.some((a) => a.code === c)) && r.accounts.find((a) => a.code === "1006").name === "Sales 1006", "account list: Xero revenue accounts (names) plus price list accounts");
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, requireAccounts: true, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 229, itemCode: "BPC-GP-STD" }, { description: "Extra wasp nest", quantity: 1, unitPrice: 80 }] });
ok(r.__status === 400 && /Line 2/.test(r.error || r.message || JSON.stringify(r)), "a line with no item and no account is refused from the invoice screen: " + (r.error || r.message));
const xBefore = xeroState.invoices.length;
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, requireAccounts: true, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 229, itemCode: "BPC-GP-STD" }, { description: "Extra wasp nest", quantity: 1, unitPrice: 80, accountCode: "1006" }, { description: "Less deposit invoiced (X)", quantity: 1, unitPrice: -50 }] });
ok(r.__status === 201 || r.__status === 200, "with an account chosen it's created");
const sentLines = xeroState.invoices[xBefore].sent.LineItems;
ok(sentLines.map((l) => l.AccountCode).join() === "1000,1006,1000", "Xero gets 1000 (item), 1006 (chosen), 1000 (deposit follows the first line): " + sentLines.map((l) => l.AccountCode).join());
const invMain = r.invoice;
ok(invMain.line_items[1].accountCode === "1006", "the chosen account is kept on the invoice");
// Quotes and other automatic invoices aren't blocked (no requireAccounts)
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "Automatic line", quantity: 1, unitPrice: 10 }] });
ok(r.__status === 201 || r.__status === 200, "automatic invoices (quotes, company work) aren't blocked");
// Draft keeps the chosen account
r = await J(admin, "/api/invoice-drafts", "POST", { customerId: cust.id, lineItems: [{ description: "Draft line", quantity: 1, unitPrice: 5, accountCode: "1011" }] });
ok(r.draft.line_items[0].accountCode === "1011", "drafts keep the chosen account");
// Revenue report
r = await J(tech, "/api/reports/revenue");
ok(r.__status === 403, "revenue report: admin/office only");
r = await J(office, "/api/reports/revenue?months=3");
const acc = Object.fromEntries(r.accounts.map((a) => [a.code, a.total]));
ok(acc["1000"] === 179 && acc["1006"] === 80 && acc["200"] === 110, "revenue by account: 1000 $179 (229 less 50), 1006 $80, default 200 $110: " + JSON.stringify(acc));
ok(r.defaultLines === 2 && r.defaultExamples.length === 2 && r.accounts.find((a) => a.code === "200").isDefault, "lines that fell to the default account are counted and listed");
ok(r.accounts.find((a) => a.code === "1006").name === "Sales 1006" && r.months.length === 3 && r.total === 369, "names from Xero, 3 months, total $369");
r = await J(office, "/api/reports/revenue?months=5");
ok(r.__status === 400, "odd periods refused");

// ================= Part 2: lead sources =================
ok(guessLeadSource({ attributionSource: { sessionSource: "Paid Search", gclid: "abc" } }).source === "google_ads", "HighLevel: Google click id → Google Ads");
ok(guessLeadSource({ attributions: [{ isFirst: true, utmSource: "facebook", utmMedium: "paid" }] }).source === "meta_ads", "HighLevel: Facebook paid → Meta ads");
ok(guessLeadSource({ attributionSource: { url: "https://boomapests.com.au/?fbclid=xyz" } }).source === "meta_ads", "fbclid in the page address → Meta ads");
ok(guessLeadSource({ attributionSource: { sessionSource: "Organic Search" } }).source === "seo", "Organic Search → SEO");
ok(guessLeadSource({ source: "GMB call" }).source === "gbp", "Google Business Profile");
ok(guessLeadSource({ source: "Booma Operations", attributionSource: { gclid: "x" } }) === null && guessLeadSource({ source: "Phone call" }) === null && guessLeadSource({ attributionSource: { sessionSource: "Direct traffic" } }) === null,
  "nothing guessed for contacts Booma added, phone calls or direct traffic");
r = await J(admin, "/api/lead-sources");
ok(r.sources.length === 9 && r.sources[0].id === "referral", "default list of 9 sources");
r = await J(office, "/api/customers/" + cust.id + "/lead-source", "PUT", { source: "referral", detail: "Neighbour at no. 12" });
ok(r.source === "referral", "office sets a customer's lead source");
r = await J(office, "/api/customers/" + cust.id + "/lead-source");
ok(r.source === "referral" && r.detail === "Neighbour at no. 12" && r.how === "picked" && r.by === "Olivia Office", "…shown with details and who set it");
r = await J(tech, "/api/customers/" + cust.id + "/lead-source", "PUT", { source: "seo" });
ok(r.__status === 403, "technicians can't change it");
r = await J(office, "/api/customers/" + cust.id + "/lead-source", "PUT", { source: "tiktok_dance" });
ok(r.__status === 400, "only sources on the list");
// HighLevel nightly sync fills empty ones but never overwrites a picked one
run("INSERT INTO customers (id, ghl_contact_id, name, created_at) VALUES ('cu_ads','c_ads','Ads Person', ?)", ago(20));
run("INSERT INTO customers (id, ghl_contact_id, name, lead_source, lead_source_how, created_at) VALUES ('cu_ref','c_ref','Referral Person','referral','picked', ?)", ago(20));
ghlState.allContacts = [
  { id: "c_ads", firstName: "Ads", lastName: "Person", dateAdded: ago(20), attributionSource: { sessionSource: "Paid Search", gclid: "g1" } },
  { id: "c_ref", firstName: "Referral", lastName: "Person", dateAdded: ago(20), attributionSource: { sessionSource: "Paid Social", fbclid: "f1" } },
  { id: "c_new_meta", firstName: "New", lastName: "Meta", dateAdded: ago(5), phone: "+61400000001", attributions: [{ isFirst: true, fbclid: "f2", utmMedium: "paid" }] },
  { id: "c_plain", firstName: "Plain", lastName: "Contact", dateAdded: ago(5), phone: "+61400000002" }
];
r = await J(admin, "/api/customer-report/sync", "POST", { page: 1 });
ok(r.__status === 200, "HighLevel contact sync ran");
ok(row("SELECT lead_source, lead_source_how FROM customers WHERE id = 'cu_ads'").lead_source === "google_ads" && row("SELECT lead_source_how FROM customers WHERE id = 'cu_ads'").lead_source_how === "auto", "empty source filled from HighLevel (Google Ads, marked auto)");
ok(row("SELECT lead_source FROM customers WHERE id = 'cu_ref'").lead_source === "referral", "a picked source is never overwritten");
ok(row("SELECT lead_source FROM customers WHERE ghl_contact_id = 'c_new_meta'").lead_source === "meta_ads", "a contact new to Booma gets its source too");
ok(row("SELECT lead_source FROM customers WHERE ghl_contact_id = 'c_plain'").lead_source === null, "no attribution → left for someone to record");
// Bulk set from the Customers report
const plainId = row("SELECT id FROM customers WHERE ghl_contact_id = 'c_plain'").id;
r = await J(office, "/api/customers/lead-source", "POST", { customerIds: [plainId, "cu_ads"], source: "local", detail: "Letterbox drop Nov" });
ok(r.updated === 2 && row("SELECT lead_source FROM customers WHERE id = ?", plainId).lead_source === "local" && row("SELECT lead_source_how FROM customers WHERE id = 'cu_ads'").lead_source_how === "picked", "bulk set (replaces, marked picked)");
r = await J(office, "/api/customer-report");
ok(r.leadSources.length === 9 && r.rows.find((x) => x.id === cust.id).leadSource === "referral", "Customers report rows carry the lead source");
// New customer form
r = await J(office, "/api/customers/new", "POST", { firstName: "Leah", lastName: "Lead", phone: "0400 111 222", leadSource: "gbp", leadSourceDetail: "Found us on Maps", ignoreDuplicates: true });
ok(r.__status === 201 && row("SELECT lead_source, lead_source_detail FROM customers WHERE id = ?", r.customer.id).lead_source === "gbp", "new customer form saves how they found us: " + r.__status);
// Spend + report
r = await J(office, "/api/lead-spend", "PUT", { month: ago(0).slice(0, 7), source: "local", amount: 300 });
ok(r.__status === 403, "spend: admin only");
const thisMonth = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 7);
r = await J(admin, "/api/lead-spend", "PUT", { month: thisMonth, source: "local", amount: 300 });
ok(r.amount === 300, "spend saved");
r = await J(admin, "/api/lead-spend", "PUT", { month: thisMonth, source: "meta_ads", amount: 120 });
r = await J(admin, "/api/lead-spend", "PUT", { month: thisMonth, source: "meta_ads", amount: "" });
ok(r.cleared && !row("SELECT 1 AS x FROM lead_spend WHERE source = 'meta_ads'"), "blank clears it");
run("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, kind, title) VALUES ('ap_l1','c_plain', ?, ?, 'job', 'General pest')", ago(2), ago(2).slice(0, 10));
r = await J(office, "/api/reports/lead-sources?months=3");
const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
ok(byId.local.leads === 2 && byId.local.newCustomers === 1 && byId.local.jobs === 1 && byId.local.spend === 300 && byId.local.costPerLead === 150 && byId.local.costPerCustomer === 300, "Local advertising: 2 leads, 1 became a customer, 1 job, $300 spent → $150/lead, $300/new customer");
ok(byId.referral.invoices === 3 && byId.referral.revenue === 369 && byId.referral.avgInvoice === 123, "Referral: Jasmin's 3 invoices counted ($100 + $259 + $10 = $369, avg $123): " + byId.referral.revenue);
ok(byId.meta_ads.leads === 1 && byId[""].label === "Not recorded" && r.recorded.leads >= 5 && r.recorded.auto === 1, "Meta lead counted; 'Not recorded' row; recorded counts: " + JSON.stringify(r.recorded));
// Edit the list
r = await J(office, "/api/settings/lead-sources", "PUT", { sources: [{ label: "x" }] });
ok(r.__status === 403, "list: admin only");
const list = (await J(admin, "/api/lead-sources")).sources.map((s) => (s.id === "agent" ? { ...s, active: false } : s)).concat([{ label: "Trade show" }]);
r = await J(admin, "/api/settings/lead-sources", "PUT", { sources: list });
ok(r.sources.length === 10 && r.sources.at(-1).id === "trade_show" && r.sources.find((s) => s.id === "agent").active === false, "list edited: hide one, add 'Trade show'");

// ================= Part 3: invoice linking =================
run("INSERT INTO companies (id, name, report_email) VALUES ('co1','Conquest Pest Control','reports@conquest.com.au')");
const rep = (id, n, days, opts = {}) => run(`INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at, company_id, appointment_id)
  VALUES (?, 'pest-service-report', 1, ?, ?, 'u_tech', 'submitted', ?, ?, ?, ?, ?, ?)`, id, n, opts.customer === undefined ? cust.id : opts.customer, JSON.stringify({ siteAddress: "259 Brighton Road, Sandgate QLD 4017", clientName: "Jasmin Spletter" }), ago(days), ago(days), ago(days), opts.company || null, opts.appt || null);
rep("s1", "PSR-000201", 10);   // will get its own invoice (already invoiced)
rep("s2", "PSR-000202", 5);    // not invoiced
const own = await J(admin, "/api/invoices", "POST", { submissionId: "s1", lineItems: [{ description: "General pest", quantity: 1, unitPrice: 229, itemCode: "BPC-GP-STD" }] });
ok(own.__status === 201 || own.__status === 200, "report s1 invoiced");
r = await J(office, `/api/invoices/${invMain.id}/links`);
ok(r.candidates.reports.map((x) => x.id).join() === "s2" && !r.candidates.all, "picker normally offers only work not invoiced yet (s2)");
r = await J(office, `/api/invoices/${invMain.id}/links?all=1`);
const allIds = r.candidates.reports.map((x) => x.id);
ok(allIds.includes("s1") && allIds.includes("s2") && r.candidates.reports.find((x) => x.id === "s1").billed === true && r.candidates.reports.find((x) => x.id === "s2").billed === false, "Show all adds already-invoiced work, marked as such");
r = await J(office, `/api/invoices/${invMain.id}/links`, "POST", { submissionIds: ["s1"] });
ok(r.added === 1, "already-invoiced report linked to a second (follow-up) invoice");
r = await J(office, `/api/invoices/${invMain.id}/links?all=1`);
ok(!r.candidates.reports.some((x) => x.id === "s1"), "…and isn't offered again for that invoice");
// From the report: Link an invoice
r = await J(office, "/api/invoice-link-options?submissionId=s2");
ok(r.invoices.some((i) => i.id === invMain.id) && r.invoices.some((i) => i.id === own.invoice.id), "report s2 offers the customer's invoices");
r = await J(office, "/api/invoice-link-options?submissionId=s1");
ok(!r.invoices.some((i) => i.id === own.invoice.id) && !r.invoices.some((i) => i.id === invMain.id), "an invoice already covering the report isn't offered");
r = await J(office, `/api/invoices/${own.invoice.id}/links`, "POST", { submissionIds: ["s2"] });
ok(r.added === 1 && (await J(office, "/api/billing-state?submissionId=s2")).invoices.some((i) => i.id === own.invoice.id && i.linked), "linked from the report; the report shows the invoice");
r = await J(tech, "/api/invoice-link-options?submissionId=s2");
ok(r.__status === 403, "link options: admin/office only");
// List column data
r = await J(office, "/api/invoices");
const ownRow = r.invoices.find((i) => i.id === own.invoice.id), mainRow = r.invoices.find((i) => i.id === invMain.id);
ok(ownRow.report_number === "PSR-000201" && ownRow.link_count === 1 && mainRow.link_count === 1, "invoice list carries the report number and linked count");

// ================= Part 4: reports not sent =================
rep("s3", "PSR-000203", 3, { customer: cust.id });  // Conquest's work, sent to Conquest outside Booma
rep("s4", "PSR-000204", 3);
r = await J(admin, "/api/submissions?status=submitted&filter=unsent");
ok(["s3", "s4"].every((id) => r.submissions.some((x) => x.id === id)), "s3 and s4 are in Not sent");
let h = await J(admin, "/api/home"); const unsentBefore = h.attention.unsentReports;
r = await J(tech, "/api/submissions/s3/send-waiver", "POST", { reason: "other_way" });
ok(r.__status === 403, "No need to send: admin/office only");
r = await J(office, "/api/submissions/s3/send-waiver", "POST", { reason: "company" });
ok(r.__status === 400, "company reason needs the company");
r = await J(office, "/api/submissions/s3/send-waiver", "POST", { reason: "other" });
ok(r.__status === 400, "Other needs a note");
r = await J(office, "/api/submissions/s3/send-waiver", "POST", { reason: "company", companyId: "co1", billCompany: true });
ok(r.waiver.label === "Sent to Conquest Pest Control" && row("SELECT company_id FROM form_submissions WHERE id = 's3'").company_id === "co1", "marked: sent to Conquest, and the report is now Conquest's work");
r = await J(admin, "/api/company-work");
ok(r.companies.find((c) => c.id === "co1").reports.some((x) => x.id === "s3"), "…so it's billed to Conquest (Company work)");
r = await J(office, "/api/submissions/s4/send-waiver", "POST", { reason: "other_way", note: "Emailed from Gmail" });
ok(r.waiver.label === "Sent another way" && r.waiver.by === "Olivia Office", "s4: sent another way");
r = await J(admin, "/api/submissions?status=submitted&filter=unsent");
h = await J(admin, "/api/home");
ok(!r.submissions.some((x) => x.id === "s3" || x.id === "s4") && h.attention.unsentReports === unsentBefore - 2, "both leave Not sent and the Home count");
r = await J(office, "/api/submissions/s4/send-waiver");
ok(r.waiver.note === "Emailed from Gmail" && r.reasons.length === 4, "state shown on the report");
r = await J(office, "/api/submissions/s4/send-waiver", "DELETE");
r = await J(admin, "/api/submissions?status=submitted&filter=unsent");
ok(r.submissions.some((x) => x.id === "s4"), "Undo puts it back");
// Company set after submitting (admin/office only)
r = await J(tech, "/api/submissions/s4/company", "POST", { companyId: "co1" });
ok(r.__status === 403, "technicians can't change the company on a submitted report");
r = await J(office, "/api/submissions/s4/company", "POST", { companyId: "co1" });
ok(r.companyId === "co1", "office sets the company on a submitted report");
// Sending to the company from Booma still counts as sent (existing behaviour)
ok(row("SELECT COUNT(*) AS n FROM job_events WHERE submission_id = 's3' AND type = 'report.no_send'").n === 1, "the choice is logged on the report");

console.log(`u119: all ${pass} checks passed`);
