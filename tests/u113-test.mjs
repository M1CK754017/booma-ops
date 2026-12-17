// Update 112/113: customer ids in lists; subcontractor logins (expired licence blocks sign-in, booking warning);
// changing an issued invoice with a reason and audit log; extra invoice when paid; price-list reasons; office review.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name, ghl] of [["u_admin", "admin@b.com", "admin", "Michael Johnson", null], ["u_tech", "tech@b.com", "technician", "Sam Nguyen", "u_mj"], ["u_sub", "sub@b.com", "technician", "Dave Sub", "u_sam"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, ghl);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const loginRes = (email) => worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx);
const login = async (email) => (await loginRes(email)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const run = (sql, ...a) => env.DB.raw.prepare(sql).run(...a);
const get = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

run("INSERT INTO customers (id, ghl_contact_id, name, email, phone) VALUES ('cu1','c_jasmin','Jasmin Spletter','jas@example.com','0400000111')");
run("INSERT INTO services (id, name, unit_price, item_code, pricing_basis) VALUES ('sv_gp','General pest',220,'BPC-GP','fixed'), ('sv_wasp','Wasp nest removal',150,'BPC-WN','fixed'), ('sv_ti','Termite inspection',300,'BPC-TI','from')");

// ---------- 112: lists carry the customer ----------
const sched = await J(admin, "/api/schedule?from=" + new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10) + "&to=" + new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10));
const e1 = sched.jobs.find((j) => j.id === "e1");
ok(e1 && e1.customerId === "cu1" && e1.customerName === "Jasmin Spletter", "schedule jobs carry the Booma customer's id and name");

// ---------- 113: subcontractor logins ----------
run("INSERT INTO subcontractors (id, name, contact_name, pest_licence) VALUES ('sc1','Dave’s Pest Co','Dave Sub','PMT999')");
let r = await J(admin, "/api/users/u_sub", "PUT", { name: "Dave Sub", email: "sub@b.com", role: "office", subcontractorId: "sc1" });
ok(r.__status === 400 && /technician/i.test(r.error), "a subcontractor must be a technician login");
r = await J(admin, "/api/users/u_sub", "PUT", { name: "Dave Sub", email: "sub@b.com", role: "technician", subcontractorId: "sc1", subBlockExpired: true });
ok(r.user.subcontractor_id === "sc1" && r.user.licence_numbers === "PMT999", "linked to the subcontractor; licence number taken from the company record");
let sub = await login("sub@b.com");
ok((await J(sub, "/api/me")).__status === 200, "subcontractor signs in while everything is current");
const yesterday = new Date(Date.now() + 10 * 3600e3 - 864e5).toISOString().slice(0, 10);
run("INSERT INTO hr_licences (id, owner_kind, owner_id, kind, expires_on, created_at) VALUES ('lic1','sub','sc1','public_liability',?,?)", yesterday, new Date().toISOString());
ok((await J(sub, "/api/me")).__status === 401, "expired insurance signs the subcontractor out");
const lr = await loginRes("sub@b.com");
const lt = await lr.text();
ok(lr.status === 403 && /public liability insurance/.test(lt), "and sign-in is refused, saying what has expired");
let users = await J(admin, "/api/users");
const su = users.users.find((u) => u.id === "u_sub");
ok(su.subProblems.expired.length === 1 && su.subcontractor_name === "Dave’s Pest Co", "Settings › Users shows the subcontractor and the expired insurance");
const chk = await J(admin, "/api/users/tech-checks");
ok(chk.checks.length === 1 && chk.checks[0].ghlUserId === "u_sam" && chk.checks[0].blocked, "booking warning data for the subcontractor's HighLevel user");
ok((await J(tech, "/api/users/tech-checks")).__status === 403, "technicians can't read the checks");
await J(admin, "/api/users/u_sub", "PUT", { name: "Dave Sub", email: "sub@b.com", role: "technician", subcontractorId: "sc1", subBlockExpired: false });
ok(get("SELECT sub_block_expired AS b FROM users WHERE id='u_sub'").b === 0, "the block can be switched off per person");
sub = await login("sub@b.com");
ok((await J(sub, "/api/me")).__status === 200, "with the block off they can sign in again");

// ---------- 113: price-list reasons on new invoices ----------
const base = { customerId: "cu1", billTo: "customer", appointmentId: "e1" };
r = await J(tech, "/api/invoices", "POST", { ...base, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 180, itemCode: "BPC-GP" }] });
ok(r.__status === 400 && r.details && r.details.needPriceReason && r.details.lines[0].listPrice === 220, "technician's lower price needs a reason (list price returned)");
r = await J(tech, "/api/invoices", "POST", { ...base, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 180, itemCode: "BPC-GP" }], priceReason: "other" });
ok(r.__status === 400 && /note/i.test(r.error), "Other needs a note");
r = await J(tech, "/api/invoices", "POST", { ...base, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 180, itemCode: "BPC-GP" }], priceReason: "discount", priceNote: "Pensioner" });
ok(r.__status < 300 && r.invoice.total === 180, "with a reason the invoice is created");
const inv1 = r.invoice;
let log = get("SELECT * FROM invoice_changes WHERE invoice_id = ?", inv1.id);
ok(log && log.kind === "price" && log.reason === "discount" && log.note === "Pensioner" && log.reviewed_at === null && log.user_name === "Sam Nguyen", "price difference logged with who and why, waiting for the office");
r = await J(tech, "/api/invoices", "POST", { ...base, appointmentId: undefined, lineItems: [{ description: "Termite inspection", quantity: 1, unitPrice: 350, itemCode: "BPC-TI" }] });
ok(r.__status < 300 && !get("SELECT 1 AS x FROM invoice_changes WHERE invoice_id = ?", r.invoice.id), "a 'from' price above the list is fine without a reason");
r = await J(admin, "/api/invoices", "POST", { ...base, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 200, itemCode: "BPC-GP" }] });
log = get("SELECT * FROM invoice_changes WHERE invoice_id = ?", r.invoice.id);
ok(r.__status < 300 && log && log.reviewed_at && log.reviewed_by === "u_admin", "an admin's different price needs no reason, is logged and counts as checked");

