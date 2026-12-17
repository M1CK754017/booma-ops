import { need as __need } from "./need.mjs";
// Update 86 in the browser: Settings › Social media keeps every account after saving and reloading; empty boxes explain why.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const a = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); a.on("pageerror", (e) => errors.push(e.message));
await a.goto(B + "/forms/"); await a.fill("#email", "michael@boomapests.com.au"); await a.fill("#password", "correct-horse-battery"); await a.click("button[type=submit]"); await a.waitForSelector("#mainNav a", { state: "attached" });
await a.goto(B + "/forms/#/settings/social"); await a.waitForSelector("[data-acc]");
ok((await a.$$("[data-acc-note]")).length === 0, "every platform has a HighLevel account, so no notes");
await a.click("#socAuto"); await a.click("#socSaveSet"); await a.waitForTimeout(600);
await a.reload(); await a.waitForSelector("[data-acc]");
const vals = await a.$$eval("[data-acc]", (s) => s.map((x) => x.getAttribute("data-acc") + "=" + (x.value ? "set" : "")));
ok(vals.every((v) => v.endsWith("=set")), "after save + reload all five are still chosen: " + vals.join(", "));
ok(!(await a.$("#socAuto")), "Match them up is hidden once everything is matched");
await a.screenshot({ path: "out/u86-settings.png", fullPage: true });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
