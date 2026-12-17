import { need as __need } from "./need.mjs";
// Update 93 in the browser: link an existing invoice from the job window; change / unlink the job on the invoice page.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const a = await (await browser.newContext({ viewport: { width: 1280, height: 950 } })).newPage(); a.on("pageerror", (e) => errors.push(e.message));
await a.goto(B + "/forms/"); await a.fill("#email", "michael@boomapests.com.au"); await a.fill("#password", "correct-horse-battery"); await a.click("button[type=submit]"); await a.waitForSelector("#mainNav a", { state: "attached" });
const post = (u, b, m) => a.evaluate(async ([u, b, m]) => (await fetch(u, { method: m || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })).json(), [u, b, m]);
const cust = (await post("/api/invoicing/customers", { ghlContactId: "c_jasmin" })).customer;
const inv = (await post("/api/invoices", { customerId: cust.id, lineItems: [{ description: "General pest treatment", quantity: 1, unitPrice: 220 }] })).invoice;
ok(Boolean(inv && inv.id), "an invoice entered on its own (" + (inv && inv.invoice_number) + ")");
const today = await a.evaluate(() => new Date(Date.now() + 36e6).toISOString().slice(0, 10));
// job window → Link an existing invoice
await a.goto(B + "/forms/#/schedule/day/" + today + "?job=e1"); await a.waitForSelector(".paperwork [data-modal='link-inv']", { timeout: 15000 });
await a.click("[data-modal='link-inv']"); await a.waitForSelector(".link-inv");
ok((await a.textContent(".link-inv")).includes("220"), "the customer's unlinked invoice is listed");
await a.screenshot({ path: "out/u93-job.png" });
await a.click(".link-inv [data-modal='link-inv-go']"); await a.waitForFunction(() => !document.querySelector(".link-inv"));
await a.waitForTimeout(300);
ok(/Invoice /.test(await a.textContent(".paperwork")) && (await a.$$(".paperwork a[href^='#/invoice/']")).length >= 1, "it now shows in the job's paperwork");
// the invoice page shows the job and can change/unlink it
await a.goto(B + "/forms/#/invoice/" + inv.id); await a.waitForSelector("#invJobCard");
ok(!/Not linked/.test(await a.textContent("#invJobCard")), "the invoice shows its job: " + (await a.textContent("#invJobCard")).replace(/\s+/g, " ").slice(0, 80));
await a.click("[data-ij='edit']"); await a.waitForSelector("#ijPick");
const optCount = await a.$$eval("#ijPick option", (o) => o.length);
ok(optCount >= 2, "the customer's jobs are listed to choose from (" + (optCount - 1) + ")");
await a.screenshot({ path: "out/u93-invoice.png" });
await a.click("[data-ij='unlink']"); await a.waitForTimeout(500);
ok(/Not linked to a job/.test(await a.textContent("#invJobCard")), "Unlink works");
await a.click("[data-ij='edit']"); await a.waitForSelector("#ijPick"); await a.selectOption("#ijPick", { index: 1 }); await a.click("[data-ij='save']"); await a.waitForTimeout(500);
ok(!/Not linked/.test(await a.textContent("#invJobCard")), "and linking it again from the invoice works");
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
