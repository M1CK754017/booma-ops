// Update 84: payroll in Booma → Xero Payroll (employees, tax/bank/super, timesheets, draft pay run, leave).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, makeMedia, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const PR = await import(ROOT + "/src/routes/payroll.js");
const X = await import(ROOT + "/src/lib/xero.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", XERO_CLIENT_ID: "cid", XERO_CLIENT_SECRET: "sec" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_sam','t@b.com','Sam Nguyen','technician',?,'u_sam'), ('u_kim','k@b.com','Kim Lee','technician',?,NULL)").run(pw, pw, pw);
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), T = await login("t@b.com"), K = await login("k@b.com");
const call = async (cookie, path, method = "GET", body) => {
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  return { status: r.status, j: (r.headers.get("Content-Type") || "").includes("json") ? await r.json() : null };
};
const P = xeroState.payroll;

// --- pieces ---
assert.equal(PR.tfnValid("123 456 782"), true); assert.equal(PR.tfnValid("123456789"), false); assert.equal(PR.tfnValid("12345"), false);
assert.deepEqual(PR.splitAddress("12 Board Street, Deagon QLD 4017"), { AddressLine1: "12 Board Street", City: "Deagon", Region: "QLD", PostalCode: "4017", Country: "AUSTRALIA" });
assert.equal(PR.splitAddress("12 Board Street Deagon"), null);
assert.equal(PR.xeroDay("/Date(1767571200000+0000)/"), "2026-01-05");
const s0 = { calendarStart: "2026-01-05", calendarType: "WEEKLY" };
assert.deepEqual(PR.periodFor(s0, "2026-12-09"), { start: "2026-12-07", end: "2026-12-13" });
assert.deepEqual(PR.periodFor({ calendarStart: "2026-01-05", calendarType: "FORTNIGHTLY" }, "2026-01-20"), { start: "2026-01-19", end: "2026-02-01" });
assert.deepEqual(PR.periodFor({ calendarStart: "2026-01-15", calendarType: "MONTHLY" }, "2026-03-02"), { start: "2026-02-15", end: "2026-03-14" });
const sl = PR.suggestLines(["2026-12-07", "2026-12-08", "2026-12-12", "2026-12-13"], { "2026-12-07": 9, "2026-12-08": 6, "2026-12-12": 4, "2026-12-13": 2 });
assert.deepEqual([sl.ordinary, sl.overtime, sl.saturday, sl.sunday], [[7.6, 6, 0, 0], [1.4, 0, 0, 0], [0, 0, 4, 0], [0, 0, 0, 2]]);
console.log("✓ tax file number check digits, address split, Xero dates, weekly/fortnightly/monthly periods, starting split of hours");

// --- payroll off: no payroll permission asked for ---
let auth = await X.buildAuthorizeUrl(env, "https://t", "u_admin");
assert.equal(/payroll/.test(new URL(auth).searchParams.get("scope")), false);
assert.equal((await call(T, "/api/payroll/setup")).status, 403);
await call(A, "/api/payroll/setup", "PUT", { enabled: true });
auth = await X.buildAuthorizeUrl(env, "https://t", "u_admin");
assert.match(new URL(auth).searchParams.get("scope"), /payroll\.employees payroll\.timesheets payroll\.payruns payroll\.settings\.read/);
let r = await call(A, "/api/payroll/setup"); assert.deepEqual([r.j.hasScopes, r.j.calendars.length], [false, 0]);
db.prepare("INSERT INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes, connected_by, connected_at) VALUES (1, 'tenant-1', 'Booma', 'acc', 'ref', ?, ?, 'u_admin', ?)")
  .run(new Date(Date.now() + 3600e3).toISOString(), "offline_access accounting.invoices " + X.PAYROLL_SCOPES, new Date().toISOString());
