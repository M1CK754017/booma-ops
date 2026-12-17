import { need as __need } from "./need.mjs";
// Update 114 in the browser: the address box finds a unit typed as "Unit 9/86 Brighton Rd" and fills in "9/86 Brighton Road";
// the map's stop list shows no "undefined" and says which address wasn't found.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
await fetch(B + "/__test/u114-nowhere");
const d = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]"); await d.waitForSelector("#mainNav a", { state: "attached" });
// Book a job › address box
await d.goto(B + "/forms/#/schedule/new"); await d.waitForSelector("#bkAddr", { timeout: 15000 });
await d.fill("#bkAddr", "Unit 9/86 Brighton Rd");
await d.waitForSelector("[data-addr-pick]", { timeout: 8000 });
const opts = (await d.$$eval("[data-addr-pick]", (b) => b.map((x) => x.textContent))).filter((t) => !/Not listed/.test(t));
ok(opts.length === 1 && /^9\/86 Brighton Road, Sandgate/.test(opts[0]), "typing “Unit 9/86 Brighton Rd” suggests " + opts.join(" | "));
await d.click("[data-addr-pick]");
ok(/^9\/86 Brighton Road, Sandgate/.test(await d.inputValue("#bkAddr")), "picking it keeps the unit: " + await d.inputValue("#bkAddr"));
// Map
const today = await d.evaluate(() => new Date(Date.now() + 36e6).toISOString().slice(0, 10));
await d.goto(B + "/forms/#/schedule/day/" + today); await d.waitForSelector("text=Map", { timeout: 15000 });
await d.click('button:has-text("Map"), a:has-text("Map")');
await d.waitForSelector("#schedMapSide .map-stop", { timeout: 20000 });
await d.waitForFunction(() => !/Finding the addresses/.test(document.getElementById("schedMapSide").textContent), null, { timeout: 20000 });
await d.waitForSelector("#schedMapSide .map-stop.off", { timeout: 20000 });
const side = await d.textContent("#schedMapSide");
ok(!/undefined/.test(side), "no “undefined” in the stop list");
ok(/Somewhere odd.{0,3} wasn.t found/.test(side), "the stop says which address wasn't found");
ok(/Fix the address on the job in HighLevel/.test(await d.textContent("body")), "and how to fix it");
await d.screenshot({ path: "out/u114-map.png" });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
