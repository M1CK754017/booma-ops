#!/usr/bin/env node
/*
 * Update 124: builds the demo's made-up data (src/demo/seed-data.js).
 *
 *   node scripts/demo/build-seed.mjs
 *
 * Runs the app on this computer with the demo's pretend services and a throw-away database, then drives it the way
 * people would: customers are added, jobs booked, reports filled in, invoices made and paid, quotes sent, emails
 * received. Then every table is saved into seed-data.js. Nothing here talks to Cloudflare or any real service.
 * The clock is moved back while each job is "done", so dates look natural; the demo moves them up to today when it loads.
 * Needs Node 22.5 or newer (node:sqlite). Re-run after changing the database (new migrations) so the data matches.
 */
import { register } from "node:module";
register(new URL("../../tests/loader.mjs", import.meta.url).href);
import { writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";

const ROOT = new URL("../..", import.meta.url).pathname;
const ORIGIN = "https://demo.invalid"; // swapped for the demo's own address when the data is loaded
const DAY = 864e5;

// ---------- a clock that can be moved (so a job "done" 3 weeks ago is dated then) ----------
const RealDate = Date;
let shift = 0;
class TravelDate extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
}
globalThis.Date = TravelDate;
const travelTo = (iso) => { shift = RealDate.parse(iso) - RealDate.now(); };
const travelHome = () => { shift = 0; };

// nothing leaves this computer while building
globalThis.fetch = async () => new Response(JSON.stringify({ message: "offline while building the demo data" }), { status: 503 });

const { makeD1, makeR2, makeAssets } = await import(ROOT + "tests/shims.mjs");
const worker = (await import(ROOT + "src/index.js")).default;
const { hashPassword } = await import(ROOT + "src/lib/auth.js");
const F = await import(ROOT + "src/demo/fakes.js");
const { brisbaneToday } = await import(ROOT + "src/demo/seed.js");

// ---------- made-up but steady (same data every build) ----------
let seedN = 124;
const rnd = () => { seedN = (seedN + 0x6d2b79f5) | 0; let t = Math.imul(seedN ^ (seedN >>> 15), 1 | seedN); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;

const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), SESSION_SECRET: "demo-build-".padEnd(48, "x"), DEMO_MODE: "1", PUBLIC_BASE_URL: ORIGIN,
  BUSINESS_NAME: "Booma Pest Control (Demo)" };
