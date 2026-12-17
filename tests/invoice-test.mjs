import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", XERO_CLIENT_ID: "cid", XERO_CLIENT_SECRET: "csecret", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role] of [["u_admin", "admin@b.com", "admin"], ["u_tech", "tech@b.com", "technician"], ["u_tech2", "tech2@b.com", "technician"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, role, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, redirect: "manual", headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com"), tech2 = await login("tech2@b.com");

// submitted report
let j = await (await call(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).json();
const subId = j.submission.id;
j = await (await call(tech, `/api/submissions/${subId}/submit`, "POST", { data: { ...j.submission.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 } })).json();
assert.equal(j.submission.report_number, "PSR-000001");
const lines = [{ description: "General pest treatment – internal & external", quantity: 1, unitPrice: 285 }];

// not connected yet
let r = await call(tech, "/api/invoices", "POST", { submissionId: subId, lineItems: lines }); assert.equal(r.status, 409);
console.log("✓ before connecting:", (await r.json()).error);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM invoices").get().n, 0);

// connect: only admin, scopes limited
r = await call(tech, "/xero/connect"); assert.equal(r.status, 403);
r = await call(admin, "/xero/connect"); assert.equal(r.status, 302);
const auth = new URL(r.headers.get("Location"));
assert.equal(auth.searchParams.get("scope"), "offline_access accounting.invoices accounting.payments accounting.settings.read accounting.banktransactions.read accounting.reports.profitandloss.read"); // update 117: Finance read-only
assert.equal(auth.searchParams.get("redirect_uri"), "https://t/xero/callback");
console.log("✓ permissions requested from Xero:", auth.searchParams.get("scope"));
r = await call(admin, "/xero/callback?code=abc&state=forged.123.zz"); assert.equal(r.status, 400);
r = await call(admin, "/xero/callback?code=abc&state=" + encodeURIComponent(auth.searchParams.get("state"))); assert.equal(r.status, 302);
j = await (await call(tech, "/api/xero/status")).json(); assert.equal(j.xero.connected, true); assert.equal(j.xero.tenantName, "Booma Pest Control");
console.log("✓ connected to", j.xero.tenantName, "(forged approval link rejected)");

// validation
r = await call(tech, "/api/invoices", "POST", { submissionId: subId, lineItems: [] }); assert.equal(r.status, 400);
r = await call(tech, "/api/invoices", "POST", { submissionId: subId, lineItems: lines, dueDate: "2020-01-01" }); assert.equal(r.status, 400);
r = await call(tech2, "/api/invoices", "POST", { submissionId: subId, lineItems: lines }); assert.equal(r.status, 403);

// Xero rejects -> nothing left behind, can retry
xeroState.failNext = true;
r = await call(tech, "/api/invoices", "POST", { submissionId: subId, lineItems: lines }); assert.equal(r.status, 502);
console.log("✓ Xero error shown clearly:", (await r.json()).error);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM invoices").get().n, 0);

// draft: saved in Booma only
const before = outbound.filter((o) => o.url.includes("api.xero.com")).length;
r = await call(tech2, `/api/submissions/${subId}/invoice-draft`, "PUT", { lineItems: lines }); assert.equal(r.status, 403);
r = await call(tech, `/api/submissions/${subId}/invoice-draft`, "PUT", { lineItems: [...lines, { description: "Half-typed", quantity: 1, unitPrice: "" }], termsDays: 7 }); assert.equal(r.status, 200);
j = await (await call(tech, `/api/submissions/${subId}/invoice`)).json();
assert.equal(j.invoice, null); assert.equal(j.draft.total, 285); assert.equal(j.draft.line_items.length, 2); assert.equal(j.draft.terms_days, 7);
j = await (await call(tech, "/api/invoices")).json(); assert.equal(j.drafts.length, 1); assert.equal(j.drafts[0].contact_name, "Jasmin Spletter"); assert.equal(j.invoices.length, 0); assert.equal(j.totals, null); // update 71: no totals for technicians
assert.equal(outbound.filter((o) => o.url.includes("api.xero.com")).length, before);
console.log("✓ draft saved (incomplete lines allowed), listed under Drafts, nothing sent to Xero");
r = await call(tech, `/api/submissions/${subId}/invoice-draft`, "DELETE"); assert.equal(r.status, 200);
j = await (await call(tech, `/api/submissions/${subId}/invoice`)).json(); assert.equal(j.draft, null);
await call(tech, `/api/submissions/${subId}/invoice-draft`, "PUT", { lineItems: lines });

// create: default 3-day terms
r = await call(tech, "/api/invoices", "POST", { submissionId: subId, lineItems: lines }); j = await r.json();
assert.equal(r.status, 201, JSON.stringify(j));
const inv = j.invoice; const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Brisbane" });
const plus = (d) => { const [y, m, dd] = today.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + d)).toISOString().slice(0, 10); };
assert.equal(inv.due_date, plus(3)); assert.equal(inv.total, 285); assert.equal(inv.status, "awaiting_payment"); assert.equal(inv.invoice_number, "BPC-INV0001");
assert.equal(xeroState.invoices[0].sent.InvoiceNumber, "BPC-INV0001"); assert.equal(xeroState.invoices[0].sent.BrandingThemeID, undefined);
assert.equal(env.DB.raw.prepare("SELECT value FROM app_settings WHERE key='invoice_next_number'").get().value, "2");
console.log("✓ own numbering: first invoice is BPC-INV0001; the failed attempt before it did not use up a number");
const sent = xeroState.invoices[0].sent;
assert.equal(sent.Type, "ACCREC"); assert.equal(sent.LineAmountTypes, "Inclusive"); assert.equal(sent.LineItems[0].AccountCode, "200"); assert.equal(sent.LineItems[0].TaxType, "OUTPUT");
assert.match(sent.Reference, /PSR-000001/); assert.equal(sent.Contact.Name, "Jasmin Spletter");
const xreq = outbound.filter((o) => o.url.includes("api.xero.com/api.xro"));
assert.ok(xreq.every((o) => o.headers["xero-tenant-id"] === "tenant-1"));
assert.equal(env.DB.raw.prepare("SELECT xero_contact_id FROM customers").get().xero_contact_id, "xcontact-1");
console.log("✓ invoice", inv.invoice_number, "$" + inv.total, "due", inv.due_date, "(3 days) · sales invoice, GST inclusive, ref", sent.Reference);

