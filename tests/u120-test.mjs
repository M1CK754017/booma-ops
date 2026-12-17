// Update 120: Finance for Booma Pest Control only – by Xero tracking category, financial year to date, GST (Pest Control share and
// whole ABN, accruals and cash), untagged lines, bills owing; read-only (every Xero call a GET).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, xeroState, outbound } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { financialYear, basPeriod } = await import(new URL("../src/lib/financebpc.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Olivia Office"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma Strategic Holdings','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings accounting.banktransactions.read accounting.reports.profitandloss.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com");
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

// Dates used below are fixed in the 2026–27 financial year; "today" in the app is the real date (Dec 2026 when written).
const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
const fy = financialYear(today, { FinancialYearEndMonth: 6, FinancialYearEndDay: 30 });
ok(financialYear("2026-12-17", {}).start === "2026-07-01" && financialYear("2026-12-17", {}).end === "2027-06-30" && financialYear("2027-07-02", {}).start === "2027-07-01", "Australian financial year");
const q = basPeriod("2026-12-17", { SalesTaxPeriod: "QUARTERLY1" }), mo = basPeriod("2026-12-17", { SalesTaxPeriod: "MONTHLY" });
ok(q.start === "2026-10-01" && q.end === "2026-12-31" && q.due === "2027-02-28" && mo.start === "2026-12-01" && mo.due === "2027-01-21", "BAS periods and due dates (quarterly 28 Feb, monthly 21st)");
if (today < "2026-12-06" || today > "2026-12-31") { console.log("u120: dates in this test assume a run in December 2026 – skipping the ledger checks"); process.exit(0); }

