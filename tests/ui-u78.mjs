import { need as __need } from "./need.mjs";
// Update 78 in the browser: admin publishes the SOPs; a technician reads and signs one on a phone; the office sees who has signed.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };

// Admin on a computer
const adm = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const a = await adm.newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
await a.goto(B + "/forms/#/settings"); await a.waitForSelector(".settings-home");
ok(/SOPs/.test(await a.textContent(".settings-home")), "Settings › Business lists SOPs");
await a.goto(B + "/forms/#/settings/sops"); await a.waitForSelector("#sopPublishAll");
ok((await a.$$("#settingsBody .list li")).length === 25 && /25 SOPs have wording that isn.t published yet/.test(await a.textContent("#settingsBody")), "16 starter SOPs + 9 policies, not published");
await a.click('a[href="#/settings/sops/sop_roofspace"]'); await a.waitForSelector("#sopBody");
ok(/Before going up/.test(await a.textContent("#sopPreview")), "editor shows the wording and a preview");
await a.fill("#sopTitle", "Entering roof spaces (domestic)"); await a.click("#sopEdit button.primary"); await a.waitForTimeout(500);
await a.screenshot({ path: "out/u78-editor.png" });
await a.goto(B + "/forms/#/settings/sops"); await a.waitForSelector("#sopPublishAll");
await a.click("#sopPublishAll"); await a.waitForSelector(".pill.ok");
ok(!(await a.$("#sopPublishAll")) && (await a.$$("#settingsBody .pill.ok")).length === 25, "Publish all 25");
ok(/0 of \d+/.test(await a.textContent("#settingsBody")), "nobody up to date yet");

// Technician on a phone
const ph = await browser.newContext({ ...devices["iPhone 13"] });
const t = await ph.newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/"); await t.waitForSelector(".sop-banner");
ok(/25 SOPs to read and sign/.test(await t.textContent(".sop-banner")), "home banner: 16 SOPs to read and sign");
await t.click(".sop-banner"); await t.waitForSelector(".sop-list");
ok((await t.$$(".sop-list li")).length === 25 && /25 to read and sign/.test(await t.textContent("#app")), "SOP list with 16 to sign");
await t.click('a[href="#/sops/sop_roofspace"]'); await t.waitForSelector("#sopSign");
ok(/Entering roof spaces \(domestic\)/.test(await t.textContent(".sop-doc h1")) && /Standard risk assessment/.test(await t.textContent(".sop-doc")), "reads the published SOP");
await t.click("#sopGo"); await t.waitForTimeout(300);
ok(/Tick the statement/.test(await t.textContent(".toast, #toast").catch(() => "")), "can't sign without ticking");
await t.check("#sopAgree"); await t.fill("#sopName", "Sam Nguyen");
await t.locator("#sopCanvas").scrollIntoViewIfNeeded(); const box = await (await t.$("#sopCanvas")).boundingBox();
await t.mouse.move(box.x + 20, box.y + 100); await t.mouse.down();
for (let i = 1; i <= 12; i++) await t.mouse.move(box.x + 20 + i * 20, box.y + 100 + (i % 2 ? -30 : 30));
await t.mouse.up();
await t.screenshot({ path: "out/u78-sign.png", fullPage: true });
await t.click("#sopGo");
await t.waitForFunction(() => location.hash === "#/sops/sop_about" || location.hash === "#/sops/sop_chemicals", null, { timeout: 8000 });
ok(true, "after signing it opens the next SOP to sign: " + (await t.evaluate(() => location.hash)));
await t.goto(B + "/forms/#/sops/sop_roofspace"); await t.waitForSelector(".sop-signed");
ok(/You signed this/.test(await t.textContent(".sop-signed")), "signed SOP shows when it was signed");
const href = await t.getAttribute(".sop-signed a", "href");
const rec = await t.request.get(B + href);
ok(rec.ok() && /Matches – unchanged since signing/.test(await rec.text()), "signed copy opens, record intact");
await t.goto(B + "/forms/#/more"); await t.waitForSelector(".more-list");
ok(/24 to sign/.test(await t.textContent('[data-tile="sopsToSign"]')), "More › SOPs shows 24 to sign"); // update 99: tiles

// Office view of who has signed
await a.goto(B + "/forms/#/settings/sops/status"); await a.waitForSelector(".sop-matrix");
const samRow = await a.$eval(".sop-matrix tbody", (tb) => [...tb.rows].find((r) => /Sam/.test(r.cells[0].textContent)).textContent);
ok(/✓/.test(samRow) && /24/.test(samRow), "who has signed: Sam ✓ on one, 24 still to sign");
await a.screenshot({ path: "out/u78-status.png", fullPage: true });
await a.goto(B + "/forms/#/"); await a.waitForFunction(() => /still to come/.test(document.getElementById("app").textContent), null, { timeout: 10000 }).catch(() => {});
ok(/SOP signatures still to come from the team/.test(await a.textContent("#app")) && /SOPs for you to read and sign/.test(await a.textContent("#app")), "office home: own SOPs to sign and the team's");

console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