r = await call(A, "/api/payroll/setup");
assert.deepEqual([r.j.hasScopes, r.j.calendars[0].start, r.j.earningsRates.map((e) => e.id), r.j.leaveTypes.length], [true, "2026-01-05", ["er-ord", "er-ot", "er-sat"], 2]);
await call(A, "/api/payroll/setup", "PUT", { calendar: r.j.calendars[0], rates: { ordinary: "er-ord", overtime: "er-ot", saturday: "er-sat" }, leaveTypes: { annual: "lt-annual", personal: "lt-personal" } });
console.log("✓ turning payroll on asks Xero for payroll permission at the next connect; calendar, earnings rates and leave types are matched");

// --- the person's pay details ---
assert.equal((await call(A, "/api/payroll/details/u_sam", "PUT", { tfn: "123456782" })).status, 403, "the owner can't enter someone's TFN for them");
const good = { tfn: "123 456 782", residency: "resident", taxFreeThreshold: true, studyLoan: false, accountName: "S NGUYEN", bsb: "064-000", accountNumber: "12345678", superChoice: "own", superUsi: "STA0100AU", superMember: "998877", superFund: "AustralianSuper", agree: true, typedName: "Sam Nguyen" };
assert.match((await call(T, "/api/payroll/details/u_sam", "PUT", { ...good, tfn: "123456789" })).j.error, /tax file number/);
assert.equal((await call(T, "/api/payroll/details/u_sam", "PUT", { ...good, bsb: "0640" })).status, 400);
assert.equal((await call(T, "/api/payroll/details/u_sam", "PUT", { ...good, agree: false })).status, 400);
assert.equal((await call(T, "/api/payroll/details/u_sam", "PUT", good)).status, 200);
const row = db.prepare("SELECT * FROM payroll_employees WHERE user_id = 'u_sam'").get();
assert.equal(row.pending_details.startsWith("v1."), true); assert.equal(JSON.stringify(row).includes("123456782") || JSON.stringify(row).includes("12345678"), false, "TFN and account are encrypted");
r = await call(T, "/api/payroll/person/u_sam"); assert.deepEqual([r.j.detailsWaiting, r.j.inXero, "hourlyRate" in r.j], [true, false, false]);
assert.equal((await call(K, "/api/payroll/person/u_sam")).status, 403);
console.log("✓ the person gives their own tax declaration, bank and super; stored encrypted");