const xd = (iso) => "/Date(" + Date.parse(iso + "T00:00:00Z") + "+0000)/";
const T = (opt) => [{ Name: "Business", Option: opt }];
const line = (acc, net, tax, opt, extra = {}) => ({ AccountCode: acc, LineAmount: net, TaxAmount: tax, TaxType: tax ? "OUTPUT" : "EXEMPTOUTPUT", Tracking: opt ? T(opt) : [], Description: "line", ...extra });
const BPC = "Booma Pest Control", BES = "Booma Environmental Services";
xeroState.ledger = {
  org: { Name: "Booma Strategic Holdings", SalesTaxBasis: "ACCRUALS", SalesTaxPeriod: "QUARTERLY1", FinancialYearEndDay: 30, FinancialYearEndMonth: 6 },
  categories: [{ Name: "Business", Status: "ACTIVE", Options: [{ Name: BPC, Status: "ACTIVE" }, { Name: BES, Status: "ACTIVE" }, { Name: "Booma Strategic Holdings", Status: "ACTIVE" }] }],
  accounts: [["1000", "General Pest Control Revenue", "REVENUE", "REVENUE"], ["1100", "Environmental Consulting", "REVENUE", "REVENUE"], ["200", "Sales Booma Environmental", "REVENUE", "REVENUE"],
    ["400", "Advertising", "EXPENSE", "EXPENSE"], ["449", "Motor Vehicle Expenses", "EXPENSE", "EXPENSE"], ["710", "Equipment", "FIXED", "ASSET"], ["820", "GST", "CURRLIAB", "LIABILITY"]]
    .map(([Code, Name, Type, Class]) => ({ Code, Name, Type, Class, Status: "ACTIVE" })),
  sales: [
    { InvoiceID: "s1", Type: "ACCREC", InvoiceNumber: "BPC-INV2700", Status: "PAID", Date: xd("2026-11-10"), Contact: { Name: "Jasmin" }, LineAmountTypes: "Exclusive", Total: 1100, AmountDue: 0, LineItems: [line("1000", 1000, 100, BPC)], Payments: [{ Date: xd("2026-11-20"), Amount: 1100 }] },
    { InvoiceID: "s2", Type: "ACCREC", InvoiceNumber: "BES-INV0090", Status: "AUTHORISED", Date: xd("2026-11-12"), Contact: { Name: "Council" }, LineAmountTypes: "Exclusive", Total: 2200, AmountDue: 2200, LineItems: [line("1100", 2000, 200, BES)] },
    { InvoiceID: "s3", Type: "ACCREC", InvoiceNumber: "BPC-INV2650", Status: "AUTHORISED", Date: xd("2026-10-05"), Contact: { Name: "Kim" }, LineAmountTypes: "Exclusive", Total: 330, AmountDue: 330, LineItems: [line("200", 300, 30, null)] },
    { InvoiceID: "s4", Type: "ACCREC", InvoiceNumber: "INV-9", Status: "AUTHORISED", Date: xd("2026-08-01"), Contact: { Name: "Mystery" }, LineAmountTypes: "Exclusive", Total: 550, AmountDue: 550, LineItems: [line("200", 500, 50, null)] },
    { InvoiceID: "s5", Type: "ACCREC", InvoiceNumber: "BPC-INV2701", Status: "PAID", Date: xd("2026-11-15"), Contact: { Name: "Free one" }, LineAmountTypes: "Exclusive", Total: 80, AmountDue: 0, LineItems: [line("1000", 80, 0, BPC)], Payments: [{ Date: xd("2026-11-16"), Amount: 80 }] }
  ],
  bills: [
    { InvoiceID: "b1", Type: "ACCPAY", InvoiceNumber: "G-1", Status: "AUTHORISED", Date: xd("2026-11-03"), DueDate: xd("2026-11-30"), Contact: { Name: "Google" }, LineAmountTypes: "Exclusive", Total: 220, AmountDue: 220, LineItems: [line("400", 200, 20, BPC)] },
    { InvoiceID: "b2", Type: "ACCPAY", InvoiceNumber: "F-2", Status: "AUTHORISED", Date: xd("2026-12-01"), DueDate: xd("2026-12-31"), Contact: { Name: "Fuel Co" }, LineAmountTypes: "Exclusive", Total: 110, AmountDue: 110, LineItems: [line("449", 100, 10, BES)] },
    { InvoiceID: "b3", Type: "ACCPAY", InvoiceNumber: "U-3", Status: "AUTHORISED", Date: xd("2026-09-15"), DueDate: xd("2027-01-10"), Contact: { Name: "Unknown Supplies" }, LineAmountTypes: "Exclusive", Total: 55, AmountDue: 55, LineItems: [line("449", 50, 5, null)] },
    { InvoiceID: "b4", Type: "ACCPAY", InvoiceNumber: "E-4", Status: "PAID", Date: xd("2026-10-02"), DueDate: xd("2026-10-02"), Contact: { Name: "Sprayer Shop" }, LineAmountTypes: "Exclusive", Total: 1100, AmountDue: 0, LineItems: [line("710", 1000, 100, BPC)], Payments: [{ Date: xd("2026-10-02"), Amount: 1100 }] }
  ],
  credits: [{ CreditNoteID: "c1", Type: "ACCRECCREDIT", CreditNoteNumber: "CN-1", Status: "AUTHORISED", Date: xd("2026-12-02"), Contact: { Name: "Jasmin" }, LineAmountTypes: "Exclusive", Total: 110, LineItems: [line("1000", 100, 10, BPC)] }],
  bank: [
    { BankTransactionID: "t1", Type: "SPEND", Status: "AUTHORISED", Date: xd("2026-12-05"), Contact: { Name: "Shell" }, LineAmountTypes: "Inclusive", Total: 110, LineItems: [line("449", 110, 10, BPC)] },
    { BankTransactionID: "t2", Type: "SPEND", Status: "AUTHORISED", Date: xd("2026-12-06"), Contact: { Name: "ATO" }, LineAmountTypes: "NoTax", Total: 500, LineItems: [line("820", 500, 0, null)] }
  ]
};
const outBefore = outbound.length;
let r = await J(office, "/api/agents/finance");
ok(r.__status === 403, "Finance: owner only");
r = await J(admin, "/api/agents/finance");
const B = r.business;
ok(B && !B.error && B.division.option === BPC && B.division.how === "found", "Pest Control option found by name: " + JSON.stringify(B && (B.error || B.division)));
ok(B.fy.income === 1280 && B.fy.expenses === 300 && B.fy.net === 980, "FY to date: income $1,280 (1000 + 80 + 300 assumed − 100 credit), expenses $300 (ad bill + fuel), equipment and ATO payment left out: " + JSON.stringify([B.fy.income, B.fy.expenses]));
ok(B.fy.assumedIncome === 300 && B.fy.months.length === 6 && B.fy.months[0].month === "2026-07" && B.fy.months.find((m) => m.month === "2026-11").income === 1080, "untagged BPC- invoice counted as assumed; months Jul–Dec");
ok(B.otherBusinesses.income === 2000 && B.otherBusinesses.expenses === 100, "Environmental's $2,000 in and $100 out left out");
ok(B.untagged.count === 2 && B.untagged.income === 500 && B.untagged.expenses === 50 && B.untagged.top.some((x) => x.contact === "Mystery"), "untagged lines listed (INV-9 sale, U-3 bill), not counted");
const g = B.gst;
ok(g.basis === "ACCRUALS" && g.period.label === "Oct–Dec 2026" && g.period.due === "2027-02-28", "GST period from Xero settings, due 28 Feb");
ok(g.bpc.current.collected === 120 && g.bpc.current.paid === 130 && g.bpc.current.net === -10, "Pest Control GST Oct–Dec: 120 on sales, 130 on purchases (incl. equipment): " + JSON.stringify(g.bpc.current));
ok(g.abn.current.collected === 320 && g.abn.current.paid === 140 && g.abn.current.net === 180, "whole ABN GST Oct–Dec: owe $180: " + JSON.stringify(g.abn.current));
ok(g.abn.previous.net === 45 && g.abn.fy.net === 225, "whole ABN Jul–Sep $45, year so far $225");
ok(g.noGstLines === 1 && g.noGstTotal === 80, "Pest Control sale with no GST flagged for a check");
ok(r.bills.count === 2 && r.bills.total === 275 && r.bills.untagged === 1 && r.bills.overdueCount === 1 && r.bills.overdueTotal === 220, "bills owing: Pest Control's + untagged (Environmental's left out); 1 overdue");
ok(r.profitLoss.bpcOnly && r.profitLoss.months[2].income === 1080 && r.spend.total === 110 && r.spend.recent[0].payee === "Shell", "month view and spend money are Pest Control only");
ok(r.flags.some((f) => f.kind === "gst" && f.amount === 180) && r.flags.some((f) => f.kind === "untagged"), "flags: put aside $180 GST; untagged lines");
const xeroCalls = outbound.slice(outBefore).filter((o) => /api\.xero\.com/.test(o.url));
ok(xeroCalls.length >= 7 && xeroCalls.every((o) => o.method === "GET"), "every Xero call is a GET (" + xeroCalls.length + ")");
// Cached for 15 minutes; Check Xero again reads again
const n1 = outbound.length; r = await J(admin, "/api/agents/finance");
ok(outbound.length === n1 && r.business.fy.income === 1280, "second look uses the 15-minute copy");
xeroState.ledger.org.SalesTaxBasis = "CASH";
r = await J(admin, "/api/agents/finance?refresh=1");
ok(outbound.length > n1 && r.business.gst.basis === "CASH", "Check Xero again reads Xero again (now cash basis)");
const c = r.business.gst.bpc.current;
ok(c.collected === 100 && c.paid === 110 && c.net === -10, "cash basis: only paid sales (Jasmin $100 GST) and paid purchases (equipment $100 + fuel $10): " + JSON.stringify(c));
xeroState.ledger.org.SalesTaxBasis = "ACCRUALS";
// Choose another option (shows the switch works), then back
r = await J(office, "/api/agents/finance/division", "PUT", { category: "Business", option: BES });
ok(r.__status === 403, "division choice: owner only");
r = await J(admin, "/api/agents/finance/division", "PUT", { category: "Business", option: BES });
r = await J(admin, "/api/agents/finance");
ok(r.business.division.how === "chosen" && r.business.division.option === BES && r.business.fy.income === 2300, "with Environmental chosen it counts Environmental's $2,000 + the assumed BPC- invoice: " + r.business.fy.income);
await J(admin, "/api/agents/finance/division", "PUT", { category: "Business", option: BPC });
r = await J(admin, "/api/agents/finance");
ok(r.business.fy.income === 1280, "back to Pest Control");
console.log(`u120: all ${pass} checks passed`);
