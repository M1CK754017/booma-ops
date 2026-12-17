// Update 105: one item list – paste Michael's table, Sync from Xero (accounts checked), item codes + accounts on Xero invoice lines,
// deposits/final invoices/agreements follow items, Stripe metadata, Square note, item links.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { linkedCode, mainCode, codesOn } = await import(ROOT + "/src/lib/items.js");
const { createCheckout } = await import(ROOT + "/src/lib/stripe.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com", STRIPE_SECRET_KEY: "sk_test_x" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Olivia Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const table = readFileSync(new URL("./fixtures/michael-items.tsv", import.meta.url).pathname, "utf8");
const svc = () => env.DB.raw.prepare("SELECT * FROM services WHERE item_code IS NOT NULL ORDER BY item_code").all();
const byCode = (c) => env.DB.raw.prepare("SELECT * FROM services WHERE item_code = ?").get(c);

// ---- paste Michael's table ----
assert.equal((await J(office, "/api/settings/services/import", "POST", { text: table })).__status, 403, "admin only");
let r = await J(admin, "/api/settings/services/import", "POST", { text: table });
assert.equal(r.rows.length, 27); assert.ok(r.rows.every((x) => x.action === "new"));
r = await J(admin, "/api/settings/services/import", "POST", { text: table, apply: true });
assert.deepEqual([r.added, r.updated], [27, 0]);
let ti = byCode("BPC-TI");
assert.deepEqual([ti.name, ti.unit_price, ti.sales_account, ti.pricing_basis, ti.division], ["Termite Inspection and Report", 299, "1002", "fixed", "Booma Pest Control"]);
assert.equal(byCode("BPC-TM-CHEM").unit_price, null); assert.equal(byCode("BPC-TM-CHEM").pricing_basis, "quoted");
assert.equal(byCode("BPC-EOL").pricing_basis, "from"); assert.equal(byCode("BPC-RC-REB").pricing_basis, "per_unit"); assert.equal(byCode("BPC-RC-REB").unit_price, 15);
r = await J(admin, "/api/settings/services/import", "POST", { text: table, apply: true });
assert.deepEqual([r.added, r.updated], [0, 27], "pasting again updates, never duplicates");
console.log("✓ Michael's 27 items pasted: code, name, wording, price incl GST, account, pricing basis, division; pasting again updates");

// ---- the picker gets codes and basis ----
r = await J(tech, "/api/services");
assert.ok(r.services.find((x) => x.item_code === "BPC-TI" && x.pricing_basis === "fixed")); assert.equal(r.links.agreement, "BPC-TI");
console.log("✓ Price list pickers get item codes and pricing basis");

// ---- Sync from Xero ----
const lines = table.split("\n").slice(1).filter(Boolean).map((l) => l.split("\t"));
xeroState.items = lines.map((c, i) => ({ ItemID: "xi-" + i, Code: c[0], Name: c[1], Description: c[3], IsSold: true,
  SalesDetails: { UnitPrice: c[8] ? Number(c[8].replace(/[$,]/g, "")) : null, AccountCode: c[4], TaxType: "OUTPUT" } }));
xeroState.items.push({ ItemID: "xi-new", Code: "BPC-NEW", Name: "Possum relocation", Description: "", IsSold: true, SalesDetails: { UnitPrice: 200, AccountCode: "1006", TaxType: "OUTPUT" } });
xeroState.revenueAccounts = ["200", "1000", "1001", "1002", "1003", "1004", "1005", "1006", "1007", "1008", "1009", "1010", "1011"]; // 1012 missing
r = await J(office, "/api/settings/services/xero-preview", "POST", {});
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
assert.equal(r.rows.length, 28);
const mos = r.rows.find((x) => x.item_code === "BPC-SP-MOS"); assert.match(mos.accountProblem, /1012 isn't in Xero/);
const std = r.rows.find((x) => x.item_code === "BPC-GP-STD"); assert.equal(std.unit_price, 229, "208.18 ex GST → $229.00 inc"); assert.equal(std.action, "link");
assert.equal(r.rows.find((x) => x.item_code === "BPC-NEW").action, "new");
assert.equal((await J(office, "/api/settings/services/xero-sync", "POST", {})).__status, 403, "applying is admin only");
r = await J(admin, "/api/settings/services/xero-sync", "POST", {});
assert.deepEqual([r.added, r.updated], [1, 27]); assert.deepEqual(r.accountProblems.map((x) => x.code), ["BPC-SP-MOS"]);
ti = byCode("BPC-TI"); assert.equal(ti.xero_item_id, "xi-5"); assert.equal(ti.pricing_basis, "fixed", "basis kept from Booma"); assert.equal(ti.division, "Booma Pest Control");
assert.equal(byCode("BPC-NEW").unit_price, 220);
r = await J(admin, "/api/settings/services/xero-preview", "POST", {});
assert.ok(r.rows.every((x) => x.action === "same"), "nothing left to do");
console.log("✓ Sync from Xero: prices ex GST → inc GST, matched by code (basis/division kept), new Xero items added, missing account 1012 flagged");

// ---- invoice lines → Xero ----
env.DB.raw.prepare("INSERT INTO services (id, name, unit_price, item_code, sales_account) VALUES ('svc_local', 'Local only', 50, 'BPC-LOCAL', '1006')").run();
r = await J(tech, "/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", email: "jo@example.com", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } });
const cust = r.customer;
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "Mixed", lineItems: [
  { description: "Termite inspection", quantity: 1, unitPrice: 299, itemCode: "BPC-TI" },
  { description: "Typed-in extra", quantity: 1, unitPrice: 20 },
  { description: "Local item", quantity: 1, unitPrice: 50, itemCode: "bpc-local" },
  { description: "Made-up code", quantity: 1, unitPrice: 10, itemCode: "NOPE-1" }] });
