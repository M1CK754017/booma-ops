import { need as __need } from "./need.mjs";
// Update 89 in the browser: map pins that stand out – faded map, bigger pins, time tags, edged routes, selection, linked stop list.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const a = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
a.on("pageerror", (e) => errors.push(e.message));
const tile = await __need("sharp")({ create: { width: 256, height: 256, channels: 3, background: { r: 120, g: 200, b: 120 } } }).png().toBuffer();
await a.route("https://tile.openstreetmap.org/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: tile }));
await a.goto(B + "/forms/"); await a.fill("#email", "michael@boomapests.com.au"); await a.fill("#password", "correct-horse-battery"); await a.click("button[type=submit]"); await a.waitForSelector("#mainNav a", { state: "attached" });
const today = await a.evaluate(() => new Date(Date.now() + 36e6).toISOString().slice(0, 10));
await a.goto(B + "/forms/#/schedule/day/" + today); await a.waitForSelector("[data-map-toggle]");
if (!(await a.$(".bmap"))) await a.click("[data-map-toggle]");
await a.waitForSelector(".bmap-pin", { timeout: 15000 });
await a.waitForFunction(() => /driving/.test(document.getElementById("schedMapSide").textContent), null, { timeout: 10000 });
ok(/grayscale/.test(await a.$eval(".bmap-tiles", (e) => getComputedStyle(e).filter)), "the background map is faded to grey");
const box = await (await a.$(".bmap-pin")).boundingBox();
ok(box.width >= 44 && box.height >= 54, "pins are bigger (" + box.width + "×" + box.height + ")");
ok((await a.$eval(".bmap-pin span", (e) => getComputedStyle(e).fontSize)) === "15px", "numbers are larger");
const tags = await a.$$eval(".bmap-tag", (t) => t.map((x) => x.textContent));
ok(tags.length === 3 && tags.every((t) => /\d:\d\d(am|pm)/.test(t)), "each pin has its start time: " + tags.join(", "));
ok((await a.$$(".bmap-svg polyline")).length === 2 && (await a.$eval(".bmap-svg polyline", (p) => p.getAttribute("stroke"))) === "#fff", "the route has a white edge under it");
const rows = await a.$$eval(".map-stop", (r) => r.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
ok(rows.length === 3 && /^1/.test(rows[0]), "stops listed in order per technician: " + rows.join(" | "));
// hover a row → its pin is highlighted, others dimmed
const id = await a.$eval(".map-stop >> nth=1", (r) => r.getAttribute("data-stop"));
await a.hover(".map-stop >> nth=1"); await a.waitForTimeout(150);
ok(await a.$eval('.bmap-pin[data-pin-key="' + id + '"]', (p) => p.classList.contains("sel")), "hovering a stop highlights its pin");
ok((await a.$$(".bmap-pin.dim")).length === 2, "the other pins dim");
await a.mouse.move(5, 5); await a.waitForTimeout(150);
ok((await a.$$(".bmap-pin.dim")).length === 0, "moving away clears it");
// tap a pin → the row is highlighted and the job card shows
await a.click('.bmap-pin[data-pin-key="' + id + '"]'); await a.waitForSelector(".map-pick");
ok(await a.$eval('.map-stop[data-stop="' + id + '"]', (r) => r.classList.contains("on")), "tapping a pin highlights its stop in the list");
ok(await a.$eval('.bmap-pin[data-pin-key="' + id + '"]', (p) => p.classList.contains("sel")), "and the pin stays selected (bigger, with a ring)");
await a.screenshot({ path: "out/u89-map.png" });
// tap a row → card shows
const id0 = await a.$eval(".map-stop >> nth=0", (r) => r.getAttribute("data-stop"));
await a.click(".map-stop >> nth=0"); await a.waitForTimeout(200);
ok(await a.$eval('.bmap-pin[data-pin-key="' + id0 + '"]', (p) => p.classList.contains("sel")), "tapping a stop selects its pin");
// zoom out far → tags hide
for (let i = 0; i < 6; i++) { await a.click('[data-bz="-1"]'); await a.waitForTimeout(60); }
ok((await a.$eval(".bmap-tag", (t) => getComputedStyle(t).display)) === "none", "time tags hide when zoomed right out");
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
