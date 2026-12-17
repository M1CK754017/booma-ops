import { need as __need } from "./need.mjs";
// Update 115 in the browser: Home asks "Who left this review?", choosing the Anita marks her; the customer page button;
// Nurture › Reviews shows the webhook address card.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
await fetch(B + "/__test/u115-seed");
const d = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]"); await d.waitForSelector("#mainNav a", { state: "attached" });
await d.goto(B + "/forms/#/"); await d.waitForSelector("text=Who left this review?", { timeout: 15000 });
ok(true, "Home shows “Who left this review?”");
await d.goto(B + "/forms/#/reviews-received"); await d.waitForSelector("[data-pick]", { timeout: 15000 });
const picks = await d.$$eval("[data-pick]", (b) => b.map((x) => x.textContent));
ok(picks.join() === "Anita Egen,Anita Vitkovic", "both Anitas offered: " + picks.join(" | "));
ok(/★★★★★/.test(await d.textContent("#app")) && /Lovely service/.test(await d.textContent("#app")), "stars and the review words are shown");
await d.screenshot({ path: "out/u115-received.png" });
await d.click('[data-pick="cus_av"]');
await d.waitForSelector("text=Nothing to match.", { timeout: 10000 });
ok(/linked to\s*Anita Vitkovic/.test(await d.textContent("#app")), "it moves to Recent, linked to Anita Vitkovic");
// customer page button
await d.goto(B + "/forms/#/customer/cus_jas"); await d.waitForSelector("[data-revleft]", { timeout: 15000 });
await d.click("[data-revleft]");
await d.waitForSelector("#revLine .pill", { timeout: 10000 });
ok(/Left a review/.test(await d.textContent("#revLine")), "the customer page shows ★ Left a review after the button");
await d.screenshot({ path: "out/u115-customer.png", clip: { x: 0, y: 0, width: 1400, height: 420 } });
// Nurture › Reviews webhook card
await d.goto(B + "/forms/#/services-due/reviews"); await d.waitForSelector("#revHookCard", { timeout: 15000 });
await d.waitForSelector("#revHookNew", { timeout: 10000 });
await d.click("#revHookNew"); await d.waitForSelector("#revHookUrl", { timeout: 10000 });
ok(/\/hooks\/review\/[0-9a-f]{48}$/.test(await d.inputValue("#revHookUrl")), "the webhook address appears");
await d.screenshot({ path: "out/u115-hook.png", fullPage: false });
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