assert.equal(r.__status, 201, JSON.stringify(r).slice(0, 300));
let sentLines = xeroState.invoices.at(-1).sent.LineItems;
assert.deepEqual(sentLines.map((l) => [l.AccountCode, l.ItemCode]), [["1002", "BPC-TI"], ["200", undefined], ["1006", undefined], ["200", undefined]]);
const stored = JSON.parse(env.DB.raw.prepare("SELECT line_items FROM invoices WHERE id = ?").get(r.invoice.id).line_items);
assert.deepEqual(stored.map((l) => l.itemCode), ["BPC-TI", undefined, "BPC-LOCAL", undefined]);
console.log("✓ Xero gets each line's account (1002 for BPC-TI; 200 for typed-in lines), ItemCode only for items that exist in Xero; unknown codes dropped");

// ---- Stripe and Square ----
assert.deepEqual(codesOn(stored), ["BPC-TI", "BPC-LOCAL"]);
const before = outbound.length;
await createCheckout(env, { amountCents: 36900, description: "Booma invoice BPC-INV1", invoiceId: "inv_1", payCode: "abc", successUrl: "https://x/s", cancelUrl: "https://x/c", invoiceNumber: "BPC-INV1", itemCodes: ["BPC-TI", "BPC-LOCAL"] }).catch(() => null);
const st = outbound.slice(before).find((o) => String(o.url).includes("/checkout/sessions"));
const body = typeof st.body === "string" ? st.body : new URLSearchParams(st.body).toString();
assert.match(decodeURIComponent(body), /metadata\[item_codes\]=BPC-TI,BPC-LOCAL/); assert.match(decodeURIComponent(body), /payment_intent_data\[metadata\]\[invoice_number\]=BPC-INV1/);
console.log("✓ Stripe payments carry the invoice number and item codes (searchable in Stripe)");

// ---- quotes: deposit follows the option's main item; final invoice lines keep items ----
r = await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Termite barrier", depositType: "percent", depositValue: 20, options: [{ lineItems: [
  { description: "Chemical barrier", quantity: 1, unitPrice: 2400, itemCode: "BPC-TM-CHEM" }, { description: "Inspection", quantity: 1, unitPrice: 299, itemCode: "BPC-TI" }] }] });
const q = r.quote; assert.equal(q.options[0].lineItems[0].itemCode, "BPC-TM-CHEM");
assert.equal((await J(admin, `/api/quotes/${q.id}/send`, "POST", { method: "link" })).__status, 200);
r = await J(admin, `/api/quotes/${q.id}/accept`, "POST", { option: 0, name: "Jo" });
assert.ok(r.depositInvoice, JSON.stringify(r).slice(0, 300));
sentLines = xeroState.invoices.at(-1).sent.LineItems;
assert.deepEqual([sentLines[0].ItemCode, sentLines[0].AccountCode], ["BPC-TM-CHEM", "1003"], "deposit → the chemical termite item's account");
assert.equal(mainCode([{ itemCode: "A", quantity: 1, unitPrice: 10 }, { itemCode: "B", quantity: 2, unitPrice: 10 }]), "B");
console.log("✓ Quote lines keep their items; the deposit invoice uses the option's main item (BPC-TM-CHEM → account 1003)");

// ---- item links ----
assert.equal(await linkedCode(env, "agreement"), "BPC-TI");
assert.equal((await J(office, "/api/settings/item-links", "PUT", { agreement: "BPC-GP-STD" })).__status, 403);
await J(admin, "/api/settings/item-links", "PUT", { agreement: "bpc-gp-std", termiteBait: "BPC-NOT-THERE" });
assert.equal(await linkedCode(env, "agreement"), "BPC-GP-STD"); assert.equal(await linkedCode(env, "termiteBait"), null, "a link to an item not in the price list gives no code");
console.log("✓ Item links: agreement → BPC-TI by default, admin can change; links to missing items are ignored");

// ---- price list editing ----
assert.equal((await J(admin, "/api/settings/services/svc_local", "PUT", { name: "Local only", item_code: "BPC-TI" })).__status, 409, "codes are unique");
assert.equal((await J(admin, "/api/settings/services/svc_local", "PUT", { name: "Local only", item_code: "BPC-LOCAL", pricing_basis: "Per unit", sales_account: "1006" })).__status, 200);
assert.equal(byCode("BPC-LOCAL").pricing_basis, "per_unit");
console.log("✓ Item codes are unique; basis accepts its label");
console.log("u105: all passed");
