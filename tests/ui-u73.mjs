import { need as __need } from "./need.mjs";
// Update 73 in the browser (iPhone size): Settings › Payments bank account, Take payment › Bank transfer, technicians don't see it.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
const yesterday = new Date(Date.parse(today + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
const signIn = async (ctx, email) => {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" });
  return page;
};
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await signIn(ctx, "michael@boomapests.com.au");
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
await page.evaluate(() => fetch("/__test/xero-payments-scope"));

// Settings › Payments
await page.goto(B + "/forms/#/settings/payments"); await page.waitForSelector("#paySettingsForm");
const opts = await page.$$eval("select[name=bankAccountId] option", (os) => os.map((o) => o.textContent));
ok(opts.includes("090 – Business Bank Account") && opts.includes("091 – Stripe Clearing") && !opts.some((t) => /Square Clearing/.test(t)), "bank transfers: only Xero bank accounts listed – " + opts.join(" | "));
ok(/Choose the bank account bank transfers go into/.test(await page.textContent("body")), "checklist asks for the bank account");
await page.selectOption("select[name=stripeAccount]", "091"); await page.selectOption("select[name=squareAccount]", "092");
await page.selectOption("select[name=bankAccountId]", { label: "090 – Business Bank Account" });
await page.click("#paySettingsForm button[type=submit]"); await page.waitForSelector(".toast:has-text('Saved')");
await page.waitForSelector("text=Bank account for transfers chosen");
const s = (await api("/api/settings/payments")).settings;
ok(s.bankAccountId === "a1" && s.bankAccountName === "Business Bank Account", "saved: " + s.bankAccountId + " " + s.bankAccountName);
await page.screenshot({ path: "out/u73-settings.png", fullPage: true });

// an invoice
const cust = (await api("/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", email: "jo@example.com", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } })).customer;
const inv = (await api("/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: 264 }] })).invoice;
await page.goto(B + "/forms/#/invoice/" + inv.id); await page.waitForSelector("#takePay");
ok(/use Take payment › Bank transfer/.test(await page.textContent("body")), "Paid another way? points the office to Bank transfer");
await page.click('[data-pay="bank"]'); await page.waitForSelector("#bankForm");
ok((await page.inputValue("#bkAmt")) === "264.00" && (await page.inputValue("#bkDate")) === today && (await page.getAttribute("#bkDate", "max")) === today, "amount = owing, date = today, can't pick a future date");
await page.screenshot({ path: "out/u73-bank-form.png", fullPage: true });
await page.fill("#bkAmt", "100"); await page.fill("#bkDate", yesterday); await page.fill("#bkRef", "JO BANKS " + (inv.invoice_number || ""));
await page.click("#bankForm button[type=submit]");
await page.waitForSelector(".toast:has-text('Bank transfer recorded in Xero')");
await page.waitForSelector(".card:has(h2:text('Payments')) .pill.ok");
const pt = await page.textContent(".card:has(h2:text('Payments'))");
ok(/\$100\.00 · Bank transfer/.test(pt) && /In Xero/.test(pt) && /JO BANKS/.test(pt), "transfer listed as Bank transfer, in Xero");
ok(/\$164\.00 owing/.test(await page.textContent("body")), "part payment: $164.00 still owing");
const pays = (await api("/api/invoices/" + inv.id + "/payments")).payments;
ok(pays[0].paid_on === yesterday, "date paid kept: " + pays[0].paid_on);
await page.screenshot({ path: "out/u73-paid.png", fullPage: true });

// a technician (Sam, signed in on his own phone) sees no Bank transfer button but can still note it.
// (Since update 71 he only opens invoices for his jobs today or ones he made today, so he makes one.)
const tctx = await browser.newContext({ ...devices["iPhone 13"] });
const tp = await signIn(tctx, "sam@boomapests.com.au");
const tinv = await tp.evaluate(async ([cid]) => (await (await fetch("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId: cid, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: 150 }] }) })).json()).invoice, [cust.id]);
await tp.goto(B + "/forms/#/invoice/" + tinv.id); await tp.waitForSelector("#takePay");
ok(!(await tp.$('[data-pay="bank"]')) && (await tp.$('[data-pay="stripe"]')), "technician: Take payment without the Bank transfer button");
ok(!/use Take payment › Bank transfer/.test(await tp.textContent("body")) && (await tp.$('[data-inv-paid="Bank transfer"]')), "technician: can still note Paid another way › Bank transfer");
const refused = await tp.evaluate(async ([id]) => { const r = await fetch("/api/invoices/" + id + "/payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "bank", amount: 150 }) }); return [r.status, (await r.json()).error]; }, [tinv.id]);
ok(refused[0] === 403, "technician: server refuses a bank transfer – " + refused.join(" "));
await tctx.close();

console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