// --- send to Xero ---
assert.match((await call(A, "/api/payroll/send/u_sam", "POST", {})).j.error, /Set their pay/);
assert.equal((await call(A, "/api/payroll/pay/u_sam", "PUT", { payBasis: "hourly", hourlyRate: 5, hoursPerWeek: 38 })).status, 400);
await call(A, "/api/payroll/pay/u_sam", "PUT", { payBasis: "hourly", hourlyRate: 32.5, hoursPerWeek: 38 });
assert.match((await call(A, "/api/payroll/send/u_sam", "POST", {})).j.error, /date of birth/);
await call(A, "/api/hr/staff/u_sam", "PUT", { legalName: "Samuel Van Nguyen", dateOfBirth: "1998-03-14", startDate: "2026-11-02", employmentType: "full_time", homeAddress: "12 Board Street Deagon" });
assert.match((await call(A, "/api/payroll/send/u_sam", "POST", {})).j.error, /street, suburb STATE postcode/);
await call(A, "/api/hr/staff/u_sam", "PUT", { homeAddress: "12 Board Street, Deagon QLD 4017" });
r = await call(A, "/api/payroll/send/u_sam", "POST", {}); assert.equal(r.status, 200, JSON.stringify(r.j));
const e = P.employees[0];
assert.deepEqual([e.FirstName, e.MiddleNames, e.LastName, e.DateOfBirth, e.HomeAddress.City, e.PayrollCalendarID, e.OrdinaryEarningsRateID], ["Samuel", "Van", "Nguyen", "1998-03-14", "Deagon", "cal-1", "er-ord"]);
assert.deepEqual(e.TaxDeclaration, { EmploymentBasis: "FULLTIME", AustralianResidentForTaxPurposes: true, ResidencyStatus: "AUSTRALIANRESIDENT", TaxFreeThresholdClaimed: true, HasLoanOrStudentDebt: false, TaxFileNumber: "123456782" });
assert.deepEqual(e.BankAccounts, [{ StatementText: "Wages", AccountName: "S NGUYEN", BSB: "064000", AccountNumber: "12345678", Remainder: true }]);
assert.deepEqual(e.SuperMemberships, [{ SuperFundID: "sf-1", EmployeeNumber: "998877" }]);
assert.deepEqual(e.PayTemplate.EarningsLines[0], { EarningsRateID: "er-ord", CalculationType: "ENTEREARNINGSRATE", RatePerUnit: 32.5, NumberOfUnitsPerWeek: 38 });
const after = db.prepare("SELECT * FROM payroll_employees WHERE user_id = 'u_sam'").get();
assert.deepEqual([after.pending_details, after.tfn_last3, after.bank_last3, after.super_summary, after.xero_employee_id], [null, "782", "678", "AustralianSuper (member …877)", "emp-1"]);
r = await call(T, "/api/payroll/person/u_sam"); assert.deepEqual([r.j.inXero, r.j.tfnLast3, r.j.detailsWaiting], [true, "782", false]);
const ck = (await call(A, "/api/hr/staff/u_sam")).j.checklists.start.find((i) => i.key === "tax");
assert.deepEqual([ck.done, ck.auto], [true, true], "the Starting checklist ticks tax/bank/super");
await call(A, "/api/payroll/pay/u_sam", "PUT", { payBasis: "salary", annualSalary: 70000, hoursPerWeek: 38 });
r = await call(A, "/api/payroll/send/u_sam", "POST", {}); assert.equal(r.status, 200);
assert.equal(P.calls.at(-1).path, "/Employees/emp-1"); assert.equal(P.employees.length, 1, "updated, not added again");
assert.deepEqual(P.employees[0].PayTemplate.EarningsLines[0], { EarningsRateID: "er-ord", CalculationType: "ANNUALSALARY", AnnualSalary: 70000, NumberOfUnitsPerWeek: 38 });
assert.equal(P.calls.at(-1).body[0].TaxDeclaration, undefined, "the TFN isn't sent again (it's gone from Booma)");
P.fail = /Employees/; await call(A, "/api/payroll/pay/u_sam", "PUT", { payBasis: "hourly", hourlyRate: 33, hoursPerWeek: 38 });
r = await call(A, "/api/payroll/send/u_sam", "POST", {}); assert.equal(r.status, 502); assert.match(r.j.error, /pretend Xero refused/);
assert.match((await call(A, "/api/payroll/person/u_sam")).j.lastError, /pretend Xero refused/); P.fail = null;
await call(A, "/api/payroll/send/u_sam", "POST", {});
console.log("✓ the owner sets pay and sends the employee to Xero (name, address, tax declaration, bank, super fund, pay template); the copy in Booma is wiped");