j = await (await call(tech, `/api/submissions/${subId}/invoice`)).json(); assert.equal(j.draft, null); assert.ok(j.invoice);
r = await call(tech, `/api/submissions/${subId}/invoice-draft`, "PUT", { lineItems: lines }); assert.equal(r.status, 409);
console.log("✓ draft cleared once the invoice is created; no new draft on an invoiced report");

// duplicate blocked
r = await call(tech, "/api/invoices", "POST", { submissionId: subId, lineItems: lines }); assert.equal(r.status, 409);
console.log("✓ second invoice for the same report blocked");

// custom due date on another report
j = await (await call(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).json();
const sub2 = j.submission.id;
await call(tech, `/api/submissions/${sub2}/submit`, "POST", { data: { ...j.submission.data, finishTime: "11:00", windDirection: "N", windSpeed: 5, temperature: 24 } });
j = await (await call(tech, "/api/invoices", "POST", { submissionId: sub2, lineItems: [{ description: "Termite inspection", quantity: 1, unitPrice: 330 }, { description: "Call-out", quantity: 2, unitPrice: 27.5 }], dueDate: plus(14) })).json();
assert.equal(j.invoice.due_date, plus(14)); assert.equal(j.invoice.total, 385);
assert.equal(xeroState.invoices[1].sent.Contact.ContactID, "xcontact-1");
console.log("✓ per-job terms: due", j.invoice.due_date, "(14 days), total $" + j.invoice.total, "· existing Xero customer reused");

// send
r = await call(tech, `/api/invoices/${inv.id}/send`, "POST", { method: "sms" }); assert.equal(r.status, 200);
console.log("✓ SMS:", outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body.message);

// paid on site
r = await call(tech, `/api/invoices/${inv.id}/paid-on-site`, "POST", { method: "Tap / card" }); j = await r.json();
assert.equal(j.invoice.paid_on_site_method, "Tap / card"); assert.equal(j.invoice.status, "awaiting_payment");
console.log("✓ paid on site recorded in Booma (Xero unchanged until reconciled)");

// refresh picks up payment from Xero
xeroState.invoices[0].Status = "PAID"; xeroState.invoices[0].AmountDue = 0;
j = await (await call(tech, "/api/invoices/refresh", "POST")).json(); assert.equal(j.changed, 1);
j = await (await call(admin, "/api/invoices?status=paid")).json(); assert.equal(j.invoices.length, 1); // update 71: technicians get today's list without filters
j = await (await call(admin, "/api/invoices")).json(); assert.equal(j.totals.owing, 385); // update 71: totals are for admin/office only
console.log("✓ refresh: paid status from Xero; owing now $" + j.totals.owing);

// only ever asked Xero for sales invoices it created
const gets = outbound.filter((o) => o.url.includes("api.xero.com/api.xro") && o.method === "GET").map((o) => new URL(o.url));
assert.ok(gets.every((u) => u.pathname.includes("/OnlineInvoice") || u.searchParams.get("IDs")));
assert.ok(!outbound.some((o) => /BankTransactions|Reports|Contacts|Payments|BrandingThemes|Tracking/.test(o.url)));
console.log("✓ Xero requests: only Booma's own invoices by ID; no bank transactions, reports or contacts");

// token refresh after expiry
env.DB.raw.prepare("UPDATE xero_connection SET expires_at = '2020-01-01T00:00:00Z'").run();
j = await (await call(tech, "/api/invoices/refresh", "POST")).json(); assert.equal(j.success, true);
assert.ok(xeroState.tokenCalls.includes("refresh_token")); console.log("✓ expired token refreshed automatically");

// invoice with no report
r = await call(tech, "/api/invoices", "POST", { lineItems: lines }); assert.equal(r.status, 400);
j = await (await call(tech2, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).json();
const cust = j.customer; assert.equal(cust.name, "Jasmin Spletter");
const nBefore = xeroState.invoices.length;
j = await (await call(tech2, "/api/invoice-drafts", "POST", { customerId: cust.id, lineItems: [{ description: "Call-out fee", quantity: 1, unitPrice: 99 }], reference: "Call-out 16 Nov", termsDays: 0 })).json();
const draftId = j.draft.id; assert.equal(j.draft.contact_name, "Jasmin Spletter"); assert.equal(j.draft.submission_id, null);
r = await call(tech2, "/api/invoice-drafts/" + draftId, "PUT", { lineItems: [{ description: "Call-out fee", quantity: 1, unitPrice: 110 }], reference: "Call-out 16 Nov", termsDays: 0 }); assert.equal(r.status, 200);
j = await (await call(tech2, "/api/invoice-drafts/" + draftId)).json(); assert.equal(j.draft.total, 110); assert.equal(j.customer.id, cust.id);
j = await (await call(tech2, "/api/invoices?status=drafts")).json(); assert.ok(j.drafts.some((d) => d.id === draftId && d.reference === "Call-out 16 Nov"));
assert.equal(xeroState.invoices.length, nBefore);
r = await call(tech2, "/api/invoices", "POST", { customerId: cust.id, draftId, reference: "Call-out 16 Nov", dueDate: today, lineItems: [{ description: "Call-out fee", quantity: 1, unitPrice: 110 }] });
j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j));
assert.equal(j.invoice.submission_id, null); assert.equal(j.invoice.total, 110); assert.equal(j.invoice.due_date, today); assert.equal(j.invoice.reference, "Call-out 16 Nov");
const last = xeroState.invoices.at(-1).sent; assert.equal(last.Reference, "Call-out 16 Nov"); assert.equal(last.Contact.ContactID, "xcontact-1");
r = await call(tech2, "/api/invoice-drafts/" + draftId); assert.equal(r.status, 404);
// a second standalone invoice for the same customer is allowed
r = await call(tech2, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "Bird proofing", quantity: 1, unitPrice: 450 }] }); assert.equal(r.status, 201);
r = await call(tech2, `/api/invoices/${j.invoice.id}/send`, "POST", { method: "sms" }); assert.equal(r.status, 200);
console.log("✓ invoice with no report:", j.invoice.invoice_number, "$" + j.invoice.total, "ref", j.invoice.reference, "· draft cleared · several per customer allowed · SMS sent");