// ---------- 113: change an issued invoice ----------
let ch = await J(tech, "/api/invoices/" + inv1.id + "/changeable");
ok(ch.mode === "change", "unpaid invoice can be changed in place");
const newLines = [{ description: "General pest", quantity: 1, unitPrice: 180, itemCode: "BPC-GP" }, { description: "Wasp nest removal", quantity: 1, unitPrice: 150, itemCode: "BPC-WN" }];
r = await J(tech, "/api/invoices/" + inv1.id + "/change", "POST", { lineItems: newLines });
ok(r.__status === 400 && /why/i.test(r.error), "a change needs a reason");
r = await J(tech, "/api/invoices/" + inv1.id + "/change", "POST", { lineItems: inv1.line_items, reason: "added_field" });
ok(r.__status === 400 && /Nothing/.test(r.error), "no change → refused");
r = await J(tech, "/api/invoices/" + inv1.id + "/change", "POST", { lineItems: newLines, reason: "added_field", note: "Wasp nest at the back fence" });
ok(r.__status < 300 && r.invoice.total === 330 && r.invoice.amount_due === 330 && r.invoice.invoice_number === inv1.invoice_number, "invoice changed: same number, new total $330");
const xu = xeroState.lineUpdates.at(-1);
ok(xu && xu.id === inv1.xero_invoice_id && xu.lines.length === 2 && xu.lines[1].UnitAmount === 150, "Xero's invoice lines replaced");
let changes = await J(tech, "/api/invoices/" + inv1.id + "/changes");
const c0 = changes.changes.find((c) => c.kind === "changed");
ok(c0 && c0.beforeTotal === 180 && c0.afterTotal === 330 && c0.before.length === 1 && c0.after.length === 2 && c0.reasonLabel === "Service added in the field" && c0.userName === "Sam Nguyen", "audit log: before and after lines and totals, reason, who");
let home = await J(admin, "/api/home");
ok(home.attention.invoiceChanges === 2, "Home: 2 invoice changes to check (price + change): " + home.attention.invoiceChanges);
const act = await J(admin, "/api/activity");
ok(act.entries.some((e) => /changed · \$180\.00 → \$330\.00/.test(e.title) && e.tag === "To check" && e.customerId === "cu1"), "Activity shows the change, to check, with the customer");

// ---------- 113: paid → extra goes on a new invoice ----------
run("UPDATE invoices SET status = 'paid', amount_due = 0 WHERE id = ?", inv1.id);
ch = await J(tech, "/api/invoices/" + inv1.id + "/changeable");
ok(ch.mode === "addon", "paid invoice → extras on a new invoice");
r = await J(tech, "/api/invoices/" + inv1.id + "/change", "POST", { lineItems: newLines.concat([{ description: "Spider spray", quantity: 1, unitPrice: 90 }]), reason: "customer_extra" });
ok(r.__status === 409 && r.details && r.details.paid, "changing a paid invoice is refused, pointing to a new invoice");
r = await J(tech, "/api/invoices/" + inv1.id + "/addon", "POST", { lineItems: [{ description: "Spider spray", quantity: 1, unitPrice: 90 }], reason: "customer_extra" });
ok(r.__status < 300 && r.invoice.total === 90 && /^Extra to /.test(r.invoice.reference) && r.invoice.customer_id === "cu1" && r.invoice.appointment_id === "e1", "extra invoice made for the same customer and job");
const addonId = r.invoice.id;
changes = await J(admin, "/api/invoices/" + addonId + "/changes");
ok(changes.changes.some((c) => c.kind === "addon" && c.addonInvoiceId === addonId && c.invoiceId === inv1.id), "the extra invoice shows where it came from");

// ---------- 113: review ----------
let list = await J(admin, "/api/invoice-changes");
ok(list.unreviewed === 3 && list.changes.length === 3, "office list: 3 to check");
ok((await J(tech, "/api/invoice-changes")).__status === 403, "technicians can't open the review list");
r = await J(admin, "/api/invoice-changes/" + list.changes[0].id + "/ok", "POST");
ok(r.unreviewed === 2, "Mark as checked");
r = await J(admin, "/api/invoice-changes/ok-all", "POST");
ok((await J(admin, "/api/home")).attention.invoiceChanges === 0, "Mark all as checked clears Home");
ok(get("SELECT COUNT(*) AS n FROM invoice_changes").n === 4, "nothing is deleted from the log");

// ---------- technicians: today's jobs only ----------
run("INSERT INTO invoices (id, xero_invoice_id, invoice_number, customer_id, contact_name, total, amount_due, status, issued_on, due_date, line_items, created_by, created_at, appointment_id) VALUES ('inv_old','xinv_old','BPC-INV0001','cu1','Jasmin',100,100,'awaiting_payment','2026-01-01','2026-01-15','[]','u_admin','2026-01-01T00:00:00Z','appt_old')");
r = await J(tech, "/api/invoices/inv_old/change", "POST", { lineItems: [{ description: "X", quantity: 1, unitPrice: 5 }], reason: "mistake" });
ok(r.__status === 403, "technicians can't change an invoice that isn't for today's jobs");
console.log(pass + " checks passed");
