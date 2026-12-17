import { need as __need } from "./need.mjs";
// Update 126 in the browser (server: node tests/server.mjs): Work orders – upload made-up job sheets, check, fix, Create, Create all, Home row, job window card, phone + dark.
const { chromium } = __need("playwright");
import { makeJobSheets, makeInvoice, SAMPLE } from "./fixtures/jobsheet-pdf.mjs";
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function page(w, h, scheme = "light") {
  const p = await (await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]");
  await p.waitForSelector("nav, .bottom-nav, #app h1", { timeout: 15000 }); return p;
}
await fetch(B + "/__test/u122-seed");
const fs = await import("node:fs"); fs.mkdirSync("/tmp/u126", { recursive: true });
fs.writeFileSync("/tmp/u126/sheets.pdf", await makeJobSheets(SAMPLE));
fs.writeFileSync("/tmp/u126/invoices.pdf", await makeInvoice([["Conquest Pest Control", "TAX INVOICE 88812", "Job No: 27320", "Total $275.00"]]));
const d = await page(1400, 1000);
await d.goto(B + "/forms/#/work-orders"); await d.waitForSelector("#woUp", { state: "attached", timeout: 15000 });
ok(/Nothing to set up/.test(await d.textContent("#app")), "empty to start");
await d.click("details summary");
await d.setInputFiles("#woUp input[type=file]", ["/tmp/u126/sheets.pdf", "/tmp/u126/invoices.pdf"]);
await d.click("#woUp button"); await d.waitForSelector("[data-wo-job]", { timeout: 20000 });
ok(await d.locator("[data-wo-job]").count() === 4, "4 jobs on the card");
const first = d.locator("[data-wo-job]").first();
const t1 = await first.textContent();
ok(/Harriet Mockington/.test(t1) && /4 Example Crescent, Albany Creek QLD 4035/.test(t1) && /0491 570 006/.test(t1) && /Side gate/.test(t1), "name, address, phone and instructions shown");
ok(/Termite inspection report \+ Pest service report/.test(t1) && /\$475\.00/.test(t1), "suggested reports and Conquest's fee");
console.log("  (technician on the first card: " + (await first.locator("[data-wo-tech] option:checked").textContent()) + ")");
ok(await d.locator("[data-wo-job] a:has-text('invoice')").count() === 1, "the invoice is on its job");
ok(await d.locator("text=Create all 4").count() === 1, "Create all 4");
await d.screenshot({ path: "out/u126-work-orders.png", fullPage: false });
await first.locator("[data-wo-edit]").click();
await first.locator(".wo-edit textarea").fill("Side gate open; Nick home by 12.30");
await d.screenshot({ path: "out/u126-fix.png", fullPage: false });
await first.locator("[data-wo-create]").click();
await d.waitForFunction(() => document.querySelector("[data-wo-job]") && /Set up/.test(document.querySelector("[data-wo-job] .wo-head").textContent), null, { timeout: 20000 });
ok(true, "Create: set up and booked");
const custHref = await d.locator("[data-wo-job] a:has-text('Customer')").first().getAttribute("href");
const jobHref = await d.locator("[data-wo-job] a:has-text('Job')").last().getAttribute("href");
ok(Boolean(custHref && jobHref), "links to the customer and the job");
const h = await page(1400, 1000);
await h.goto(B + "/forms/#/"); await h.waitForSelector("text=job sheets to set up", { timeout: 15000 });
ok(/3 Jobs from a company's job sheets to set up|Jobs from a company's job sheets to set up/.test(await h.textContent("#app")), "Home: jobs to set up");
await h.close();
await d.click("[data-wo-all]"); await d.waitForSelector("text=Nothing to set up", { timeout: 30000 });
ok(true, "Create all: the rest set up, card moves to Done");
await d.goto(B + "/forms/#/work-orders/done"); await d.waitForSelector("[data-wo-job]", { timeout: 15000 });
ok(await d.locator(".pill:has-text('Set up')").count() === 4, "Done tab: all 4 set up");
// job window
await d.goto(B + "/forms/" + jobHref); await d.waitForSelector(".wo-card", { timeout: 25000 });
const card = await d.textContent(".wo-card");
ok(/Conquest job #26345\/1/.test(card) && /Side gate open; Nick home by 12\.30/.test(card) && /no texts or emails/.test(card), "job window: Conquest job card with the instructions");
ok(await d.locator(".wo-card a:has-text('Termite inspection report')").count() === 1 && await d.locator(".wo-card a:has-text('Pest service report')").count() === 1, "both reports to start");
await d.screenshot({ path: "out/u126-job.png", fullPage: false });
// Operations agent
await d.goto(B + "/forms/#/ai-team/operations"); await d.waitForTimeout(1500);
ok(/Work orders/.test(await d.textContent("#app")), "AI team › Operations links to Work orders");
// phone, dark
const p = await page(390, 844, "dark");
await p.goto(B + "/forms/#/work-orders/done"); await p.waitForSelector("[data-wo-job]", { timeout: 15000 });
ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "phone: nothing runs off the side");
await p.screenshot({ path: "out/u126-phone-dark.png", fullPage: false });
await p.goto(B + "/forms/#/more"); await p.waitForTimeout(1200);
ok(await p.locator("a[href='#/work-orders']").count() >= 1, "More › Work orders");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