// which business: template, tracking, own numbering
j = await (await call(admin, "/api/settings/invoicing/xero-options")).json();
assert.equal(j.available, true); assert.deepEqual(j.themes.map((t) => t.name), ["Standard", "Booma Pest Control"]); assert.deepEqual(j.tracking[0].options, ["Booma Pest Control", "Booma Environmental Services"]);
r = await call(admin, "/api/settings/invoicing", "PUT", { termsDays: 3, salesAccount: "200", taxType: "OUTPUT", brandingThemeId: "not-an-id" }); assert.equal(r.status, 400);
r = await call(admin, "/api/settings/invoicing", "PUT", { termsDays: 3, salesAccount: "200", taxType: "OUTPUT", brandingThemeId: "22222222-2222-2222-2222-222222222222", brandingThemeName: "Booma Pest Control",
  trackingCategory: "Business", trackingOption: "Booma Pest Control", invoicePrefix: "BPC-INV", nextNumber: 100 }); assert.equal(r.status, 200);
j = await (await call(tech, "/api/invoicing/defaults")).json(); assert.equal(j.nextInvoiceNumber, "BPC-INV0100"); assert.equal(j.template, "Booma Pest Control");
j = await (await call(tech2, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "Rodent baiting", quantity: 1, unitPrice: 220 }] })).json();
const bs = xeroState.invoices.at(-1).sent;
assert.equal(j.invoice.invoice_number, "BPC-INV0100"); assert.equal(bs.BrandingThemeID, "22222222-2222-2222-2222-222222222222");
assert.deepEqual(bs.LineItems[0].Tracking, [{ Name: "Business", Option: "Booma Pest Control" }]);
console.log("✓ invoice", j.invoice.invoice_number, "uses the Booma Pest Control template and tracking");
// a number already used in Xero: clear message, number not burned twice
xeroState.invoices.push({ InvoiceID: "other", InvoiceNumber: "BPC-INV0101", Type: "ACCREC" });
r = await call(tech2, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "x", quantity: 1, unitPrice: 10 }] }); assert.equal(r.status, 409);
console.log("✓ clash with an existing Xero number:", (await r.json()).error);
j = await (await call(tech2, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "x", quantity: 1, unitPrice: 10 }] })).json();
assert.equal(j.invoice.invoice_number, "BPC-INV0102"); console.log("✓ retry moves on to", j.invoice.invoice_number);
// empty prefix -> Xero's own sequence
await call(admin, "/api/settings/invoicing", "PUT", { termsDays: 3, salesAccount: "200", taxType: "OUTPUT", invoicePrefix: "" });
j = await (await call(tech2, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "x", quantity: 1, unitPrice: 10 }] })).json();
assert.equal(xeroState.invoices.at(-1).sent.InvoiceNumber, undefined); assert.match(j.invoice.invoice_number, /^BES-INV/);
console.log("✓ empty prefix falls back to Xero's sequence:", j.invoice.invoice_number);
// old connection without the settings permission -> asks to reconnect
env.DB.raw.prepare("UPDATE xero_connection SET scopes = 'offline_access accounting.invoices'").run();
j = await (await call(admin, "/api/settings/invoicing/xero-options")).json(); assert.equal(j.available, false); assert.equal(j.reason, "reconnect");
env.DB.raw.prepare("UPDATE xero_connection SET scopes = 'offline_access accounting.invoices accounting.settings.read'").run();
console.log("✓ older connection is told to reconnect for templates");

// settings + price list
r = await call(tech, "/api/settings/invoicing", "PUT", { termsDays: 7, salesAccount: "200", taxType: "OUTPUT" }); assert.equal(r.status, 403);
r = await call(admin, "/api/settings/invoicing", "PUT", { termsDays: 7, salesAccount: "210", taxType: "OUTPUT" }); assert.equal(r.status, 200);
j = await (await call(admin, "/api/settings/invoicing")).json(); assert.equal(j.settings.brandingThemeName, "Booma Pest Control");
j = await (await call(tech, "/api/invoicing/defaults")).json(); assert.equal(j.termsDays, 7);
r = await call(admin, "/api/settings/services", "POST", { name: "General pest – standard house", unit_price: "285" }); assert.equal(r.status, 201);
j = await (await call(tech, "/api/services")).json(); assert.equal(j.services[0].unit_price, 285);
console.log("✓ settings (admin only) and price list");
console.log("\nINVOICE TESTS PASSED");
