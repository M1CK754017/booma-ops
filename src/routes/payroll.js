/*
 * Update 84: payroll in Booma, sent to Xero Payroll (AU).
 *
 *  - Settings › Money › Payroll (admin): turn payroll on (adds the payroll permissions the next time Xero is connected),
 *    choose the Xero pay calendar, match Booma's hour types and leave types to Xero's earnings rates and leave types.
 *  - Each person gives their own tax file number declaration, bank account and super fund in their HR file. Booma encrypts
 *    them and keeps them only until the owner presses "Send to Xero Payroll"; then they're wiped and only the last 3 digits kept.
 *  - The owner sets each person's pay (hourly rate or salary) and sends the employee to Xero.
 *  - Timesheets: hours from the update 70 time records, split into ordinary / overtime / Saturday / Sunday as a starting point
 *    the owner checks and changes against the Pest Control Award, then sent to Xero as draft timesheets.
 *  - "Start the pay run" creates a DRAFT pay run in Xero. Booma never approves or posts pay – that's done in Xero (which also
 *    reports to the ATO through Single Touch Payroll and pays super under Payday Super).
 *  - Approved leave in Booma is sent to Xero as a leave application.
 */
import { HttpError, json, readJson, newId, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { xeroPayroll, payrollConnected, payrollWanted } from "../lib/xero.js";
import { sealSecret, openSecret } from "../lib/integrations.js";
import { timesheets } from "./workday.js";
import { leaveHooks, LEAVE_KINDS } from "./hr2.js";

const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
export const HOUR_TYPES = { ordinary: "Ordinary hours", overtime: "Overtime", saturday: "Saturday", sunday: "Sunday", publicHoliday: "Public holiday" };

async function log(env, ownerId, action, detail, by) {
  await env.DB.prepare("INSERT INTO hr_log (id, owner_kind, owner_id, action, detail, by_user, at) VALUES (?, 'staff', ?, ?, ?, ?, ?)")
    .bind(newId("hrl_"), ownerId, action, detail || null, by || null, nowIso()).run();
}
export async function payrollSettings(env) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'payroll'").first().catch(() => null);
  let s = {}; try { s = JSON.parse(r?.value || "{}") || {}; } catch { s = {}; }
  return { enabled: false, calendarId: "", calendarName: "", calendarType: "", calendarStart: "", rates: {}, leaveTypes: {}, ...s };
}
async function saveSettings(env, s) {
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('payroll', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(s)).run();
}
/** Xero dates come as "/Date(1572566400000+0000)/" or ISO. */
export function xeroDay(v) {
  if (!v) return "";
  const m = /\/Date\((-?\d+)/.exec(String(v));
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

// ---------- validation ----------
/** ATO check digits for a tax file number (8 or 9 digits). */
export function tfnValid(v) {
  const d = String(v || "").replace(/\D/g, "");
  const w = d.length === 9 ? [1, 4, 3, 7, 5, 8, 6, 9, 10] : d.length === 8 ? [10, 7, 8, 4, 6, 3, 5, 1] : null;
  if (!w) return false;
  return w.reduce((t, x, i) => t + x * Number(d[i]), 0) % 11 === 0;
}
const TFN_EXEMPT = { pending: "PENDING", under18: "UNDER18", pensioner: "PENSIONER", notquoted: "NOTQUOTED" };
const RESIDENCY = { resident: "AUSTRALIANRESIDENT", foreign: "FOREIGNRESIDENT", whm: "WORKINGHOLIDAYMAKER" };
function detailsInput(b) {
  const out = { tax: {}, bank: null, super: null };
  if (b.tfn) {
    const t = String(b.tfn).replace(/\D/g, "");
    if (!tfnValid(t)) throw new HttpError(400, "That tax file number doesn't look right – check the 9 digits.");
    out.tax.tfn = t;
  } else if (TFN_EXEMPT[b.tfnExemption]) out.tax.exemption = b.tfnExemption;
  else throw new HttpError(400, "Enter your tax file number, or choose why you don't have one yet.");
  if (!RESIDENCY[b.residency]) throw new HttpError(400, "Choose whether you're an Australian resident for tax purposes.");
  out.tax.residency = b.residency;
  out.tax.taxFreeThreshold = b.taxFreeThreshold === true;
  out.tax.studyLoan = b.studyLoan === true;
  if (b.bsb || b.accountNumber) {
    const bsb = String(b.bsb || "").replace(/\D/g, ""), acc = String(b.accountNumber || "").replace(/\D/g, ""), name = clip(b.accountName, 32);
    if (bsb.length !== 6) throw new HttpError(400, "The BSB is 6 digits.");
    if (acc.length < 5 || acc.length > 9) throw new HttpError(400, "Check the account number.");
    if (!name) throw new HttpError(400, "Enter the name on the account.");
    out.bank = { bsb, account: acc, name };
  } else throw new HttpError(400, "Enter the bank account your pay goes into.");
  if (b.superChoice === "own") {
    const usi = String(b.superUsi || "").replace(/\s/g, "").toUpperCase(), member = clip(b.superMember, 40), fund = clip(b.superFund, 80);
    if (!/^[A-Z0-9]{9,20}$/.test(usi)) throw new HttpError(400, "Enter your super fund's USI (it's on your fund's website or statement).");
    if (!member) throw new HttpError(400, "Enter your super member number.");
    out.super = { choice: "own", usi, member, fund: fund || usi };
  } else if (b.superChoice === "stapled" || b.superChoice === "default") out.super = { choice: b.superChoice };
  else throw new HttpError(400, "Choose where your super goes.");
  if (b.agree !== true) throw new HttpError(400, "Tick the declaration.");
  const name = clip(b.typedName, 120);
  if (name.length < 3) throw new HttpError(400, "Type your full name.");
  out.signed = name;
  return out;
}
const last3 = (s) => (s ? String(s).slice(-3) : null);
const superSummary = (s) => !s ? null : s.choice === "own" ? `${s.fund} (member …${last3(s.member)})` : s.choice === "stapled" ? "Stapled fund – the owner asks the ATO" : "The business's default fund";

/** "12 Board Street, Deagon QLD 4017" → Xero's address fields. */
export function splitAddress(a) {
  const m = /^(.+?),\s*([A-Za-z][A-Za-z '.-]+?)\s+(QLD|NSW|VIC|TAS|SA|WA|NT|ACT)\s+(\d{4})\s*(?:,?\s*(?:Australia|AU))?$/i.exec(String(a || "").trim());
  if (!m) return null;
  return { AddressLine1: m[1].trim(), City: m[2].trim(), Region: m[3].toUpperCase(), PostalCode: m[4], Country: "AUSTRALIA" };
}
function splitName(full) {
  const parts = String(full || "").trim().split(/\s+/);
  if (parts.length < 2) return null;
  return { FirstName: parts[0], MiddleNames: parts.slice(1, -1).join(" ") || undefined, LastName: parts[parts.length - 1] };
}

// ---------- pay periods ----------
const PERIOD_DAYS = { WEEKLY: 7, FORTNIGHTLY: 14, FOURWEEKLY: 28 };
export function periodFor(s, day) {
  const start = s.calendarStart;
  if (!start) throw new HttpError(409, "Choose the Xero pay calendar in Settings › Money › Payroll first.");
  if (s.calendarType === "MONTHLY") {
    const sd = Number(start.slice(8, 10)), d = new Date(day + "T00:00:00Z");
    let y = d.getUTCFullYear(), m = d.getUTCMonth();
    if (d.getUTCDate() < sd) m -= 1;
    const a = new Date(Date.UTC(y, m, sd)), b = new Date(Date.UTC(y, m + 1, sd));
    return { start: a.toISOString().slice(0, 10), end: addDays(b.toISOString().slice(0, 10), -1) };
  }
  const len = PERIOD_DAYS[s.calendarType];
  if (!len) throw new HttpError(409, "Booma handles weekly, fortnightly, four-weekly or monthly pay calendars.");
  const n = Math.floor((Date.parse(day) - Date.parse(start)) / (len * 864e5));
  const a = addDays(start, n * len);
  return { start: a, end: addDays(a, len - 1) };
}

// ---------- hours → lines ----------
/** A starting split for one person's days: weekdays up to 7.6 h ordinary and the rest overtime; Saturday and Sunday separately. */
export function suggestLines(dates, hoursByDate) {
  const types = ["ordinary", "overtime", "saturday", "sunday", "publicHoliday"];
  const lines = Object.fromEntries(types.map((t) => [t, dates.map(() => 0)]));
  dates.forEach((d, i) => {
    const h = Math.round((hoursByDate[d] || 0) * 100) / 100;
    if (!h) return;
    const dow = new Date(d + "T00:00:00Z").getUTCDay();
    if (dow === 6) lines.saturday[i] = h;
    else if (dow === 0) lines.sunday[i] = h;
    else { lines.ordinary[i] = Math.min(h, 7.6); lines.overtime[i] = Math.round(Math.max(0, h - 7.6) * 100) / 100; }
  });
  return lines;
}

export function registerPayrollRoutes(router) {
  // ----- settings -----
  router.get("/api/payroll/setup", async ({ env, user }) => {
    requireRole(user, "admin");
    const s = await payrollSettings(env), c = await payrollConnected(env);
    const out = { success: true, settings: s, connected: c.connected, hasScopes: c.scopes, hourTypes: HOUR_TYPES, leaveKinds: LEAVE_KINDS, calendars: [], earningsRates: [], leaveTypes: [], problem: "" };
    if (s.enabled && c.scopes) {
      try {
        const [cal, items] = await Promise.all([xeroPayroll(env, "/PayrollCalendars"), xeroPayroll(env, "/PayItems")]);
        out.calendars = (cal.PayrollCalendars || []).map((x) => ({ id: x.PayrollCalendarID, name: x.Name, type: x.CalendarType, start: xeroDay(x.StartDate) }));
        const pi = items.PayItems || {};
        out.earningsRates = (pi.EarningsRates || []).filter((x) => x.CurrentRecord !== false).map((x) => ({ id: x.EarningsRateID, name: x.Name, type: x.EarningsType || "", rateType: x.RateType || "" }));
        out.leaveTypes = (pi.LeaveTypes || []).map((x) => ({ id: x.LeaveTypeID, name: x.Name, paid: x.IsPaidLeave !== false }));
      } catch (err) { out.problem = err.message; }
    }
    return json(out);
  });
  router.put("/api/payroll/setup", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), s = await payrollSettings(env);
    if (typeof b.enabled === "boolean") s.enabled = b.enabled;
    if (b.calendar && typeof b.calendar === "object") {
      if (!isDay(b.calendar.start)) throw new HttpError(400, "That pay calendar has no start date.");
      Object.assign(s, { calendarId: clip(b.calendar.id, 60), calendarName: clip(b.calendar.name, 80), calendarType: clip(b.calendar.type, 20), calendarStart: b.calendar.start });
    }
    if (b.rates && typeof b.rates === "object") s.rates = Object.fromEntries(Object.keys(HOUR_TYPES).map((k) => [k, clip(b.rates[k] || "", 60)]).filter(([, v]) => v));
    if (b.leaveTypes && typeof b.leaveTypes === "object") s.leaveTypes = Object.fromEntries(Object.keys(LEAVE_KINDS).map((k) => [k, clip(b.leaveTypes[k] || "", 60)]).filter(([, v]) => v));
    await saveSettings(env, s);
    return json({ success: true, settings: s });
  });

  // ----- one person -----
  router.get("/api/payroll/person/:userId", async ({ env, params, user }) => {
    const admin = user.role === "admin";
    if (!admin && user.id !== params.userId) throw new HttpError(403, "That's someone else's pay.");
    const s = await payrollSettings(env);
    const p = await env.DB.prepare("SELECT * FROM payroll_employees WHERE user_id = ?").bind(params.userId).first() || {};
    const out = { success: true, enabled: s.enabled, detailsWaiting: Boolean(p.pending_details), detailsGivenAt: p.details_given_at || null, tfnLast3: p.tfn_last3 || null,
      tfnExemption: p.tfn_exemption || null, bankLast3: p.bank_last3 || null, superSummary: p.super_summary || null, inXero: Boolean(p.xero_employee_id), sentAt: p.sent_at || null };
    if (admin) Object.assign(out, { payBasis: p.pay_basis || "", hourlyRate: p.hourly_rate, annualSalary: p.annual_salary, hoursPerWeek: p.hours_per_week, earningsRateId: p.earnings_rate_id || "", lastError: p.last_error || "" });
    return json(out);
  });
  // The person gives their own tax declaration, bank and super (never through View as; never by the owner for them).
  router.put("/api/payroll/details/:userId", async ({ env, params, request, user }) => {
    if (user.id !== params.userId || user.realUser) throw new HttpError(403, "Only the person themselves can give their tax file number and bank details.");
    const d = detailsInput(await readJson(request)), at = nowIso();
    const box = await sealSecret(env, JSON.stringify(d));
    await env.DB.prepare(`INSERT INTO payroll_employees (user_id, pending_details, details_given_at, details_signed, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET pending_details = excluded.pending_details, details_given_at = excluded.details_given_at, details_signed = excluded.details_signed, updated_at = excluded.updated_at`)
      .bind(user.id, box, at, d.signed, at).run();
    await log(env, user.id, "Pay details given", "Tax declaration, bank and super (kept encrypted until sent to Xero)", user.id);
    return json({ success: true });
  });
  router.put("/api/payroll/pay/:userId", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    if (!["hourly", "salary"].includes(b.payBasis)) throw new HttpError(400, "Choose hourly or salary.");
    const num = (v, lo, hi, msg) => { const n = Number(v); if (!(n >= lo && n <= hi)) throw new HttpError(400, msg); return Math.round(n * 100) / 100; };
    const hourly = b.payBasis === "hourly" ? num(b.hourlyRate, 15, 500, "Check the hourly rate.") : null;
    const salary = b.payBasis === "salary" ? num(b.annualSalary, 20000, 1000000, "Check the annual salary.") : null;
    const hours = num(b.hoursPerWeek, 1, 60, "Check the ordinary hours per week.");
    await env.DB.prepare(`INSERT INTO payroll_employees (user_id, pay_basis, hourly_rate, annual_salary, hours_per_week, earnings_rate_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET pay_basis = excluded.pay_basis, hourly_rate = excluded.hourly_rate, annual_salary = excluded.annual_salary, hours_per_week = excluded.hours_per_week, earnings_rate_id = excluded.earnings_rate_id, updated_at = excluded.updated_at`)
      .bind(params.userId, b.payBasis, hourly, salary, hours, clip(b.earningsRateId || "", 60) || null, nowIso()).run();
    await log(env, params.userId, "Pay changed", b.payBasis === "hourly" ? `$${hourly}/hour, ${hours} h/week` : `$${salary}/year, ${hours} h/week`, user.id);
    return json({ success: true });
  });

  // Create or update the employee in Xero Payroll.
  router.post("/api/payroll/send/:userId", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const s = await payrollSettings(env);
    if (!s.enabled) throw new HttpError(409, "Turn payroll on in Settings › Money › Payroll first.");
    const c = await payrollConnected(env);
    if (!c.scopes) throw new HttpError(409, "Reconnect Xero (Settings › Money › Invoicing & Xero) so Booma has payroll permission.");
    if (!s.calendarId) throw new HttpError(409, "Choose the pay calendar in Settings › Money › Payroll first.");
    const u = await env.DB.prepare("SELECT u.*, p.* FROM users u LEFT JOIN staff_profiles p ON p.user_id = u.id WHERE u.id = ?").bind(params.userId).first();
    if (!u) throw new HttpError(404, "That person wasn't found.");
    const pe = await env.DB.prepare("SELECT * FROM payroll_employees WHERE user_id = ?").bind(params.userId).first();
    if (!pe || !pe.pay_basis) throw new HttpError(400, "Set their pay (hourly rate or salary) first.");
    const name = splitName(u.legal_name || u.name);
    if (!name) throw new HttpError(400, "Add their full legal name in their HR file › Details.");
    if (!u.date_of_birth) throw new HttpError(400, "Xero needs their date of birth – they can add it in their HR file › Details.");
    if (!u.start_date) throw new HttpError(400, "Add their start date in their HR file › Details.");
    const addr = splitAddress(u.home_address);
    if (!addr) throw new HttpError(400, "Write their home address as: street, suburb STATE postcode (e.g. 12 Board Street, Deagon QLD 4017).");
    const ordinaryId = pe.earnings_rate_id || s.rates.ordinary;
    if (!ordinaryId) throw new HttpError(409, "Choose the Xero earnings rate for ordinary hours in Settings › Money › Payroll.");
    let d = null;
    if (pe.pending_details) { try { d = JSON.parse(await openSecret(env, pe.pending_details)); } catch { throw new HttpError(500, "Their pay details couldn't be read – ask them to enter them again."); } }
    if (!pe.xero_employee_id && !d) throw new HttpError(400, "They haven't given their tax declaration and bank details yet (their HR file › Pay details).");
    const basis = { full_time: "FULLTIME", part_time: "PARTTIME", casual: "CASUAL", apprentice: "FULLTIME", trainee: "FULLTIME" }[u.employment_type] || ((pe.hours_per_week || 0) >= 38 ? "FULLTIME" : "PARTTIME");
    const emp = {
      ...(pe.xero_employee_id ? { EmployeeID: pe.xero_employee_id } : {}),
      ...name, DateOfBirth: u.date_of_birth, StartDate: u.start_date, HomeAddress: addr, Email: u.personal_email || u.email, Mobile: u.mobile || u.phone || undefined,
      JobTitle: u.job_title || undefined, Classification: u.classification || undefined, EmploymentType: "EMPLOYEE", IncomeType: "SALARYANDWAGES",
      OrdinaryEarningsRateID: ordinaryId, PayrollCalendarID: s.calendarId, Status: "ACTIVE",
      PayTemplate: { EarningsLines: [pe.pay_basis === "salary"
        ? { EarningsRateID: ordinaryId, CalculationType: "ANNUALSALARY", AnnualSalary: pe.annual_salary, NumberOfUnitsPerWeek: pe.hours_per_week }
        : { EarningsRateID: ordinaryId, CalculationType: "ENTEREARNINGSRATE", RatePerUnit: pe.hourly_rate, NumberOfUnitsPerWeek: pe.hours_per_week }] }
    };
    if (d) {
      emp.TaxDeclaration = { EmploymentBasis: basis, AustralianResidentForTaxPurposes: d.tax.residency === "resident", ResidencyStatus: RESIDENCY[d.tax.residency],
        TaxFreeThresholdClaimed: d.tax.taxFreeThreshold, HasLoanOrStudentDebt: d.tax.studyLoan,
        ...(d.tax.tfn ? { TaxFileNumber: d.tax.tfn } : { TFNExemptionType: TFN_EXEMPT[d.tax.exemption] }) };
      emp.BankAccounts = [{ StatementText: "Wages", AccountName: d.bank.name, BSB: d.bank.bsb, AccountNumber: d.bank.account, Remainder: true }];
      if (d.super?.choice === "own") {
        const funds = (await xeroPayroll(env, "/Superfunds")).SuperFunds || [];
        let f = funds.find((x) => String(x.USI || "").toUpperCase() === d.super.usi);
        if (!f) f = ((await xeroPayroll(env, "/Superfunds", { method: "POST", body: [{ Type: "REGULATED", USI: d.super.usi }], idempotencyKey: "booma-fund-" + d.super.usi })).SuperFunds || [])[0];
        if (f?.SuperFundID) emp.SuperMemberships = [{ SuperFundID: f.SuperFundID, EmployeeNumber: d.super.member }];
      }
    }
    try {
      const res = await xeroPayroll(env, pe.xero_employee_id ? "/Employees/" + encodeURIComponent(pe.xero_employee_id) : "/Employees", { method: "POST", body: [emp], idempotencyKey: pe.xero_employee_id ? undefined : "booma-emp-" + params.userId + "-" + (pe.details_given_at || "") });
      const id = (res.Employees || [])[0]?.EmployeeID || pe.xero_employee_id;
      if (!id) throw new HttpError(502, "Xero didn't return the employee.");
      await env.DB.prepare(`UPDATE payroll_employees SET xero_employee_id = ?, sent_at = ?, sent_by = ?, last_error = NULL, updated_at = ?
        ${d ? ", pending_details = NULL, tfn_last3 = ?, tfn_exemption = ?, bank_last3 = ?, super_summary = ?" : ""} WHERE user_id = ?`)
        .bind(id, nowIso(), user.id, nowIso(), ...(d ? [last3(d.tax.tfn), d.tax.exemption || null, last3(d.bank.account), superSummary(d.super)] : []), params.userId).run();
      await log(env, params.userId, pe.xero_employee_id ? "Updated in Xero Payroll" : "Added to Xero Payroll", d ? "Tax declaration, bank and super sent; the copy in Booma was wiped" : "Pay and details", user.id);
      return json({ success: true, xeroEmployeeId: id, superNote: d?.super && d.super.choice !== "own" ? (d.super.choice === "stapled" ? "Request their stapled super fund from the ATO (ATO Online services › Employees) and add it in Xero." : "Add your default super fund to them in Xero.") : "" });
    } catch (err) {
      await env.DB.prepare("UPDATE payroll_employees SET last_error = ? WHERE user_id = ?").bind(String(err.message).slice(0, 500), params.userId).run();
      throw err;
    }
  });

  // ----- timesheets and the pay run -----
  router.get("/api/payroll/period", async ({ env, url, user }) => {
    requireRole(user, "admin");
    const s = await payrollSettings(env), today = brisbaneToday();
    let p = periodFor(s, url.searchParams.get("start") && isDay(url.searchParams.get("start")) ? url.searchParams.get("start") : today);
    if (!url.searchParams.get("start") && p.end >= today) p = periodFor(s, addDays(p.start, -1)); // the last period that has ended
    const dates = []; for (let d = p.start; d <= p.end; d = addDays(d, 1)) dates.push(d);
    const people = (await env.DB.prepare("SELECT u.id, u.name, pe.xero_employee_id, pe.pay_basis FROM payroll_employees pe JOIN users u ON u.id = pe.user_id WHERE pe.xero_employee_id IS NOT NULL ORDER BY u.name").all()).results;
    const t = await timesheets(env, p.start, p.end, null);
    const leave = (await env.DB.prepare("SELECT user_id, kind, start_date, end_date, part_day, hours FROM leave_requests WHERE status = 'approved' AND start_date <= ? AND end_date >= ?").bind(p.end, p.start).all()).results;
    const sent = (await env.DB.prepare("SELECT * FROM payroll_timesheets WHERE period_start = ?").bind(p.start).all()).results;
    const run = await env.DB.prepare("SELECT * FROM payroll_runs WHERE period_start = ? ORDER BY created_at DESC LIMIT 1").bind(p.start).first();
    const out = people.map((x) => {
      const tp = t.people.find((y) => y.userId === x.id), hours = {}, open = [];
      for (const d of tp?.days || []) { hours[d.date] = Math.round(((d.minutes.paid || 0) / 60) * 100) / 100; if (d.open) open.push(d.date); }
      const saved = sent.find((y) => y.user_id === x.id);
      let lines = saved ? JSON.parse(saved.lines_json) : null;
      if (!lines) lines = suggestLines(dates, hours);
      return { userId: x.id, name: x.name, payBasis: x.pay_basis, hours, notEnded: open, lines,
        leave: leave.filter((l) => l.user_id === x.id).map((l) => ({ kind: LEAVE_KINDS[l.kind] || "Leave", start: l.start_date, end: l.end_date, partDay: l.part_day, hours: l.hours })),
        sentAt: saved?.sent_at || null, error: saved?.error || "" };
    });
    const prev = periodFor(s, addDays(p.start, -1)), next = periodFor(s, addDays(p.end, 1));
    return json({ success: true, period: p, prev: prev.start, next: next.start <= today ? next.start : null, dates, people: out, hourTypes: HOUR_TYPES, rates: s.rates,
      run: run ? { status: run.status, createdAt: run.created_at, error: run.error || "" } : null, calendarName: s.calendarName });
  });
  router.post("/api/payroll/timesheets", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const s = await payrollSettings(env), b = await readJson(request);
    if (!isDay(b.start)) throw new HttpError(400, "Choose the pay period.");
    const p = periodFor(s, b.start);
    if (p.start !== b.start) throw new HttpError(400, "That isn't the start of a pay period.");
    const n = Math.round((Date.parse(p.end) - Date.parse(p.start)) / 864e5) + 1;
    const results = [];
    for (const x of Array.isArray(b.people) ? b.people : []) {
      const pe = await env.DB.prepare("SELECT pe.*, u.name FROM payroll_employees pe JOIN users u ON u.id = pe.user_id WHERE pe.user_id = ?").bind(x.userId).first();
      if (!pe?.xero_employee_id) { results.push({ userId: x.userId, error: "Not in Xero Payroll yet" }); continue; }
      const lines = {};
      for (const k of Object.keys(HOUR_TYPES)) {
        const arr = Array.isArray(x.lines?.[k]) ? x.lines[k].map((v) => Math.round(Math.max(0, Math.min(24, Number(v) || 0)) * 100) / 100) : [];
        if (arr.length && arr.length !== n) throw new HttpError(400, "The hours don't match the pay period.");
        if (arr.some((v) => v > 0)) lines[k] = arr;
      }
      const missing = Object.keys(lines).filter((k) => !s.rates[k]);
      if (missing.length) { results.push({ userId: x.userId, name: pe.name, error: "Choose the Xero earnings rate for " + missing.map((k) => HOUR_TYPES[k].toLowerCase()).join(", ") + " in Settings › Money › Payroll" }); continue; }
      const total = Math.round(Object.values(lines).flat().reduce((t, v) => t + v, 0) * 100) / 100;
      const prev = await env.DB.prepare("SELECT xero_timesheet_id FROM payroll_timesheets WHERE user_id = ? AND period_start = ?").bind(x.userId, p.start).first();
      const sheet = { EmployeeID: pe.xero_employee_id, StartDate: p.start, EndDate: p.end, Status: "DRAFT", TimesheetLines: Object.entries(lines).map(([k, units]) => ({ EarningsRateID: s.rates[k], NumberOfUnits: units })) };
      if (prev?.xero_timesheet_id) sheet.TimesheetID = prev.xero_timesheet_id;
      let xid = prev?.xero_timesheet_id || null, error = null;
      try {
        const res = await xeroPayroll(env, prev?.xero_timesheet_id ? "/Timesheets/" + encodeURIComponent(prev.xero_timesheet_id) : "/Timesheets", { method: "POST", body: [sheet] });
        xid = (res.Timesheets || [])[0]?.TimesheetID || xid;
      } catch (err) { error = String(err.message).slice(0, 400); }
      await env.DB.prepare(`INSERT INTO payroll_timesheets (user_id, period_start, period_end, lines_json, total_hours, xero_timesheet_id, sent_at, sent_by, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, period_start) DO UPDATE SET lines_json = excluded.lines_json, total_hours = excluded.total_hours, xero_timesheet_id = excluded.xero_timesheet_id, sent_at = excluded.sent_at, sent_by = excluded.sent_by, error = excluded.error`)
        .bind(x.userId, p.start, p.end, JSON.stringify({ ...Object.fromEntries(Object.keys(HOUR_TYPES).map((k) => [k, lines[k] || Array(n).fill(0)])) }), total, xid, error ? null : nowIso(), user.id, error).run();
      if (!error) await log(env, x.userId, "Timesheet sent to Xero", `${p.start} to ${p.end}: ${total} hours`, user.id);
      results.push({ userId: x.userId, name: pe.name, total, error });
    }
    return json({ success: true, results });
  });
  router.post("/api/payroll/payrun", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const s = await payrollSettings(env), b = await readJson(request);
    if (!isDay(b.start)) throw new HttpError(400, "Choose the pay period.");
    const p = periodFor(s, b.start), id = newId("prun_");
    try {
      const res = await xeroPayroll(env, "/PayRuns", { method: "POST", body: [{ PayrollCalendarID: s.calendarId }], idempotencyKey: "booma-payrun-" + s.calendarId + "-" + p.start });
      const r = (res.PayRuns || [])[0] || {};
      await env.DB.prepare("INSERT INTO payroll_runs (id, period_start, period_end, xero_payrun_id, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, p.start, p.end, r.PayRunID || null, r.PayRunStatus || "DRAFT", user.id, nowIso()).run();
      return json({ success: true, payRunId: r.PayRunID || null, periodStart: xeroDay(r.PayRunPeriodStartDate) || p.start, periodEnd: xeroDay(r.PayRunPeriodEndDate) || p.end });
    } catch (err) {
      await env.DB.prepare("INSERT INTO payroll_runs (id, period_start, period_end, status, created_by, created_at, error) VALUES (?, ?, ?, 'failed', ?, ?, ?)").bind(id, p.start, p.end, user.id, nowIso(), String(err.message).slice(0, 400)).run();
      throw err;
    }
  });
}

