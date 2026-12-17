import { need as __need } from "./need.mjs";
// Update 97 in the browser (iPhone size): a Third Party Report started with no customer, the bird mite wording,
// "Write it up from my notes" (and Undo), submit, send card, link a customer, make a quote; the next report picks the agent.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
await page.click("text=+ Third Party Report"); await page.waitForSelector("#presetChips");
const chips = await page.$$eval("#presetChips .chip", (c) => c.map((x) => x.textContent));
ok(chips.includes("Bird mites") && chips.includes("Rodent mites") && chips.includes("Dust mites (allergy)"), "starting wordings offered: " + chips.join(" | "));
await page.click('#presetChips .chip:has-text("Bird mites")'); await page.click("#noCustomer");
await page.waitForSelector('[data-section="recipient"]'); await page.waitForTimeout(600);
ok(/No past recipients yet/.test(await page.textContent("#tpPick")), "no past recipients yet");
ok((await page.inputValue('[data-path="subject"]')) === "Bird mite infestation", "subject from the bird mite wording");
await page.fill('[data-path="recipientCompany"]', "Ray White Sandgate");
await page.fill('[data-path="recipientContact"]', "Sarah Lee");
await page.fill('[data-path="recipientRole"]', "Property Manager");
await page.fill('[data-path="recipientEmail"]', "sarah.lee@raywhite.example");
await page.fill('[data-path="recipientRef"]', "PM-4471");
await page.fill('[data-path="siteAddress"]', "12 Smith St, Sandgate QLD 4017");
await page.locator('[data-section="recipient"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/u97-1-recipient.png" });
// AI write-up
const before = await page.inputValue('[data-path="background"]');
await page.click(".ai-draft summary"); await page.fill("#aiNotes", "Tenant reported bites in main bedroom for 2 weeks. Bird mites on window sill and under eaves, myna nest in roof void above bedroom. Removed nest, treated roof void and bedroom.");
await page.locator(".ai-draft").scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/u97-2-ai.png" });
await page.click("[data-ai-draft]"); await page.waitForFunction(() => /bites in the main bedroom/.test(document.querySelector('[data-path="background"]').value), null, { timeout: 8000 });
ok(/myna nest/.test(await page.inputValue('[data-path="findings"]')), "AI filled What we found");
await page.click("[data-ai-undo]"); await page.waitForTimeout(300);
ok((await page.inputValue('[data-path="background"]')) === before && (await page.inputValue('[data-path="findings"]')) === "", "Undo puts back what was there");
await page.click("[data-ai-draft]"); await page.waitForFunction(() => /myna/.test(document.querySelector('[data-path="findings"]').value), null, { timeout: 8000 });
// prices
await page.fill('[data-path="proposals.0.priceIncGst"]', "385"); await page.fill('[data-path="proposals.1.priceIncGst"]', "220");
await page.locator('[data-section="proposals"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/u97-3-proposals.png" });
await page.waitForTimeout(1500); await page.click("#submitBtn");
await page.waitForSelector("text=Send to Ray White Sandgate", { timeout: 15000 });
ok(/Email report to Sarah Lee/.test(await page.textContent("#app")), "send card: Email report to Sarah Lee");
ok(/booma-third-party/.test(await page.textContent("#app")), "explains the HighLevel tag");
ok(/Ray White Sandgate - 12 Smith St Sandgate - Third Party Report TPR-\d+\.pdf/.test(await page.getAttribute("[data-print-pdf]", "data-name")), "Print / Save PDF uses the report's file name");
// link a customer
await page.click('[data-lk="cust"]'); await page.fill("#lkq", "jas"); await page.waitForSelector("[data-lk-contact]"); await page.click("[data-lk-contact]");
await page.waitForSelector('#tprLinks [data-lk="unlink"]');
ok(/Jasmin/.test(await page.textContent("#tprLinks")), "linked to Jasmin after submitting");
await page.waitForSelector("#tqMake");
ok(/linked customer/.test(await page.textContent("#tqFor")), "quote can be for the agent or the linked customer");
await page.locator("#tprLinks").scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/u97-4-done.png", fullPage: true });
await page.click("#tqMake"); await page.waitForURL(/#\/quote\/quo/, { timeout: 10000 }); await page.waitForTimeout(800);
const qtext = await page.textContent("#app");
ok(/Nest removal and mite treatment/.test(qtext) && /Ray White Sandgate/.test(qtext), "quote made for Ray White from the proposals");
// the report itself
const sid = await page.evaluate(() => fetch("/api/submissions?status=submitted").then((r) => r.json()).then((j) => j.submissions.find((x) => x.template_key === "third-party-report").id));
const rp = await (await browser.newContext({ viewport: { width: 900, height: 1200 } })).newPage();
await rp.goto(B + "/forms/"); await rp.fill("#email", "michael@boomapests.com.au"); await rp.fill("#password", "correct-horse-battery"); await rp.click("button[type=submit]"); await rp.waitForSelector("#mainNav a", { state: "attached" });
await rp.goto(B + "/reports/" + sid); await rp.screenshot({ path: "out/u97-5-cover.png" });
await rp.locator("table.proposals").scrollIntoViewIfNeeded(); await rp.evaluate(() => window.scrollBy(0, -300)); await rp.screenshot({ path: "out/u97-6-proposals.png" });
// next report picks the agent
await page.goto(B + "/forms/#/new/third-party-report"); await page.waitForSelector("#presetChips"); await page.click('#presetChips .chip:has-text("General pest report")'); await page.click("#noCustomer");
await page.waitForSelector("#tpPick option:nth-child(2)", { state: "attached" });
await page.selectOption("#tpPick", { index: 1 }); await page.waitForTimeout(500);
ok((await page.inputValue('[data-path="recipientCompany"]')) === "Ray White Sandgate" && (await page.inputValue('[data-path="recipientEmail"]')) === "sarah.lee@raywhite.example", "next report: pick Ray White and it fills in");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
