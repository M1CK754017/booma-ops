import { need as __need } from "./need.mjs";
// Update 91 in the browser (iPhone size): full-screen map with a bottom panel, pinch to zoom, tags clear of the buttons,
// Navigate links, and the technician's "My day" map.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };
const tiles = (p) => p.route("https://tile.openstreetmap.org/**", (r) => r.fulfill({ status: 404 }));
const zoomOf = (p) => p.evaluate(() => Number((document.querySelector(".bmap-tiles img") || { src: "/0/" }).src.split("/")[3]));

// --- admin on the phone ---
const a = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message)); await tiles(a);
await signIn(a, "michael@boomapests.com.au");
const today = await a.evaluate(() => new Date(Date.now() + 36e6).toISOString().slice(0, 10));
await a.goto(B + "/forms/#/schedule/day/" + today); await a.waitForSelector("[data-map-toggle]");
if (!(await a.$(".bmap"))) await a.click("[data-map-toggle]");
await a.waitForSelector(".bmap-pin", { timeout: 15000 });
await a.click('[data-bz="full"]'); await a.waitForTimeout(300);
ok(await a.$eval(".sched-map-wrap", (w) => w.classList.contains("map-full") && getComputedStyle(w).position === "fixed"), "⛶ makes the map fill the screen");
const mapBox = await (await a.$("#schedMap")).boundingBox();
const vh = await a.evaluate(() => window.innerHeight);
ok(Math.abs(mapBox.height - vh) < 2, "the map is the full height of the screen (" + Math.round(mapBox.height) + " of " + vh + " px)");
ok(await a.$eval(".sheet-handle", (h) => getComputedStyle(h).display !== "none"), "the stop list is a panel along the bottom with a handle");
await a.click(".sheet-handle"); await a.waitForTimeout(300);
ok(await a.$eval("#schedMapSide", (s) => s.classList.contains("up")), "tapping the handle pulls the panel up");
await a.click(".sheet-handle"); await a.waitForTimeout(300);
// pinch to zoom with two fingers
const z0 = await zoomOf(a);
await a.evaluate(() => {
  const el = document.getElementById("schedMap"), r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const ev = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: "touch" }));
  ev("pointerdown", 1, cx - 20, cy); ev("pointerdown", 2, cx + 20, cy);
  for (let d = 20; d <= 90; d += 10) { ev("pointermove", 1, cx - d, cy); ev("pointermove", 2, cx + d, cy); }
  ev("pointerup", 1, cx - 90, cy); ev("pointerup", 2, cx + 90, cy);
});
await a.waitForTimeout(200);
const z1 = await zoomOf(a);
ok(z1 > z0, "pinching out zooms in (" + z0 + " → " + z1 + ")");
// tags near the right edge flip to the left, clear of the buttons
const clash = await a.evaluate(() => {
  const btn = document.querySelector(".bmap-zoom").getBoundingClientRect();
  return [...document.querySelectorAll(".bmap-tag")].some((t) => { const r = t.getBoundingClientRect(); return r.right > btn.left && r.left < btn.right && r.bottom > btn.top && r.top < btn.bottom; });
});
ok(!clash, "no time tag sits under the zoom buttons");
ok((await a.$$eval(".bmap-tag", (t) => t.map((x) => x.getBoundingClientRect().right))).every((x) => x <= 390), "tags stay on the screen");
await a.click('[data-bz="fit"]'); await a.waitForTimeout(200);
// tap a pin → panel up with Navigate
await a.click(".bmap-pin >> nth=0"); await a.waitForSelector(".map-pick .nav-link");
ok(await a.$eval("#schedMapSide", (s) => s.classList.contains("up")), "tapping a pin brings the panel up");
const href = await a.$eval(".map-pick .nav-link", (l) => l.href);
ok(/^https:\/\/maps\.apple\.com\/\?daddr=.+Sandgate/.test(href), "Navigate opens Apple Maps on an iPhone: " + href);
await a.screenshot({ path: "out/u91-full.png" });
await a.click(".map-pick [data-job]"); await a.waitForSelector(".modal");
ok(!(await a.$(".map-full")), "Open job shows the job window (not hidden under the map)");
await a.click("[data-modal-back]", { position: { x: 5, y: 5 } }); await a.waitForTimeout(600);
ok(Boolean(await a.$(".map-full")), "closing it goes back to the full-screen map");
await a.click('[data-bz="full"]'); await a.waitForTimeout(300);
ok(!(await a.$(".map-full")) && !(await a.evaluate(() => document.body.classList.contains("map-open"))), "✕ leaves full screen and the tab bar comes back");

// --- technician on the phone: My day map ---
const t = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message)); await tiles(t);
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/run"); await t.waitForSelector(".run-top");
ok(Boolean(await t.$('a[href="#/run/map"]')), "Today's run has a 🗺 Map button");
const runNav = await t.$$eval(".run-nav", (l) => l.map((x) => x.href));
ok(runNav.length >= 1 && runNav.every((h) => h.startsWith("https://maps.apple.com/?daddr=")), "each job on the run has Navigate");
await t.click('a[href="#/run/map"]'); await t.waitForSelector(".bmap-pin", { timeout: 15000 });
const nJobs = await t.$$eval(".run-stop", (r) => r.length);
ok(nJobs >= 1 && (await t.$$(".bmap-pin")).length === nJobs, "every job of his day is on his map (" + nJobs + ")");
ok(/Navigate to the next job/.test(await t.textContent(".big-nav")), "a big Navigate to the next job button");
ok((await t.$$(".run-stop .nav-link")).length === nJobs, "each stop has Go");
const sid = await t.$eval(".run-stop >> nth=-1", (r) => r.getAttribute("data-stop"));
await t.click(".run-stop >> nth=-1 >> .run-stop-body"); await t.waitForTimeout(200);
ok(await t.$eval('.bmap-pin[data-pin-key="' + sid + '"]', (p) => p.classList.contains("sel")), "tapping a stop finds its pin");
await t.screenshot({ path: "out/u91-tech.png", fullPage: true });
const nb = await t.evaluate(() => fetch("/api/geo/nearby?address=7%20Rainbow%20St%2C%20Sandgate").then((r) => r.status));
ok(nb === 403, "technicians still can't use Who's nearby (" + nb + ")");
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
