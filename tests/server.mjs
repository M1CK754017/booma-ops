import { register } from "node:module";
register(new URL("./loader.mjs", import.meta.url).href);
import http from "node:http";
import { makeD1, makeR2, makeAssets, stubFetch, stripeState, squareState, makeAI, makeMedia, ghlState, outbound, xeroState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: process.env.BOOMA_2FA ? "0" : "1", SESSION_SECRET: "y".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", XERO_CLIENT_ID: "cid", XERO_CLIENT_SECRET: "sec",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_ABN: "98 288 297 436", BUSINESS_ADDRESS: "75 Finnie Rd, Deagon, Qld, 4017",
  BUSINESS_EMAIL: "admin@boomapests.com.au", BUSINESS_WEBSITE: "www.boomapests.com.au", BUSINESS_PHONE: "1300 004 017", STRIPE_SECRET_KEY: "rk_test_booma", STRIPE_WEBHOOK_SECRET: "whsec_test123", SQUARE_APPLICATION_ID: "sq0idp-BOOMA", SQUARE_APPLICATION_SECRET: "sq0csp-secret" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,licence_numbers,password_hash) VALUES (?,?,?,?,?,?)")
  .run("usr_mj", "michael@boomapests.com.au", "Michael Johnson", "admin", "PMT014286925, QBCC15557599", await hashPassword("correct-horse-battery"));