const db = env.DB.raw;
const pending = []; const ctx = { waitUntil: (p) => pending.push(Promise.resolve(p).catch(() => {})) };
// Columns that default to "now" are filled by the database with the real clock, not the moved one: put them back
// to the moved time after every step (only values written during this build, never far-future dates).
const BUILD_START = new RealDate().toISOString();
let NOW_COLS = null;
function fixNowDefaults() {
  if (!shift) return;
  NOW_COLS ||= db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .flatMap((t) => db.prepare(`PRAGMA table_info("${t.name}")`).all().filter((c) => /now/i.test(String(c.dflt_value || ""))).map((c) => [t.name, c.name]));
  const moved = new RealDate(RealDate.now() + shift).toISOString(), until = new RealDate(RealDate.now() + 864e5).toISOString();
  for (const [t, c] of NOW_COLS) db.prepare(`UPDATE "${t}" SET "${c}" = ? WHERE "${c}" >= ? AND "${c}" < ?`).run(moved, BUILD_START, until);
}
const jar = {}; // who -> cookie (signed in again when the moved clock has expired a session)
async function call(who, path, method = "GET", body, { ok = true } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!jar[who]) jar[who] = await login(who, PW);
    const h = { Cookie: jar[who] };
    if (body !== undefined) h["Content-Type"] = "application/json";
    const r = await worker.fetch(new Request(ORIGIN + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" }), env, ctx);
    await Promise.all(pending.splice(0));
    fixNowDefaults();
    const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
    if (r.status === 401 && attempt === 0) { jar[who] = null; continue; }
    if (ok && (r.status >= 400)) throw new Error(`${method} ${path} → ${r.status}: ${j.error || j.message || j.raw || text.slice(0, 200)}`);
    return Object.assign(j, { __status: r.status });
  }
}
async function form(path, fields = {}) { // a public form post (the pretend payment page)
  const r = await worker.fetch(new Request(ORIGIN + path, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" }), env, ctx);
  await Promise.all(pending.splice(0));
  fixNowDefaults();
  return r.status;
}
async function login(email, password) {
  const r = await worker.fetch(new Request(ORIGIN + "/login", { method: "POST", body: new URLSearchParams({ email, password }), redirect: "manual" }), env, ctx);
  const c = r.headers.get("Set-Cookie");
  if (!c) throw new Error("Couldn't sign in as " + email + " (" + r.status + ")");
  return c.split(";")[0];
}

const TODAY = brisbaneToday();
const dayIso = (offset) => new RealDate(RealDate.parse(TODAY + "T00:00:00Z") + offset * DAY).toISOString().slice(0, 10);
const at = (offset, hm) => dayIso(offset) + "T" + hm + ":00+10:00";
const dow = (offset) => new RealDate(RealDate.parse(dayIso(offset) + "T00:00:00Z")).getUTCDay();
console.log("Building the demo data for", TODAY);

// ---------- people ----------
const PW = "build-only-" + webcrypto.randomUUID();
const hash = await hashPassword(PW);
const staff = [
  { id: "demo_u_setup", email: "setup@demopestco.example", name: "Demo setup", role: "admin", phone: null, lic: null },
  { id: "demo_u_jake", email: "jake@demopestco.example", name: "Jake Morrison", role: "technician", phone: "+61491570156", lic: "PMT00000101", ghl: "gu_jake" },
  { id: "demo_u_priya", email: "priya@demopestco.example", name: "Priya Shah", role: "technician", phone: "+61491570157", lic: "PMT00000102", ghl: "gu_priya" },
  { id: "demo_u_sarah", email: "sarah@demopestco.example", name: "Sarah Collins", role: "office", phone: "+61491570158", lic: null }
];
for (const s of staff) db.prepare("INSERT INTO users (id, email, name, role, phone, licence_numbers, password_hash, ghl_user_id) VALUES (?,?,?,?,?,?,?,?)").run(s.id, s.email, s.name, s.role, s.phone, s.lic, hash, s.ghl || null);
const techs = staff.filter((s) => s.role === "technician");

db.prepare("INSERT INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1, 'demo-tenant', 'Demo business (pretend Xero)', 'demo-access', 'demo-refresh', '2999-01-01T00:00:00Z', ?)")
  .run("offline_access openid profile email accounting.transactions accounting.settings accounting.contacts payroll.employees payroll.timesheets payroll.payruns payroll.settings");
const setting = (k, v) => db.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, JSON.stringify(v));
setting("business", { name: "Booma Pest Control (Demo)", prefix: "BPC", seeded: true, version: String(RealDate.now()) });
setting("branding", { appName: "Booma Pest Control (Demo)", shortName: "Booma Demo", version: String(RealDate.now()) });
setting("social", { monthlyLimit: 100 }); // the demo's AI: real Cloudflare AI, a low monthly limit
db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('office_suburb', 'Sandgate')").run();

await F.saveState(env.DB, "ghl.calendar", { ...F.GHL_CAL_EMPTY, users: techs.map((t) => ({ id: t.ghl, name: t.name, firstName: t.name.split(" ")[0], lastName: t.name.split(" ")[1], email: t.email, phone: t.phone, roles: { role: "user" } })) });

travelTo(at(-95, "08:00"));
const admin = "setup@demopestco.example", office = "sarah@demopestco.example";
const cookieOf = Object.fromEntries(staff.map((s) => [s.id, s.email]));

// ---------- a company Booma services under its own name (subcontract work) ----------
const company = (await call(admin, "/api/companies", "POST", { name: "Bayside Termite Services", abn: "", address: "12 Example Street, Redcliffe QLD 4020", phone: "07 5550 0190",
  email: "office@baysidetermite.example", reportEmail: "reports@baysidetermite.example", website: "", brandColour: "#1f5fa8", accentColour: "#f2a900" })).company;

// ---------- customers (Brisbane north side) ----------
const SUBURBS = [["Sandgate", "4017"], ["Brighton", "4017"], ["Deagon", "4017"], ["Shorncliffe", "4017"], ["Bracken Ridge", "4017"], ["Boondall", "4034"], ["Taigum", "4018"], ["Zillmere", "4034"],
  ["Aspley", "4034"], ["Chermside", "4032"], ["Geebung", "4034"], ["Nundah", "4012"], ["Wavell Heights", "4012"], ["Carseldine", "4034"], ["Redcliffe", "4020"], ["Scarborough", "4020"],
  ["Margate", "4019"], ["Clontarf", "4019"], ["Woody Point", "4019"], ["Kippa-Ring", "4021"], ["North Lakes", "4509"], ["Mango Hill", "4509"], ["Petrie", "4502"], ["Strathpine", "4500"]];
const STREETS = ["Example", "Banksia", "Wattle", "Seaview", "Ocean", "Cribb", "Jacaranda", "Poinciana", "Curlew", "Pelican", "Moreton", "Bramble", "Lilly Pilly", "Tallowwood", "Ironbark", "Grevillea"];
const KINDS = ["Street", "Avenue", "Parade", "Court", "Crescent", "Road", "Drive", "Close"];
const FIRST = ["Olivia", "Liam", "Charlotte", "Noah", "Amelia", "Jack", "Isla", "William", "Mia", "Oliver", "Ava", "Henry", "Grace", "Leo", "Chloe", "Lucas", "Zoe", "Thomas", "Ruby", "James",
  "Harper", "Ethan", "Sophie", "Mason", "Ella", "Daniel", "Matilda", "Samuel", "Hannah", "Lachlan", "Emily", "Ryan"];
const LAST = ["Nguyen", "Smith", "Kelly", "Wilson", "Taylor", "Brown", "Patel", "Martin", "O'Connor", "Walker", "Harris", "Lee", "Thompson", "White", "Campbell", "Anderson", "Clarke", "Young",
  "Mitchell", "Ryan", "Murphy", "Chen", "Roberts", "Evans", "Hughes", "Scott", "Baker", "Turner", "Fraser", "Hall"];
// ACMA's numbers kept for fiction (mobiles) and the 07 5550 range (landlines) – no real person can be texted.
const MOBILES = ["0491570006", "0491570110", "0491570313", "0491570737", "0491571266", "0491571491", "0491571804", "0491572549", "0491572665", "0491572983", "0491573770", "0491573087",
  "0491574118", "0491574632", "0491575254", "0491575789", "0491576398", "0491576801", "0491577426", "0491577644", "0491578957", "0491578148", "0491578888", "0491579212", "0491579760", "0491579455"];
const BUSINESSES = [
  { name: "Shorncliffe Pier Café", type: "Commercial", interval: "Monthly", pests: ["Cockroaches", "Rodents"] },
  { name: "Bayview Childcare Centre", type: "Commercial", interval: "Quarterly", pests: ["Ants", "Spiders", "Cockroaches"] },
  { name: "Northside Property Management", type: "Property Manager", interval: "One-off", pests: ["Cockroaches", "Spiders"] },
  { name: "Redcliffe Bakehouse", type: "Commercial", interval: "Monthly", pests: ["Cockroaches", "Rodents"] },
  { name: "Seaside Gardens Body Corporate", type: "Strata", interval: "6 Monthly", pests: ["Ants", "Spiders"] }
];
const SOURCES = ["referral", "google_ads", "meta_ads", "seo", "gbp", "repeat", "agent", "local"];

const customers = [];
let landline = 110;
for (let i = 0; i < 42; i++) {
  travelTo(at(-95 + i * 2, "10:15"));
  const [suburb, postcode] = SUBURBS[i % SUBURBS.length];
  const street = `${3 + Math.floor(rnd() * 180)} ${pick(STREETS)} ${pick(KINDS)}`;
  const biz = i % 8 === 3 ? BUSINESSES[(i - 3) / 8] : null;
  const firstName = FIRST[i % FIRST.length], lastName = LAST[(i * 7) % LAST.length];
  const owned = i >= 36 && i < 40; // Bayside Termite's customers
  const phone = i < MOBILES.length ? MOBILES[i] : "0755500" + String(landline++).padStart(3, "0");
  const email = `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z.]/g, "") + i + "@example.com";
  const type = biz ? biz.type : i % 11 === 5 ? "End of Lease" : "Residential";
  const body = { firstName, lastName, phone, email, customerType: type, address: { street, suburb, state: "QLD", postcode },
    ...(biz ? { kind: "business", businessName: biz.name, contactRole: biz.type === "Strata" ? "Strata manager" : "Manager" } : {}),
    ...(owned ? { ownerCompanyId: company.id } : { leadSource: pick(SOURCES) }), tags: i % 5 === 0 ? ["vip"] : [], ignoreDuplicates: true };
  const r = await call(admin, "/api/customers/new", "POST", body);
  customers.push({ ...r.customer, firstName, lastName, suburb, street, postcode, biz, owned, type, interval: biz ? biz.interval : pick(["12 Monthly", "12 Monthly", "6 Monthly", "One-off"]) });
}
console.log("✓", customers.length, "customers");

// ---------- the calendar: 8 weeks back, 3 weeks ahead ----------
const JOBS = [
  { title: "General pest control", pests: ["Cockroaches", "Spiders", "Ants"], price: 245, mins: 60, cal: "cal_pest" },
  { title: "General pest control", pests: ["Cockroaches", "Spiders", "Silverfish"], price: 265, mins: 60, cal: "cal_pest" },
  { title: "Cockroach treatment", pests: ["Cockroaches"], price: 220, mins: 60, cal: "cal_pest" },
  { title: "Ant treatment", pests: ["Ants"], price: 195, mins: 45, cal: "cal_pest" },
  { title: "Rodent baiting", pests: ["Rodents"], price: 210, mins: 45, cal: "cal_pest" },
  { title: "Spider treatment", pests: ["Spiders"], price: 180, mins: 45, cal: "cal_pest" },
  { title: "Flea treatment", pests: ["Fleas"], price: 230, mins: 60, cal: "cal_pest" },
  { title: "Termite inspection", pests: [], price: 330, mins: 120, cal: "cal_termite" }
];
const SLOTS = ["07:30", "09:00", "10:30", "12:30", "14:00", "15:30"];
const events = [];
const cal = await F.loadState(env.DB, "ghl.calendar", F.GHL_CAL_EMPTY);
let ci = 0;
for (let off = -56; off <= 21; off++) {
  const d = dow(off);
  if (d === 0) continue;                     // no Sunday work
  const n = d === 6 ? (chance(0.5) ? 1 : 0) : 2 + Math.floor(rnd() * 3);
  const slots = [...SLOTS].sort(() => rnd() - 0.5).slice(0, n).sort();
  for (const hm of slots) {
    const c = customers[ci++ % customers.length];
    const job = c.biz ? JOBS[c.biz.pests.includes("Rodents") ? 4 : 0] : pick(JOBS);
    const tech = pick(techs);
    const start = at(off, hm), end = new RealDate(RealDate.parse(start) + job.mins * 60e3).toISOString();
    const status = off < 0 ? "showed" : off <= 2 ? "confirmed" : chance(0.25) ? "new" : "confirmed";
    const ev = { id: "ap_demo_" + String(events.length + 1).padStart(3, "0"), calendarId: job.cal, title: `${job.title} – ${c.biz ? c.biz.name : c.firstName + " " + c.lastName}`,
      startTime: start, endTime: end, appointmentStatus: status, assignedUserId: tech.ghl, contactId: c.ghl_contact_id,
      address: `${c.street}, ${c.suburb} QLD ${c.postcode}`, dateAdded: at(off - 10, "09:00") };
    events.push({ ev, c, job, tech, off, hm });
    cal.events.push(ev);
  }
}
await F.saveState(env.DB, "ghl.calendar", cal);
console.log("✓", events.length, "appointments");

// ---------- past jobs: reports, invoices, payments ----------
await call(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", stripeAccountName: "Stripe Clearing", squareAccount: "", squareAccountName: "", bankAccountId: "acc090", bankAccountName: "Business Bank Account", receipts: true });
const PRODUCTS = { Cockroaches: { productId: "prd_goliath_gel", area: "Internal", rate: "Spot", totalApplied: 4, unit: "g" },
  Ants: { productId: "prd_temprid_75", area: "External", rate: "10 mL/L", totalApplied: 5, unit: "L" },
  Spiders: { productId: "prd_biflex_aqua_max", area: "External", rate: "20 mL/10 L", totalApplied: 10, unit: "L" },
  Silverfish: { productId: "prd_stardust_pro", area: "Roof void", rate: "Dust", totalApplied: 250, unit: "g" },
  Fleas: { productId: "prd_biflex_aqua_max", area: "Internal", rate: "20 mL/10 L", totalApplied: 6, unit: "L" } };
const COMMENTS = ["Treated perimeter, eaves and garden beds. Gel applied in kitchen and bathrooms. Advised client to keep pets off treated areas for 2 hours.",
  "Light activity found under kitchen sink and behind fridge. Gel placed in hinges and cracks. Recommend a follow-up in 4 weeks if activity continues.",
  "Ant trails along the driveway edge and back patio. Non-repellent spray applied to entry points and nests found.",
  "Webs removed from eaves and pergola, spider treatment applied to window frames and outdoor furniture.",
  "Rodent droppings in the garage. Lockable bait stations placed in the roof void and garage. Advised sealing the gap under the garage door.",
  "Routine service. No significant activity. Treated internal skirtings and external perimeter as per the program."];
const MEDIUM = ["sms", "sms", "email"];
let reports = 0, invoices = 0, paid = 0, owing = 0, drafts = 0;
const pastJobs = events.filter((x) => x.off < 0 || (x.off === 0 && x.hm < "11:00"));
for (const x of pastJobs) {
  const { ev, c, job, tech, off, hm } = x;
  const techCookie = cookieOf[staff.find((s) => s.ghl === tech.ghl).id];
  const finish = new RealDate(RealDate.parse(ev.startTime) + (job.mins - 5) * 60e3);
  travelTo(finish.toISOString());
  if (job.cal === "cal_termite") continue;                    // termite inspections: shown as done in the calendar (their reports need photos)
  if (off >= -2 && chance(0.3)) {                             // a few recent ones still waiting for the report
    if (chance(0.5)) { await call(techCookie, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: c.ghl_contact_id, appointmentId: ev.id }); drafts++; }
    continue;
  }
  const s = (await call(techCookie, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: c.ghl_contact_id, appointmentId: ev.id })).submission;
  const pests = c.biz ? c.biz.pests : job.pests;
  const data = { ...s.data, serviceDate: dayIso(off), startTime: hm, finishTime: new RealDate(finish.getTime() + 10 * 3600e3).toISOString().slice(11, 16),
    serviceInterval: c.interval, serviceType: [chance(0.7) ? "Routine" : "Initial"], propertyType: [c.biz ? (c.type === "Strata" ? "Strata / unit" : "Commercial") : "Domestic"],
    buildingType: [c.biz ? "Single storey" : pick(["Lowset", "Highset", "Single storey", "Double storey"])], targetPests: pests.length ? pests : ["Cockroaches"],
    windDirection: pick(["NE", "E", "SE", "N"]), windSpeed: 5 + Math.floor(rnd() * 15), temperature: 24 + Math.floor(rnd() * 8),
    products: (pests.length ? pests : ["Cockroaches"]).filter((p) => PRODUCTS[p]).map((p) => PRODUCTS[p]),
    spillKit: "Yes", msds: "Yes", ppeAvailable: "Yes", ppeUsed: ["Gloves", "Safety glasses"], firstAid: "Yes", safeToCommence: "Yes",
    baitStationsServiced: "No", technicianComments: pick(COMMENTS) };
  if (!data.products.length) data.products = [PRODUCTS.Cockroaches];
  const sub = await call(techCookie, `/api/submissions/${s.id}/submit`, "POST", { data });
  if (!sub.submission) throw new Error("Report not submitted: " + JSON.stringify(sub).slice(0, 400));
  reports++;
  if (off < -1 || chance(0.6)) await call(techCookie, `/api/submissions/${s.id}/send`, "POST", { method: c.email && chance(0.6) ? "email" : "sms" }, { ok: false }); // most reports go to the customer
  const price = c.biz ? job.price + 60 : job.price;
  const lines = [{ description: job.title, quantity: 1, unitPrice: price }];
  if (chance(0.15)) lines.push({ description: "Extra treatment – roof void", quantity: 1, unitPrice: 55 });
  const inv = (await call(techCookie, "/api/invoices", "POST", { submissionId: s.id, lineItems: lines })).invoice;
  invoices++;
  const age = -off, roll = rnd();
  const payByCard = async () => {                             // the customer opens the link and pays on the (pretend) card page
    await call(techCookie, `/api/invoices/${inv.id}/pay-link`, "POST", { send: pick(MEDIUM) }, { ok: false });
    const link = db.prepare("SELECT code FROM pay_links WHERE invoice_id = ? ORDER BY rowid DESC").get(inv.id);
    if (!link) return false;
    await form("/p/" + link.code + "/checkout");
    const s2 = db.prepare("SELECT stripe_session_id FROM pay_links WHERE code = ?").get(link.code);
    return Boolean(s2?.stripe_session_id) && (await form("/demo/pay/" + s2.stripe_session_id)) === 303;
  };
  if (roll < 0.45) { if (await payByCard()) paid++; else owing++; }          // paid by card on the day
  else if (roll < 0.7 || age > 30) {                                          // bank transfer a few days later
    travelTo(new RealDate(finish.getTime() + (2 + Math.floor(rnd() * 5)) * DAY).toISOString());
    if (shift < 0) { await call(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: inv.amount_due ?? inv.total, paidOn: new RealDate(RealDate.now() + shift + 10 * 3600e3).toISOString().slice(0, 10), reference: "EFT " + c.lastName.toUpperCase() }); paid++; }
    else owing++;
    travelTo(finish.toISOString());
  } else if (roll < 0.85) {                                                   // link sent, paid a day or two later
    travelTo(new RealDate(finish.getTime() + (1 + Math.floor(rnd() * 2)) * DAY).toISOString());
    if (shift < 0 && await payByCard()) paid++; else owing++;
    travelTo(finish.toISOString());
  } else {                                                                    // still owing (overdue once 14 days old)
    await call(techCookie, `/api/invoices/${inv.id}/send`, "POST", { method: pick(MEDIUM) }, { ok: false });
    owing++;
  }
  if (off < 0) await call(office, `/api/schedule/${ev.id}/complete`, "POST", { contactId: c.ghl_contact_id, completedOn: dayIso(off), serviceType: job.title, review: false, nurture: false, pipeline: false }, { ok: false });
}
console.log(`✓ ${reports} reports, ${drafts} drafts, ${invoices} invoices (${paid} paid, ${owing} owing)`);

// ---------- quotes ----------
const QUOTES = [
  { title: "Termite management – Trelona baiting system", lines: [{ description: "Supply and install 14 in-ground bait stations", quantity: 1, unitPrice: 1650 }, { description: "Monitoring visits (first 12 months)", quantity: 4, unitPrice: 0 }], send: true },
  { title: "Rodent proofing and baiting", lines: [{ description: "Seal entry points (garage and roof line)", quantity: 1, unitPrice: 480 }, { description: "Lockable bait stations", quantity: 4, unitPrice: 45 }], send: true },
  { title: "Quarterly commercial pest program", lines: [{ description: "Quarterly general pest service", quantity: 4, unitPrice: 310 }], send: true },
  { title: "Chemical termite barrier – Termidor", lines: [{ description: "Perimeter trench and treat (approx. 48 m)", quantity: 1, unitPrice: 2380 }], send: false },
  { title: "Bed bug treatment (2 bedrooms)", lines: [{ description: "Initial treatment", quantity: 1, unitPrice: 390 }, { description: "Follow-up treatment (14 days)", quantity: 1, unitPrice: 190 }], send: true }
];
let quotes = 0;
for (const [i, q] of QUOTES.entries()) {
  travelTo(at(-12 + i * 3, "11:20"));
  const c = customers[(i * 5 + 2) % customers.length];
  const r = await call(admin, "/api/quotes", "POST", { customerId: c.id, title: q.title, options: [{ lineItems: q.lines }] }, { ok: false });
  if (!r.quote) { console.log("  (quote skipped:", r.error || r.__status, ")"); continue; }
  quotes++;
  if (q.send) await call(admin, `/api/quotes/${r.quote.id}/send`, "POST", { method: "link" }, { ok: false });
}
console.log("✓", quotes, "quotes");

// ---------- texts from customers (conversations) ----------
travelHome();
const msgs = await F.loadState(env.DB, "ghl.messages", F.GHL_MSG_EMPTY);
const INBOUND = [["Hi, can Jake come Thursday morning instead? Thanks", 2], ["Thanks for today, the kitchen looks great. When is the next service due?", 26], ["Do you treat for wasps? There's a nest under the deck.", 50],
  ["Running 10 min late to let you in sorry!", 75], ["Invoice paid, thanks.", 120], ["Is the spray safe for our cat?", 200]];
for (const [i, [text, minsAgo]] of INBOUND.entries()) {
  const c = customers[(i * 7 + 1) % customers.length];
  let conv = msgs.convs.find((x) => x.contactId === c.ghl_contact_id);
  if (!conv) { conv = { id: "conv_demo_" + i, contactId: c.ghl_contact_id, fullName: c.name, messages: [] }; msgs.convs.push(conv); }
  const when = RealDate.now() - minsAgo * 60e3;
  conv.messages.unshift({ id: "msg_in_" + i, messageType: "TYPE_SMS", direction: "inbound", body: text, dateAdded: new RealDate(when).toISOString(), status: "delivered", attachments: [] });
  Object.assign(conv, { lastMessageBody: text, lastMessageType: "TYPE_SMS", lastMessageDirection: "inbound", lastMessageDate: when, unreadCount: minsAgo < 100 ? 1 : 0 });
}
await F.saveState(env.DB, "ghl.messages", msgs);

// ---------- the Inbox (made-up emails; no mailbox is ever logged in to) ----------
const MB = ["admin@demopestco.example", "office@demopestco.example", "contact@demopestco.example"];
setting("inbox", { on: true, server: "mail.demopestco.example", port: 993, smtpPort: 465, mailboxes: MB.map((address) => ({ address, on: true, box: "demo" })),
  alertUserIds: [], createContacts: false, quietHours: true, aiDailyCap: 50, waitHours: 24 });
const EMAILS = [
  { mb: 2, mins: 35, from: ["Hannah Price", "hannah.price@example.com"], subject: "Quote for termite inspection", category: "lead", urgent: 1,
    body: "Hi, we're buying a house in Aspley and settlement is in 2 weeks. Could you do a pre-purchase termite inspection this week? My number is 0491 570 159. Thanks, Hannah",
    summary: "Pre-purchase termite inspection in Aspley, settlement in 2 weeks.", lead: { name: "Hannah Price", phone: "0491570159", email: "hannah.price@example.com", suburb: "Aspley", service: "Termite inspection" } },
  { mb: 2, mins: 140, from: ["Website form", "noreply@forms.example"], subject: "New enquiry: Cockroaches in kitchen", category: "lead", urgent: 0,
    body: "Name: Marcus Lee\nPhone: 0491 570 160\nSuburb: Chermside\nMessage: German cockroaches in the kitchen of our unit, need someone ASAP.",
    summary: "German cockroaches in a Chermside unit kitchen – wants someone ASAP.", lead: { name: "Marcus Lee", phone: "0491570160", email: "", suburb: "Chermside", service: "Cockroach treatment" }, replyTo: null },
  { mb: 0, mins: 260, from: ["Northside Property Management", "pm@northsidepm.example"], subject: "End of lease flea treatment – 14 Example Court", category: "customer", urgent: 0,
    body: "Hi team, tenant vacating 14 Example Court on Friday. Can you book an end of lease flea treatment for Friday afternoon and send the certificate to us? Thanks, Leah",
    summary: "Book an end of lease flea treatment for Friday afternoon and send the certificate." },
  { mb: 1, mins: 400, from: ["Olivia Nguyen", "olivia.nguyen0@example.com"], subject: "Re: Your service report", category: "customer", urgent: 0,
    body: "Thanks for the report. We've still seen a couple of cockroaches in the bathroom – is that normal after the treatment?",
    summary: "Still seeing a few cockroaches in the bathroom after treatment – asks if that's normal." },
  { mb: 0, mins: 600, from: ["Bayside Termite Services", "office@baysidetermite.example"], subject: "Work order WO-2281 – Woody Point", category: "company", urgent: 0,
    body: "Please complete the annual termite inspection for our client at Woody Point next week and send the report to reports@baysidetermite.example.",
    summary: "Work order: annual termite inspection at Woody Point next week." },
  { mb: 0, mins: 900, from: ["Pest Supplies Australia", "accounts@pestsupplies.example"], subject: "Invoice INV-88213 due 30 days", category: "bills", urgent: 0,
    body: "Please find attached invoice INV-88213 for $1,284.60 (chemicals and bait stations).", summary: "Supplier invoice $1,284.60 for chemicals and bait stations.", attachments: "INV-88213.pdf" },
  { mb: 0, mins: 1300, from: ["Fuel Card Services", "statements@fuelcard.example"], subject: "Your monthly statement is ready", category: "bills", urgent: 0,
    body: "Your fuel card statement for last month is ready to view.", summary: "Monthly fuel card statement." },
  { mb: 1, mins: 1500, from: ["SEO Growth Hub", "growth@seohub.example"], subject: "Get your pest business to #1 on Google!", category: "marketing", urgent: 0, list: 1,
    body: "We guarantee first page rankings in 30 days...", summary: "SEO sales email." },
  { mb: 2, mins: 1700, from: ["Leads Marketplace", "deals@leadsmarket.example"], subject: "50% off pest control leads this week", category: "marketing", urgent: 0, list: 1,
    body: "Buy leads in your area at half price this week only.", summary: "Paid leads offer." },
  { mb: 0, mins: 2000, from: ["Google Business Profile", "businessprofile-noreply@google.example"], subject: "You have a new review", category: "notice", urgent: 0,
    body: "A customer left a 5 star review for your business.", summary: "New 5 star Google review." },
  { mb: 1, mins: 2300, from: ["Account Security", "security@paypa1-alerts.example"], subject: "Your account will be suspended", category: "spam", urgent: 0,
    body: "Confirm your details within 24 hours to avoid suspension.", summary: "Phishing – fake account warning." },
  { mb: 0, mins: 2600, from: ["Jake Morrison", "jake@demopestco.example"], subject: "Van service booked", category: "internal", urgent: 0,
    body: "FYI the van is booked in for a service Tuesday morning, I'll start at 11.", summary: "Jake's van service Tuesday, starting at 11." },
  { mb: 2, mins: 3100, from: ["Chloe Walker", "chloe.walker@example.com"], subject: "Possums in the roof?", category: "other", urgent: 0,
    body: "Hi, do you deal with possums or can you recommend someone? We hear them every night.", summary: "Asks about possums in the roof (not a pest service we list)." }
];
const custByEmail = new Map(customers.map((c) => [String(c.email || "").toLowerCase(), c]));
for (const [i, e] of EMAILS.entries()) {
  const received = new RealDate(RealDate.now() - e.mins * 60e3).toISOString();
  const c = custByEmail.get(e.from[1]);
  db.prepare(`INSERT INTO inbox_messages (id, msg_key, mailbox, mailboxes, uid, received_at, from_email, from_name, to_addr, subject, snippet, attachments, list_mail, category, how, rule, summary, urgent,
    customer_id, company_id, lead_name, lead_phone, lead_email, lead_suburb, lead_service, status, alert_state) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run("ibx_demo_" + i, "<demo-" + i + "@demopestco.example>", MB[e.mb], MB[e.mb], 1000 + i, received, e.from[1], e.from[0], MB[e.mb], e.subject, e.body, e.attachments || null, e.list || 0,
      e.category, e.list || e.category === "notice" ? "rule" : "ai", e.list ? "bulk mail" : e.category === "notice" ? "no-reply sender" : null, e.summary, e.urgent,
      c?.id || null, e.category === "company" ? company.id : null, e.lead?.name || null, e.lead?.phone || null, e.lead?.email || null, e.lead?.suburb || null, e.lead?.service || null,
      ["marketing", "notice", "spam", "internal"].includes(e.category) ? "filed" : "open", e.category === "lead" ? "off" : null);
}
for (const m of MB) db.prepare("INSERT INTO inbox_state (mailbox, uidvalidity, last_uid, inbox_next, sent_folder, last_check_at, last_ok_at) VALUES (?, 1, 1020, 1021, 'Sent Items', ?, ?)").run(m, new RealDate().toISOString(), new RealDate().toISOString());
console.log("✓", EMAILS.length, "emails in the Inbox");

// ---------- finish: no one can sign in with the build's accounts ----------
travelHome();
const dead = "x$" + webcrypto.randomUUID();
db.prepare("UPDATE users SET password_hash = ? WHERE id LIKE 'demo\\_u\\_%' ESCAPE '\\'").run(dead);
db.prepare("UPDATE users SET active = 0 WHERE id = 'demo_u_setup'").run();
for (const t of ["sessions", "login_attempts", "trusted_devices", "login_challenges", "backup_codes"]) { try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table may not exist */ } }
db.prepare("UPDATE form_submissions SET pdf_key = NULL").run(); // PDFs are made again when first opened

