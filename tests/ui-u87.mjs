import { need as __need } from "./need.mjs";
// Update 87 in the browser: Socials, HR, Team today and Settings in the side bar (admin), counts, highlighting, HR shortcuts; phone tab bar unchanged.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); await page.waitForTimeout(500); };
const shown = (page) => page.$$eval("#mainNav a:not(.nav-brand)", (as) => as.filter((a) => getComputedStyle(a).display !== "none").map((a) => a.querySelector("span").textContent.trim()));

// technician on the phone: uploads a photo (so admin has one to review); tab bar unchanged
const t = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
await signIn(t, "sam@boomapests.com.au");
ok((await shown(t)).join(",") === "Home,Customers,Jobs,Reports,Tools,More", "phone tab bar unchanged: " + (await shown(t)).join(", "));
const jobId = await t.evaluate(async () => { const r = await fetch("/api/run/today").then((x) => x.json()).catch(() => ({})); return (r.jobs && r.jobs[0] && (r.jobs[0].id || r.jobs[0].appointmentId)) || "e1"; });
const up = await t.evaluate(async (id) => { const b = new Uint8Array(3000); b.set([0xff, 0xd8, 0xff, 0xe0]); const r = await fetch("/api/social/job/" + id + "/media?kind=photo&w=1200&h=900", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: b }); return r.status; }, jobId);
ok(up === 200, "a photo is waiting for review (" + up + ")");

// admin on a computer
const a = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
const items = await shown(a);
ok(items.join(",") === "Home,Customers,Jobs,Quotes,Invoices,Reports,Nurture,To do,Socials,HR,Team today,Tools,Settings,More", "side bar: " + items.join(", "));
await a.waitForSelector('#mainNav a[href="#/social"] .nav-count', { timeout: 8000 });
ok(Number(await a.textContent('#mainNav a[href="#/social"] .nav-count')) >= 1, "Socials shows how many are waiting");
for (const [href, wait] of [["#/social", ".soc-grid, .card"], ["#/hr", ".hr-shortcuts"], ["#/team", "#app h1"], ["#/settings", "#app"]]) {
  await a.click('#mainNav a[href="' + href + '"]'); await a.waitForSelector(wait); await a.waitForTimeout(400);
  ok(await a.$eval('#mainNav a[href="' + href + '"]', (x) => x.classList.contains("on")), href + " opens and is highlighted");
}
await a.goto(B + "/forms/#/hr"); await a.waitForSelector(".hr-shortcuts");
ok((await a.$$eval(".hr-shortcuts a", (x) => x.map((y) => y.textContent))).join(",") === "Leave,Payroll,Toolbox talks,SOPs & policies", "HR page has shortcuts to Leave, Payroll, Toolbox talks, SOPs");
await a.click('.hr-shortcuts a[href="#/payroll"]'); await a.waitForTimeout(800);
ok(await a.$eval('#mainNav a[href="#/hr"]', (x) => x.classList.contains("on")), "Payroll counts as HR in the side bar");
await a.goto(B + "/forms/#/settings/social"); await a.waitForTimeout(800);
ok(await a.$eval('#mainNav a[href="#/settings"]', (x) => x.classList.contains("on")), "a settings screen highlights Settings");
await a.screenshot({ path: "out/u87-sidebar.png" });

// technician on a computer sees none of the admin items
const t2 = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await signIn(t2, "sam@boomapests.com.au");
const tItems = await shown(t2);
ok(!tItems.some((x) => ["Socials", "HR", "Team today", "Settings"].includes(x)), "technician's side bar has no admin items: " + tItems.join(", "));
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
