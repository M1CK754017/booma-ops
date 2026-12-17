import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;

// customer page: contact bar, SMS composer with template, site notes
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector(".contact-bar");
console.log("  contact bar:", (await page.locator(".contact-bar .btn").allTextContents()).join(" | "));
await page.click('[data-comp="sms"]'); await page.waitForSelector("#compText");
await page.click('[data-comp-tpl="0"]'); ok((await page.inputValue("#compText")).startsWith("Hi Jasmin, it's Michael from Booma Pest Control"), "template filled with names");
console.log("  count:", await page.textContent("#compCount"));
await page.screenshot({ path: "out/u-1-sms.png", fullPage: false });
await page.click('[data-comp="send"]'); await page.waitForSelector("text=SMS sent to");
await page.click('.sites-card [data-site="notes"]'); await page.fill("#siteNotesText", "Gate code 1234.\nDog in backyard, friendly."); await page.click('[data-site="notes-save"]'); await page.waitForSelector("text=Site notes saved");
ok((await page.textContent(".sites-card")).includes("Gate code 1234"), "site notes saved on the customer");
await page.screenshot({ path: "out/u-2-customer.png", fullPage: true });

// job from an accepted quote with a deposit
const q = (await api("/api/quotes", "POST", { customerId: cust.id, title: "Rodent program", depositType: "amount", depositValue: 100, options: [{ lineItems: [{ description: "Rodent baiting – 6 stations", quantity: 1, unitPrice: 450 }] }] })).quote;
await api(`/api/quotes/${q.id}/send`, "POST", { method: "link" }); await api(`/api/quotes/${q.id}/accept`, "POST", { option: 0, name: "Jasmin" });
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const job = await api("/api/schedule", "POST", { contactId: "c_jasmin", title: "Rodent program – Spletter", date: today, start: "15:00", technicianId: "u_mj", calendarId: "cal_a", quoteId: q.id });
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('.job:has-text("Rodent program")');
await page.click('.job:has-text("Rodent program")'); await page.waitForSelector(`.paperwork:has-text("${q.quote_number}")`);
await page.waitForSelector(".notes-banner");
ok((await page.textContent(".notes-banner")).includes("Gate code 1234"), "site notes in the job window");
ok((await page.textContent(".paperwork")).includes(q.quote_number), "quote shown under paperwork");
await page.click('[data-modal="omw"]'); await page.click('[data-omw="20"]');
console.log("  omw preview:", (await page.textContent(".omw .small")).trim());
await page.screenshot({ path: "out/u-3-job.png", fullPage: true });
await page.click('[data-modal="omw-send"]'); await page.waitForSelector("text=On my way SMS sent");
// start report from the job
await page.click('[data-modal="pick-form"]'); await page.click('.paperwork a.chip:has-text("General pest")');
await page.waitForSelector("text=Start report"); await page.click("#startWithContact"); await page.waitForSelector("[data-section=job]");
ok((await page.textContent(".notes-banner")).includes("Dog in backyard"), "site notes shown while filling in the report");
const subId = page.url().split("/edit/")[1];
const subDetail = await api("/api/submissions/" + subId); ok(subDetail.submission.appointment_id === job.id, "report linked to the job");
// complete the job → create the invoice next (quote lines less deposit)
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('.job:has-text("Rodent program")');
await page.click('.job:has-text("Rodent program")'); await page.click('[data-modal="complete"]'); await page.waitForSelector("#completeForm");
await page.uncheck("#completeForm [name=review]"); await page.uncheck("#completeForm [name=nurture]"); await page.uncheck("#completeForm [name=pipeline]");
await page.click("#completeForm button[type=submit]"); await page.waitForSelector('[data-modal="job-invoice"]');
await page.click('[data-modal="job-invoice"]'); await page.waitForSelector("#ld_1");
const descs = [await page.inputValue("#ld_0"), await page.inputValue("#ld_1")], prices = [await page.inputValue("#lp_0"), await page.inputValue("#lp_1")];
console.log("  invoice lines:", descs.map((d, i) => d + " " + prices[i]).join(" | "));
ok(prices.join(",") === "450,-100", "invoice filled from quote less deposit");
await page.screenshot({ path: "out/u-4-invoice.png", fullPage: true });
await page.click("#invCreate").catch(async () => { await page.click("text=Preview"); });
await page.waitForTimeout(500);
if (await page.locator("text=Create invoice in Xero").count()) await page.click("text=Create invoice in Xero");
await page.waitForSelector("text=Send to customer", { timeout: 15000 });
ok((await page.textContent("h1")).includes("BPC-INV"), "invoice created: " + (await page.textContent("h1")).trim());
const invId = page.url().split("#/invoice/")[1];
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('.job:has-text("Rodent program") .money-mark');
ok(await page.locator('.job:has-text("Rodent program") .money-mark.awaiting_payment').count() === 1, "schedule shows the job as invoiced, unpaid");
// reminder + archive on the invoice
await page.goto(B + "/forms/#/invoice/" + invId); await page.waitForSelector('[data-inv-remind="sms"]');
await page.click('[data-inv-remind="sms"]'); await page.waitForSelector("text=Payment reminder sent");
await page.waitForSelector("#invArchive"); await page.fill("#arcReason", "Wrong price"); await page.click("#invArchive"); await page.click("#invArchive");
await page.waitForSelector("text=Voided in Xero and archived");
ok((await page.textContent("h1")).includes("Archived"), "invoice archived (voided)");
// not invoiced list now has the job again
await page.goto(B + "/forms/#/jobs/uninvoiced"); await page.waitForSelector("h1");
ok((await page.textContent(".card")).includes("Jasmin"), "job back on the not-invoiced list");
await page.screenshot({ path: "out/u-5-uninvoiced.png", fullPage: true });
// register + services due screens
await page.goto(B + "/forms/#/register"); await page.waitForSelector("#regOut .card, #regOut .alert");
console.log("  register:", (await page.textContent("#regOut h2")).trim());
await page.screenshot({ path: "out/u-6-register.png", fullPage: true });
await page.goto(B + "/forms/#/services-due/60"); await page.waitForSelector("h1");
await page.screenshot({ path: "out/u-7-due.png", fullPage: true });
// report archive from the done screen (submit the report first)
const s = await api("/api/submissions/" + subId);
await api(`/api/submissions/${subId}/submit`, "POST", { data: { ...s.submission.data, finishTime: "16:00", windDirection: "N", windSpeed: 5, temperature: 25, baitStationsServiced: "No" } });
await page.goto(B + "/forms/#/done/" + subId); await page.waitForSelector(".archive-card summary");
await page.click(".archive-card summary"); await page.click("#archiveBtn"); await page.click("#archiveBtn"); await page.waitForSelector("text=Report archived");
ok(await page.waitForSelector("#restoreBtn", { timeout: 10000 }).then(() => true, () => false), "report archived, restore offered");
await page.goto(B + "/forms/#/reports/archived"); await page.waitForSelector("h1");
ok((await page.textContent("body")).includes("Archived"), "archived tab lists it");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