env.DB.raw.prepare("INSERT INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma Strategic Holdings','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
env.DB.raw.prepare("INSERT INTO services (id,name,description,unit_price,sort_order) VALUES ('svc1','General pest – standard house','General pest treatment – internal and external',285,10),('svc2','Termite inspection','Visual termite inspection and report (AS 3660.2-2017)',330,20)").run();
// update 70: a technician (sees the same test jobs as Michael) and a vehicle
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES (?,?,?,?,?,?)").run("usr_sam", "sam@boomapests.com.au", "Sam Nguyen", "technician", await hashPassword("correct-horse-battery"), "u_mj");
env.DB.raw.prepare("INSERT INTO vehicles (id,name,rego,make,model,year,engine,ownership,assigned_user_id,odometer) VALUES ('veh_ute','Ute 1','123ABC','Toyota','Hilux',2022,'2.8 L','company','usr_sam',45000)").run();
if (process.env.BOOMA_GENERIC) { // update 69: run as a brand-new business's copy, as scripts/new-copy.mjs makes it
  const L = await import(new URL("../scripts/new-copy-lib.mjs", import.meta.url).pathname);
  for (const k of Object.keys(env)) if (k.startsWith("BUSINESS_")) delete env[k];
  env.DB.raw.exec(L.seedSql({ business: "Coastal Termite Co", shortName: "Coastal", prefix: "CTC", adminId: "usr_mj", adminEmail: "michael@boomapests.com.au", adminName: "Sam Owner", passwordHash: await hashPassword("correct-horse-battery") }));
}
if (process.env.BOOMA_DEMO) { // update 124: run as the demo copy (pretend services + the made-up data)
  env.DEMO_MODE = "1";
  const { restoreStatements, loadSeed } = await import(new URL("../src/demo/seed.js", import.meta.url).pathname);
  await env.DB.batch(["PRAGMA defer_foreign_keys = ON", ...restoreStatements(await loadSeed(), { origin: "http://localhost:8787" })].map((q) => env.DB.prepare(q)));
}
env.DB.raw.prepare("INSERT INTO square_connection (id, merchant_id, access_token, refresh_token, expires_at, scopes) VALUES (1,'MLBOOMA','EAAA-1','r-sq','2999-01-01T00:00:00Z','PAYMENTS_READ')").run();
const fakeImap = await import("./fake-imap.mjs"); // update 122: a pretend VentraIP mail server
await fakeImap.start(1993); globalThis.__fakeImapPort = 1993; await fakeImap.startSmtp(2526); globalThis.__fakeSmtpPort = 2526; // update 123
http.createServer(async (req, res) => {
  if (req.url === "/__test/u122-seed") { // update 122: two mailboxes and a known customer/company
    fakeImap.addUser("admin@boomapests.com.au", "pw-admin"); fakeImap.addUser("contact@boomapests.com.au", 'pw "contact" \\ 1');
    env.DB.raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, email) VALUES ('cus_jo','c_jo','Jo Walker','jo@example.com')").run();
    env.DB.raw.prepare("INSERT OR IGNORE INTO companies (id, name, email, report_email) VALUES ('co_cq','Conquest Pest Control','accounts@conquest.com.au','reports@conquest.com.au')").run();
    res.end("ok"); return;
  }
  if (req.url === "/__test/imap-add" && req.method === "POST") {
    const chunks = []; for await (const c of req) chunks.push(c);
    const b = JSON.parse(Buffer.concat(chunks).toString());
    const uid = fakeImap.addMail(b.to, b.folder || "INBOX", b.raw, new Date(Date.now() - (b.hoursAgo || 0) * 3600e3));
    res.end(String(uid)); return;
  }
  if (req.url === "/__test/smtp-sent") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ sent: fakeImap.smtp.sent, appended: fakeImap.imap.appended || [] })); return; }
  if (req.url === "/__test/imap-log") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ log: fakeImap.imap.log, connects: globalThis.__fakeImapConnects || [] })); return; }
  if (req.url.startsWith("/__test/inbox-cron")) {
    const at = new URL("http://x" + req.url).searchParams.get("at");
    const { inboxCron } = await import(new URL("../src/lib/inbox.js", import.meta.url).pathname);
    const r = await inboxCron(env, at ? new Date(at) : new Date());
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify(r)); return;
  }
  if (req.url === "/__test/ai-state") { const { aiState } = await import("./shims.mjs"); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ calls: aiState.calls.length, inbox: (aiState.inboxPrompts || []).length, prompts: aiState.inboxPrompts || [] })); return; }
  if (req.url === "/__test/ghl-state") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ upserts: ghlState.upserts || [], sms: outbound.filter((o) => /conversations\/messages$/.test(o.url) && o.body && o.body.type === "SMS").map((o) => ({ contactId: o.body.contactId, message: o.body.message })) })); return; }
  if (req.url === "/__test/sub-link") { // update 104: a subcontractor with a fresh availability link → its path
    env.DB.raw.prepare("INSERT OR IGNORE INTO subcontractors (id, name, contact_name, active) VALUES ('sub_ui', 'Bayside Termite Co', 'Dave Smith', 1)").run();
    const t = "abcdefghijklmnopqrstuvwxyz", hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    env.DB.raw.prepare("UPDATE subcontractors SET avail_token_hash = ?, avail_link_at = ? WHERE id = 'sub_ui'").run(hash, new Date().toISOString());
    res.writeHead(200); res.end("/sa/" + t); return;
  }
  if (req.url === "/__test/route-day") { // update 103: a zig-zag day for the first technician, 3 days from now
    const d = new Date(Date.now() + 10 * 3600e3 + 3 * 864e5).toISOString().slice(0, 10), t = (hm) => `${d}T${hm}:00+10:00`;
    const sam = ghlState.events.find((e) => e.assignedUserId)?.assignedUserId || "u_sam";
    for (const [id, a, b, addr, st] of [["r1", "08:00", "09:00", "5 Gympie Road, Chermside QLD 4032", "new"], ["r2", "09:30", "10:30", "10 Seymour Street, Sandgate QLD 4017", "new"],
      ["r3", "11:00", "12:00", "3 Barrett Street, Bracken Ridge QLD 4017", "confirmed"], ["r4", "13:00", "14:00", "7 Park Parade, Shorncliffe QLD 4017", "new"]])
      ghlState.events.push({ id, calendarId: "cal_a", title: "Route job " + id, startTime: t(a), endTime: t(b), appointmentStatus: st, assignedUserId: sam, contactId: "c_" + id, address: addr });
    res.writeHead(200); res.end(d); return;
  }
  if (req.url === "/__test/company-seed") { // update 110: three reports done for a subcontract company, one customer report
    const tech = env.DB.raw.prepare("SELECT id FROM users ORDER BY created_at LIMIT 1").get().id;
    env.DB.raw.prepare("INSERT OR IGNORE INTO companies (id, name, abn, email, report_email) VALUES ('co_conq','Conquest Pest Control','51824753556','accounts@conquest.com.au','reports@conquest.com.au')").run();
    env.DB.raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, email) VALUES ('cus_jw','c_jw','Jo Walker','jo@example.com')").run();
    const add = (id, n, d, co, cust, addr) => env.DB.raw.prepare(`INSERT OR IGNORE INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at, company_id)
      VALUES (?, 'pest-service-report', 1, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?)`).run(id, n, cust, tech, JSON.stringify({ siteAddress: addr, clientName: cust ? "Jo Walker" : "Conquest client" }), d, d, d, co);
    const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
    add("sub_c1", "PSR-000201", ago(9), "co_conq", null, "4 Pier Ave, Shorncliffe QLD 4017");
    add("sub_c2", "PSR-000202", ago(6), "co_conq", null, "18 Flinders Pde, Sandgate QLD 4017");
    add("sub_c3", "PSR-000203", ago(2), "co_conq", null, "7 Cliff St, Deagon QLD 4017");
    add("sub_jw", "PSR-000204", ago(1), null, "cus_jw", "22 Rainbow St, Sandgate QLD 4017");
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/u116-seed") { // update 116: a few customers for the report
    const raw = env.DB.raw, day = (n) => new Date(Date.now() + 10 * 36e5 + n * 864e5).toISOString().slice(0, 10);
    const c = (id, name, contact, addr, type) => raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, phone, address, customer_type) VALUES (?,?,?,?,?,?)").run(id, contact, name, "0400111" + id.slice(-3), addr, type);
    c("cus_r1", "Rita Recurring", "c_r1", "3 Main St, Sandgate QLD 4017", "Commercial"); c("cus_r2", "Larry Lapsed", "c_r2", "8 Beach Rd, Deagon QLD 4017", "Residential");
    c("cus_r3", "Owen Owing", "c_r3", "5 Hill St, Sandgate QLD 4017", "Residential");
    raw.prepare("INSERT OR IGNORE INTO job_series (id, contact_id, customer_id, calendar_id, title, frequency, job_count, start_date, start_time) VALUES ('ser_r1','c_r1','cus_r1','cal1','Rodent monitoring','monthly',12,?,'08:00')").run(day(-100));
    const j = (a, ct, d, s, ser) => raw.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, completed_at, completed_on, service_type, kind, series_id) VALUES (?,?,?,?,?,'job',?)").run(a, ct, d + "T02:00:00Z", d, s, ser || null);
    j("ap_r1", "c_r1", day(-15), "Rodent", "ser_r1"); j("ap_r2", "c_r2", day(-450), "General Pest"); j("ap_r3", "c_r3", day(-60), "Termite Inspection");
    raw.prepare("INSERT OR IGNORE INTO invoices (id, customer_id, invoice_number, status, issued_on, due_date, total, amount_due) VALUES ('i_r3','cus_r3','BPC-R3','awaiting_payment',?,?,450,450)").run(day(-60), day(-30));
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/u121-seed") { // update 121: Conquest, a company report with findings, a report needing a quote
    const raw = env.DB.raw, ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
    raw.prepare("INSERT OR IGNORE INTO companies (id, name, report_email, active) VALUES ('co_conq','Conquest Pest Control','reports@conquest.com.au',1)").run();
    const cid = raw.prepare("SELECT id FROM customers WHERE ghl_contact_id = 'c_jasmin'").get()?.id || null;
    const ins = raw.prepare(`INSERT OR IGNORE INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at, company_id)
      VALUES (?, 'termite-inspection-report', 1, ?, ?, (SELECT id FROM users LIMIT 1), 'submitted', ?, ?, ?, ?, ?)`);
    ins.run("s_u121a", "TIR-000921", cid, JSON.stringify({ siteAddress: "4 Ocean St, Sandgate QLD 4017", clientName: "Smith Family", treatmentRecommended: "Yes", findings: "Termites in the garage", targetPests: ["Termites"] }), ago(2), ago(2), ago(2), "co_conq");
    ins.run("s_u121b", "TIR-000922", cid, JSON.stringify({ siteAddress: "259 Brighton Road, Sandgate QLD 4017", clientName: "Jasmin Spletter", treatmentRecommended: "Yes" }), ago(1), ago(1), ago(1), null);
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/u120-seed") { // update 120: Finance reads a year of Xero transactions
    env.DB.raw.prepare("UPDATE xero_connection SET scopes = 'offline_access accounting.invoices accounting.settings accounting.banktransactions.read'").run();
    xeroState.ledger = (await import("./u120-ledger.mjs")).u120Ledger();
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url.startsWith("/__test/u119-seed")) { // update 119: price list with accounts, Xero revenue accounts, a company and an unsent report for ?customer=
    const raw = env.DB.raw, cid = new URL(req.url, "http://x").searchParams.get("customer"), ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
    xeroState.revenueAccounts = ["1000", "1005", "1006", "1011"];
    raw.prepare("INSERT OR IGNORE INTO services (id, name, description, unit_price, active, sort_order, item_code, sales_account, pricing_basis) VALUES ('svc_gp','General Pest Control - Standard','General pest treatment',229,1,1,'BPC-GP-STD','1000','fixed')").run();
    raw.prepare("INSERT OR IGNORE INTO services (id, name, description, unit_price, active, sort_order, item_code, sales_account, pricing_basis) VALUES ('svc_rc','Commercial Rodent Control','Commercial rodent',NULL,1,2,'BPC-RC-COM','1011','quoted')").run();
    raw.prepare("INSERT OR IGNORE INTO companies (id, name, report_email) VALUES ('co_conq','Conquest Pest Control','reports@conquest.com.au')").run();
    raw.prepare(`INSERT OR IGNORE INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at)
      VALUES ('s_u119','pest-service-report',1,'PSR-000919',?,(SELECT id FROM users LIMIT 1),'submitted',?,?,?,?)`).run(cid, JSON.stringify({ siteAddress: "259 Brighton Road, Sandgate QLD 4017", clientName: "Jasmin Spletter" }), ago(2), ago(2), ago(2));
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url.startsWith("/__test/u118-age")) { // update 118: pretend an invoice was sent 4 days ago
    env.DB.raw.prepare("UPDATE invoices SET sent_at = ? WHERE id = ?").run(new Date(Date.now() - 4 * 864e5).toISOString(), new URL(req.url, "http://x").searchParams.get("id"));
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/u115-seed") { // update 115: two Anitas asked recently, an unsure review waiting, Jasmin as a customer
    const raw = env.DB.raw, ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
    raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, phone, review_asked_at) VALUES ('cus_ae','c_ae','Anita Egen','0400000201',?)").run(ago(10));
    raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, phone, review_asked_at) VALUES ('cus_av','c_av','Anita Vitkovic','0400000202',?)").run(ago(20));
    raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, phone, email) VALUES ('cus_jas','c_jasmin','Jasmin Spletter','0400000111','jas@example.com')").run();
    raw.prepare("INSERT OR IGNORE INTO review_events (id, reviewer, rating, body, source, received_at, candidates) VALUES ('rev_anita','Anita',5,'Lovely service, very thorough.','Google',?,?)").run(ago(0), JSON.stringify([{ id: "cus_ae", name: "Anita Egen" }, { id: "cus_av", name: "Anita Vitkovic" }]));
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/u114-nowhere") { // update 114: a job today whose address isn't in the address list
    const day = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
    ghlState.events.push({ id: "e_nowhere", calendarId: "cal_a", title: "General pest – N. Where", startTime: day + "T14:00:00+10:00", endTime: day + "T15:00:00+10:00", appointmentStatus: "confirmed", assignedUserId: "u_mj", contactId: "c_nw", address: "Somewhere odd" });
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/u112-seed") { // update 112: Jasmin is a Booma customer with a report, a quote, an invoice and a task
    const tech = env.DB.raw.prepare("SELECT id FROM users ORDER BY created_at LIMIT 1").get().id, now = new Date().toISOString();
    env.DB.raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, phone, email) VALUES ('cus_jas','c_jasmin','Jasmin Spletter','0400000111','jas@example.com')").run();
    env.DB.raw.prepare(`INSERT OR IGNORE INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at)
      VALUES ('sub_jas','pest-service-report',1,'PSR-000301','cus_jas',?,'submitted',?,?,?,?)`).run(tech, JSON.stringify({ clientName: "Jasmin Spletter", siteAddress: "259 Brighton Road, Sandgate QLD 4017" }), now, now, now);
    env.DB.raw.prepare("INSERT OR IGNORE INTO invoices (id, xero_invoice_id, invoice_number, customer_id, contact_name, total, amount_due, status, created_by, created_at, issued_on, due_date, line_items) VALUES ('inv_jas','xinv_jas','BPC-INV9001','cus_jas','Jasmin Spletter',220,220,'awaiting_payment',?,?,?,?,?)").run(tech, now, now.slice(0, 10), now.slice(0, 10), JSON.stringify([{ description: "General pest", quantity: 1, unitAmount: 200, itemCode: "GP" }]));
    env.DB.raw.prepare("INSERT OR IGNORE INTO services (id, name, unit_price, item_code, pricing_basis) VALUES ('sv_gp','General pest',220,'BPC-GP','fixed'), ('sv_wasp','Wasp nest removal',150,'BPC-WN','fixed')").run();
    env.DB.raw.prepare("INSERT OR IGNORE INTO subcontractors (id, name, contact_name, pest_licence) VALUES ('sc_dave','Dave\u2019s Pest Co','Dave Sub','PMT999')").run();
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/sent-messages") { // update 109: what Booma sent to HighLevel's conversations
    const sent = outbound.filter((o) => String(o.url).includes("/conversations/messages") && o.method === "POST").map((o) => { try { return JSON.parse(o.body); } catch { return o.body; } });
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(sent)); return;
  }
  if (req.url === "/__test/nurture-seed") { // update 102: a customer last serviced 13 months ago
    const d = new Date(Date.now() + 10 * 3600e3 - 400 * 864e5);
    env.DB.raw.prepare("INSERT OR IGNORE INTO customers (id, ghl_contact_id, name, phone) VALUES ('cus_old', 'ghl_old', 'Old Mate', '0400000004')").run();
    env.DB.raw.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, completed_at, completed_on, service_type, kind) VALUES ('appt_old', 'ghl_old', ?, ?, 'General pest', 'job')").run(d.toISOString(), d.toISOString().slice(0, 10));
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/age-drafts") { // update 99: make every draft 30 hours old
    env.DB.raw.prepare("UPDATE form_submissions SET created_at = ? WHERE status = 'draft'").run(new Date(Date.now() - 30 * 3600e3).toISOString());
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/ai-retired") { // update 90: pretend Cloudflare retired kimi-k2.6 and Booma moved to Llama
    await env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('ai_retired', ?)").bind(JSON.stringify({ "@cf/moonshotai/kimi-k2.6": { at: new Date().toISOString(), message: "5028: deprecated on 2026-11-20", usedInstead: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" } })).run();
    res.writeHead(200); res.end("ok"); return;
  }
  if (req.url === "/__test/payroll-setup") { // update 84: Xero payroll permission + some time records for Sam
    env.DB.raw.prepare("UPDATE xero_connection SET scopes = 'offline_access accounting.invoices accounting.payments accounting.settings.read payroll.employees payroll.timesheets payroll.payruns payroll.settings.read'").run();
    const bne = (d, t) => new Date(d + "T" + t + ":00+10:00").toISOString();
    for (const [d, a, b] of [["2026-11-30", "07:00", "16:00"], ["2026-12-01", "07:00", "15:00"], ["2026-12-05", "08:00", "12:00"]]) {
      env.DB.raw.prepare("INSERT OR IGNORE INTO work_days (id, user_id, date, started_at, ended_at) VALUES (?, 'usr_sam', ?, ?, ?)").run("wd-" + d, d, bne(d, a), bne(d, b));
      env.DB.raw.prepare("INSERT OR IGNORE INTO time_events (id, day_id, user_id, kind, at) VALUES (?, ?, 'usr_sam', 'day_start', ?), (?, ?, 'usr_sam', 'day_end', ?)").run("s-" + d, "wd-" + d, bne(d, a), "e-" + d, "wd-" + d, bne(d, b));
    }
    res.end("ok"); return;
  }
  if (req.url === "/__test/xero-payments-scope") { env.DB.raw.prepare("UPDATE xero_connection SET scopes = 'offline_access accounting.invoices accounting.payments accounting.settings.read'").run(); res.end("ok"); return; }
  if (req.url.startsWith("/__test/square-pay?")) { const c = Number(new URL("http://x" + req.url).searchParams.get("cents")); const id = "SQUI" + squareState.payments.length; squareState.payments.push({ id, order_id: "ord_" + id, status: "COMPLETED", amount_money: { amount: c, currency: "AUD" }, receipt_number: "R" + id.slice(-2), created_at: new Date().toISOString() }); res.end("ord_" + id); return; }
  if (req.url === "/__test/stripe-pay") { const sess = stripeState.sessions.at(-1); Object.assign(sess, { status: "complete", payment_status: "paid", payment_intent: "pi_ui1" }); res.end(sess.id); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request("http://localhost:8787" + req.url, { method: req.method, headers: req.headers, body: ["GET","HEAD"].includes(req.method) ? undefined : body, redirect: "manual" });
  const pending = [];
  try {
    const out = await worker.fetch(request, env, { waitUntil: (p) => pending.push(p) });
    const headers = {}; out.headers.forEach((v, k) => { if (k !== "set-cookie") headers[k] = v; });
    const cookies = out.headers.getSetCookie(); if (cookies.length) headers["set-cookie"] = cookies.map((c) => c.replace("; Secure", ""));
    res.writeHead(out.status, headers);
    res.end(Buffer.from(await out.arrayBuffer()));
    await Promise.allSettled(pending);
  } catch (e) { console.error(e); res.writeHead(500); res.end(String(e)); }
}).listen(8787, () => console.log("listening"));
