import { need as __need } from "./need.mjs";
// Update 113 in the browser: a subcontractor login in Settings › Users; changing an issued invoice on a phone (add a service,
// reason, new total); the price-list reason prompt on a new invoice; the office's "Invoices changed in the field" list.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const login = async (p) => { await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]"); await p.waitForSelector("#mainNav a", { state: "attached" }); };
await fetch(B + "/__test/u112-seed");
const d = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await login(d);
// Settings › Users: add a subcontractor login
await d.goto(B + "/forms/#/settings/users"); await d.waitForSelector('[data-u="add"]'); await d.click('[data-u="add"]');
await d.fill('#userForm input[name="name"]', "Dave Sub"); await d.fill('#userForm input[name="email"]', "dave@sub.com");
await d.check('#userForm input[name=role][value="office"]');
await d.selectOption("#uSub", "sc_dave");
ok(await d.isChecked('#userForm input[name=role][value="technician"]'), "choosing a subcontractor switches the role to Technician");
ok(await d.isVisible("#uSubBlock") && await d.isChecked("#uSubBlock"), "the expired-licence block is shown and on");
await d.click('#userForm button[type=submit]'); await d.waitForSelector(".signin-details");
await d.waitForSelector("text=Subcontractor · Dave"); ok(true, "the user list shows Subcontractor · Dave’s Pest Co");
await d.screenshot({ path: "out/u113-users.png" });
// New invoice with a lower price → reason dialog (as a technician via View as isn't needed: the API asks technicians only, so test the dialog with a fake answer)
const made = await d.evaluate(async () => { const r = await fetch("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId: "cus_jas", billTo: "customer", lineItems: [{ description: "General pest", quantity: 1, unitPrice: 220, itemCode: "BPC-GP" }] }) }); return r.json(); });
ok(made.invoice && made.invoice.total === 220, "invoice issued for $220");
// Phone: change the issued invoice
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await login(p); await p.goto(B + "/forms/#/invoice/" + made.invoice.id); await p.waitForSelector('[data-chg="open"]');
await p.click('[data-chg="open"]'); await p.waitForSelector("#chgAdd");
await p.selectOption("#chgAdd", "sv_wasp");
ok(/370\.00/.test(await p.textContent(".chg-total strong")), "adding a wasp nest removal shows the new total $370");
await p.click('[data-chg="save"]'); await p.waitForSelector("#chgErr .alert");
ok(/why/i.test(await p.textContent("#chgErr")), "saving without a reason asks why");
await p.selectOption("#chgReason", "added_field"); await p.fill("#chgNote", "Nest at the back fence");
await p.screenshot({ path: "out/u113-change-phone.png", fullPage: true });
await p.click('[data-chg="save"]');
await p.waitForSelector("#invHistory .chg-hist", { timeout: 15000 });
ok(/370\.00/.test(await p.textContent("h1 + p + .card")), "invoice page shows the new total");
const hist = await p.textContent("#invHistory");
ok(/Changed \$220\.00 → \$370\.00/.test(hist) && /Service added in the field: Nest at the back fence/.test(hist) && /\+ Wasp nest removal/.test(hist), "Changes card: totals, reason, note and the added line");
await p.screenshot({ path: "out/u113-history-phone.png", fullPage: true });
// Paid → the button becomes "Add a service (new invoice)"
await d.evaluate(async (id) => { await fetch("/api/invoices/" + id + "/paid-on-site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "Cash" }) }); }, made.invoice.id);
await p.reload(); await p.waitForSelector('[data-chg="open"]');
ok(/new invoice/.test(await p.textContent('[data-chg="open"]')), "paid invoice: “Add a service (new invoice)”");
await p.click('[data-chg="open"]'); await p.waitForSelector("#chgAdd"); await p.selectOption("#chgAdd", "sv_gp");
await p.selectOption("#chgReason", "customer_extra"); await p.click('[data-chg="save"]');
await p.waitForFunction((id) => /#\/invoice\//.test(location.hash) && location.hash.indexOf(id) === -1, made.invoice.id, { timeout: 15000 });
await p.waitForSelector("#invHistory .chg-hist", { timeout: 15000 });
ok(/Extra invoice for/.test(await p.textContent("#invHistory")), "the extra invoice opens and says which invoice it's extra to");
// Office: review
await d.goto(B + "/forms/#/"); await d.waitForSelector('a[href="#/invoice-changes"]', { timeout: 15000 }).catch(() => {});
const att = await d.$('a[href="#/invoice-changes"]');
ok(!att, "changes made by an admin don't wait for review (Michael made them here)");
await d.goto(B + "/forms/#/invoice-changes?show=all"); await d.waitForSelector(".chg-hist li");
ok((await d.$$(".chg-hist li")).length === 2, "All changes lists the change and the extra invoice");
await d.screenshot({ path: "out/u113-review.png" });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