// ----- approved leave → Xero leave application -----
leaveHooks.approved = async (env, leaveId) => {
  const s = await payrollSettings(env);
  if (!s.enabled) return;
  const l = await env.DB.prepare("SELECT l.*, pe.xero_employee_id FROM leave_requests l LEFT JOIN payroll_employees pe ON pe.user_id = l.user_id WHERE l.id = ?").bind(leaveId).first();
  if (!l?.xero_employee_id) return;
  const typeId = s.leaveTypes[l.kind];
  if (!typeId) { await env.DB.prepare("UPDATE leave_requests SET xero_error = ? WHERE id = ?").bind("No Xero leave type chosen for this kind of leave – add it in Xero by hand", l.id).run(); return; }
  try {
    const res = await xeroPayroll(env, "/LeaveApplications", { method: "POST", body: [{ EmployeeID: l.xero_employee_id, LeaveTypeID: typeId, Title: l.kind === "fdv" ? "Leave" : LEAVE_KINDS[l.kind], StartDate: l.start_date, EndDate: l.end_date }], idempotencyKey: "booma-leave-" + l.id });
    const id = (res.LeaveApplications || [])[0]?.LeaveApplicationID || null;
    await env.DB.prepare("UPDATE leave_requests SET xero_leave_id = ?, xero_error = NULL WHERE id = ?").bind(id, l.id).run();
  } catch (err) {
    await env.DB.prepare("UPDATE leave_requests SET xero_error = ? WHERE id = ?").bind(String(err.message).slice(0, 300), l.id).run();
  }
};
leaveHooks.cancelled = async (env, leaveId) => {
  const l = await env.DB.prepare("SELECT xero_leave_id FROM leave_requests WHERE id = ?").bind(leaveId).first();
  if (l?.xero_leave_id) await env.DB.prepare("UPDATE leave_requests SET xero_error = ? WHERE id = ?").bind("Cancelled in Booma – also delete it in Xero Payroll › Leave", leaveId).run();
};

/** For checks elsewhere (the Starting checklist). */
export async function payrollReady(env, userId) {
  const r = await env.DB.prepare("SELECT xero_employee_id, tfn_last3, tfn_exemption FROM payroll_employees WHERE user_id = ?").bind(userId).first().catch(() => null);
  return Boolean(r?.xero_employee_id && (r.tfn_last3 || r.tfn_exemption));
}
export { payrollWanted };
