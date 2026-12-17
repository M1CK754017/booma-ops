import { need as __need } from "./need.mjs";
// Update 119 in the browser: revenue account on a typed invoice line, Revenue by account, lead source on the customer page and
// the Lead sources report, Job / report column, "Link an invoice" and "No need to send" on a report.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const d = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]"); await d.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method = "GET", body) => d.evaluate(async ([p, m, b]) => (await fetch(p, { method: m, headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
await fetch(B + "/__test/u119-seed?customer=" + cust.id);

// --- New invoice: a typed line asks for a revenue account
await d.goto(B + "/forms/#/invoice/for/" + cust.id); await d.waitForSelector("#svc_0", { timeout: 15000 });
ok(await d.$("#la_0") !== null, "a line without an item shows a Revenue account choice");
await d.selectOption("#svc_0", "svc_gp");
await d.waitForTimeout(200);
ok(await d.$("#la_0") === null, "picking an item hides it (the item sets the account)");
await d.click("#lineAdd"); await d.waitForSelector("#ld_1");
await d.fill("#ld_1", "Wasp nest removal"); await d.fill("#lp_1", "80");
if (await d.$("#billTo")) { const opts = await d.$$eval("#billTo option", (o) => o.map((x) => x.value).filter(Boolean)); if (opts.length) await d.selectOption("#billTo", opts[0]); }
await d.click("#invPreviewBtn"); await d.waitForTimeout(300);
ok(/choose a price list item or a revenue account/i.test(await d.textContent("#invError")), "preview refused until the typed line has an account");
const accOpts = await d.$$eval("#la_1 option", (o) => o.map((x) => x.textContent));
ok(accOpts.some((t) => /1006 · Sales 1006/.test(t)), "accounts listed with Xero names: " + accOpts.slice(0, 4).join(" | "));
await d.selectOption("#la_1", "1006");
await d.locator("#la_1").scrollIntoViewIfNeeded();
await d.screenshot({ path: "out/u119-invoice-line.png" });
await d.click("#invPreviewBtn"); await d.waitForSelector("#invCreate", { timeout: 10000 });
await d.click("#invCreate"); await d.waitForURL(/#\/invoice\/inv_/, { timeout: 15000 });
ok(true, "invoice created with the account");

// --- Revenue by account
await d.goto(B + "/forms/#/revenue?months=3"); await d.waitForSelector("text=Revenue by account", { timeout: 15000 });
const rev = await d.textContent("#app");
ok(/1000/.test(rev) && /1006/.test(rev) && /Sales 1006/.test(rev), "revenue screen lists 1000 and 1006 with names");
await d.screenshot({ path: "out/u119-revenue.png", fullPage: true });

// --- Customer page: record how they found us
await d.goto(B + "/forms/#/customer/" + cust.id); await d.waitForSelector("#leadLine button", { timeout: 15000 });
ok(/not recorded/i.test(await d.textContent("#leadLine")), "customer page: lead source not recorded yet");
await d.click("[data-lead-edit]"); await d.selectOption("#leadSel", "referral"); await d.fill("#leadNote", "Neighbour at no. 12"); await d.click("[data-lead-save]");
await d.waitForFunction(() => /Found us: Word of mouth/.test(document.getElementById("leadLine").textContent), null, { timeout: 10000 });
const ltxt = await d.textContent("#leadLine"); ok(/Neighbour at no\. 12/.test(ltxt), ltxt + " :: " + "saved and shown: Word of mouth / referral · Neighbour at no. 12");
await d.locator(".cust-head").screenshot({ path: "out/u119-customer.png" }).catch(() => d.screenshot({ path: "out/u119-customer.png" }));

// --- Lead sources report
await d.goto(B + "/forms/#/lead-sources?months=12"); await d.waitForSelector("text=Advertising spend", { timeout: 15000 });
await d.fill("#sp_local", "300"); await d.click("#lsSaveSpend"); await d.waitForTimeout(800);
const ls = await d.textContent("#app");
ok(/Word of mouth/.test(ls) && /Not recorded/.test(ls) && /\$300/.test(ls), "lead sources report: rows, Not recorded, spend saved");
await d.screenshot({ path: "out/u119-leads.png", fullPage: true });

// --- Report: No need to send + Link an invoice
await d.goto(B + "/forms/#/done/s_u119"); await d.waitForSelector("#noSendSlot [data-nosend-sub]", { timeout: 15000 });
await d.waitForSelector("[data-linkinv-sub]", { timeout: 15000 });
await d.click("[data-linkinv-sub]"); await d.waitForSelector('#linkInvDlg input[name="lisPick"]', { timeout: 10000 });
await d.locator('#linkInvDlg input[name="lisPick"]').first().check(); await d.click('#linkInvDlg [data-lis="save"]');
await d.waitForSelector("#invoiceSlot >> text=On invoice", { timeout: 10000 });
ok(true, "report linked to an existing invoice from the report");
await d.click("#noSendSlot [data-nosend-sub]"); await d.waitForSelector('#noSendDlg [data-nsr="company"]');
await d.click('#noSendDlg [data-nsr="company"]'); await d.selectOption("#nsComp", "co_conq");
await d.screenshot({ path: "out/u119-nosend-dialog.png" });
await d.click('#noSendDlg [data-nss="save"]');
await d.waitForSelector("#noSendSlot >> text=Sent to Conquest Pest Control", { timeout: 10000 });
ok(true, "report marked: sent to Conquest");
await d.screenshot({ path: "out/u119-report.png", fullPage: true });
await d.goto(B + "/forms/#/reports/unsent"); await d.waitForTimeout(1200);
ok(!/PSR-000919/.test(await d.textContent("#app")), "it's gone from Not sent");

// --- Invoices list: Job / report column
await d.goto(B + "/forms/#/invoices/all"); await d.waitForSelector("text=Job / report", { timeout: 15000 });
ok(/\+1 linked/.test(await d.textContent("#app")), "invoice list shows the linked report");
await d.screenshot({ path: "out/u119-invoices.png" });

// --- Phone: lead sources report and the invoice line
const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]"); await p.waitForTimeout(800);
await p.goto(B + "/forms/#/lead-sources"); await p.waitForSelector("text=Lead sources", { timeout: 15000 }); await p.waitForTimeout(500);
await p.screenshot({ path: "out/u119-leads-phone.png", fullPage: true });
ok(true, "phone lead sources screenshot");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
