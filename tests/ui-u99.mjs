import { need as __need } from "./need.mjs";
// Update 99 in the browser: More as tiles on a phone, with numbers.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]"); await p.waitForSelector("#mainNav a", { state: "attached" });
// a report started 30 hours ago, still a draft
await p.evaluate(async () => { await fetch("/api/submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateKey: "pest-service-report" }) }); });
await p.evaluate(() => fetch("/__test/age-drafts", { method: "POST" }));
await p.click('.mainnav a[href="#/more"]'); await p.waitForSelector(".tiles .tile");
const groups = await p.$$eval(".tiles-title", (h) => h.map((x) => x.textContent));
ok(groups.join("|") === "Work|Team|Me", "grouped: " + groups.join(", "));
const cols = await p.$eval(".tiles", (g) => getComputedStyle(g).gridTemplateColumns.split(" ").length);
ok(cols === 3, "3 tiles across on a phone (" + cols + ")");
const box = await p.$eval(".tile", (t) => { const r = t.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
ok(box[0] >= 100 && box[1] >= 100, "tiles are big enough to tap: " + box.join("×"));
await p.waitForSelector('[data-tile="reportsLate"] .tile-badge:not([hidden])', { timeout: 5000 }).catch(() => {});
const late = await p.textContent('[data-tile="reportsLate"] .tile-badge').catch(() => "");
ok(/1 draft over 24 h/.test(late), "Reports in progress tile: " + late);
ok(await p.$('.more-list a[href="#/settings"]') && await p.$('a.tile[href="#/social"]') && await p.$('a.tile[href="#/hr"]'), "admin sees Settings, Socials, HR tiles");
await p.screenshot({ path: "out/u99-more-phone.png", fullPage: true });
await p.click('a.tile[href="#/reports/drafts"]'); await p.waitForURL(/reports\/drafts/);
ok(true, "tile opens Reports › In progress");
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