// --- timesheets and pay run ---
const brisbane = (day, hhmm) => new Date(day + "T" + hhmm + ":00+10:00").toISOString();
const addDay = (day, start, end, brk) => {
  const id = "wd-" + day; db.prepare("INSERT INTO work_days (id, user_id, date, started_at, ended_at) VALUES (?, 'u_sam', ?, ?, ?)").run(id, day, brisbane(day, start), end ? brisbane(day, end) : null);
  const ev = db.prepare("INSERT INTO time_events (id, day_id, user_id, kind, at) VALUES (?, ?, 'u_sam', ?, ?)");
  ev.run(id + "-s", id, "day_start", brisbane(day, start));
  if (brk) { ev.run(id + "-b1", id, "break_start", brisbane(day, brk[0])); ev.run(id + "-b2", id, "break_end", brisbane(day, brk[1])); }
  if (end) ev.run(id + "-e", id, "day_end", brisbane(day, end));
};
addDay("2026-11-30", "07:00", "16:30", ["12:00", "12:30"]); addDay("2026-12-01", "07:00", "13:00"); addDay("2026-12-05", "08:00", "12:00");
await call(A, "/api/leave", "POST", { kind: "annual", startDate: "2026-12-03", endDate: "2026-12-03", userId: "u_sam" });
assert.deepEqual([P.leave.length, P.leave[0].LeaveTypeID, P.leave[0].EmployeeID, P.leave[0].StartDate], [1, "lt-annual", "emp-1", "2026-12-03"], "approved leave goes to Xero");
await call(A, "/api/leave", "POST", { kind: "fdv", startDate: "2026-12-04", endDate: "2026-12-04", userId: "u_sam" });
assert.match(db.prepare("SELECT xero_error FROM leave_requests WHERE kind = 'fdv'").get().xero_error, /No Xero leave type/);
r = await call(A, "/api/payroll/period?start=2026-11-30");
assert.deepEqual([r.j.period.start, r.j.period.end, r.j.dates.length], ["2026-11-30", "2026-12-06", 7]);
const sam = r.j.people[0];
assert.deepEqual([sam.hours["2026-11-30"], sam.hours["2026-12-01"], sam.hours["2026-12-05"]], [9, 6, 4]);
assert.deepEqual([sam.lines.ordinary[0], sam.lines.overtime[0], sam.lines.saturday[5]], [7.6, 1.4, 4]);
assert.equal(sam.leave.length, 2);
const lines = { ...sam.lines, publicHoliday: [0, 0, 0, 0, 0, 0, 0] };
r = await call(A, "/api/payroll/timesheets", "POST", { start: "2026-11-30", people: [{ userId: "u_sam", lines: { ...lines, sunday: [0, 0, 0, 0, 0, 0, 2] } }] });
assert.match(r.j.results[0].error, /sunday/i, "a missing earnings rate is explained");
r = await call(A, "/api/payroll/timesheets", "POST", { start: "2026-11-30", people: [{ userId: "u_sam", lines }] });
assert.equal(r.j.results[0].error, null); assert.equal(r.j.results[0].total, 19);
const ts = P.timesheets[0];
assert.deepEqual([ts.EmployeeID, ts.StartDate, ts.EndDate, ts.Status, ts.TimesheetLines.map((l) => l.EarningsRateID)], ["emp-1", "2026-11-30", "2026-12-06", "DRAFT", ["er-ord", "er-ot", "er-sat"]]);
lines.ordinary[1] = 6.5;
await call(A, "/api/payroll/timesheets", "POST", { start: "2026-11-30", people: [{ userId: "u_sam", lines }] });
assert.equal(P.timesheets.length, 1, "sent again = updated"); assert.equal(P.timesheets[0].TimesheetLines[0].NumberOfUnits[1], 6.5);
r = await call(A, "/api/payroll/period?start=2026-11-30"); assert.equal(r.j.people[0].lines.ordinary[1], 6.5, "Booma keeps what was sent"); assert.ok(r.j.people[0].sentAt);
assert.equal((await call(A, "/api/payroll/timesheets", "POST", { start: "2026-12-01", people: [] })).status, 400, "must be a period start");
r = await call(A, "/api/payroll/payrun", "POST", { start: "2026-11-30" }); assert.equal(r.j.payRunId, "pr-1");
assert.equal(P.payruns[0].PayrollCalendarID, "cal-1");
assert.equal(P.calls.some((c) => /PayRuns\/|post|approve/i.test(c.path) && c.path !== "/PayRuns"), false, "Booma never posts the pay run");
r = await call(A, "/api/payroll/period?start=2026-11-30"); assert.equal(r.j.run.status, "DRAFT");
assert.equal((await call(T, "/api/payroll/period")).status, 403);
console.log("✓ timesheets from the time records (split as a starting point, changeable), sent as drafts; a draft pay run is started – never posted");
console.log("\nAll update 84 tests passed.");