// ---------- save every table, parents before children ----------
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all().map((r) => r.name);
const parents = Object.fromEntries(tables.map((t) => [t, db.prepare(`PRAGMA foreign_key_list("${t}")`).all().map((f) => f.table).filter((p) => p !== t && tables.includes(p))]));
const order = [], seen = new Set();
const visit = (t, path = new Set()) => { if (seen.has(t) || path.has(t)) return; path.add(t); for (const p of parents[t]) visit(p, path); seen.add(t); order.push(t); };
tables.forEach((t) => visit(t));
const SKIP_ROWS = new Set(["sessions", "login_attempts", "trusted_devices", "login_challenges", "backup_codes"]);
const out = { builtAt: new RealDate().toISOString(), baseDate: TODAY, origin: ORIGIN, order, tables: {} };
let rows = 0;
for (const t of order) {
  const info = db.prepare(`PRAGMA table_info("${t}")`).all(), cols = info.map((c) => c.name);
  const pk = info.filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => c.name);
  let list = SKIP_ROWS.has(t) ? [] : db.prepare(`SELECT * FROM "${t}"`).all();
  if (t === "users") list = list.filter((r) => String(r.id).startsWith("demo_u_"));
  const data = list.map((r) => cols.map((c) => { const v = r[c]; return v instanceof Uint8Array ? { $hex: Buffer.from(v).toString("hex") } : typeof v === "bigint" ? Number(v) : v; }));
  out.tables[t] = { cols, pk, rows: data };
  rows += data.length;
}
const text = "// Made by scripts/demo/build-seed.mjs on " + out.builtAt.slice(0, 10) + " – the demo's made-up data. Don't edit by hand; re-run the script.\nexport default " + JSON.stringify(out) + ";\n";
writeFileSync(ROOT + "src/demo/seed-data.js", text);
const outbox = db.prepare("SELECT COUNT(*) AS n FROM demo_outbox").get().n;
console.log(`✓ saved ${rows} rows from ${order.length} tables (${(text.length / 1024).toFixed(0)} KB), ${outbox} messages in the Demo outbox → src/demo/seed-data.js`);
process.exit(0);
