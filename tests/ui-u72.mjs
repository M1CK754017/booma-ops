import { need as __need } from "./need.mjs";
// Update 72 in the browser: one Print / Save PDF button for every PDF – the share sheet on phones (works in the
// home-screen app), a new tab on computers, "PDF ready – tap to print or save" when the phone says the tap is too old.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" });
  return page;
}
// A phone that can share files. window.__shared records what was shared; window.__denyNext makes the next share fail
// the way Safari does when the tap was too long ago.
const phoneShare = () => {
  window.__shared = []; window.__denyNext = 0;
  Object.defineProperty(navigator, "canShare", { configurable: true, value: (d) => Boolean(d && d.files && d.files.length) });
  Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => {
    if (window.__denyNext > 0) { window.__denyNext--; const e = new Error("not allowed"); e.name = "NotAllowedError"; throw e; }
    const f = d.files[0]; window.__shared.push({ name: f.name, type: f.type, size: f.size, head: await f.slice(0, 5).text() });
  } });
};

// ---- Phone ----
const phone = await browser.newContext({ ...devices["iPhone 13"] });
await phone.addInitScript(phoneShare);
let page = await signIn(phone);
ok(await page.evaluate(() => typeof window.printPdf === "function" && matchMedia("(pointer: coarse)").matches), "helper loaded in the app; phone has a touch screen");

// Job sheets window
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('[data-sheets="open"]');
await page.click('[data-sheets="open"]'); await page.waitForSelector(".modal h2:text('Job sheets')");
await page.click('[data-sh-range="today"]');
const btns = await page.$$eval(".modal .btn-row:has([data-print-pdf]) .btn", (bs) => bs.map((b) => b.textContent.trim()));
ok(btns[0] === "Print / Save PDF" && btns[1] === "View", "job sheets window: Print / Save PDF first, then View – " + btns.join(", "));
ok(!(await page.$(".modal a:has-text('Download PDF')")), "no Download PDF link left");
await page.click(".modal button:has-text('Print / Save PDF')");
await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 15000 });
let sh = await page.evaluate(() => window.__shared[0]);
ok(sh.name === "Job sheet " + today + ".pdf" && sh.type === "application/pdf" && sh.head === "%PDF-", "share sheet gets the job sheet PDF: " + JSON.stringify(sh));
ok((await page.textContent(".modal button.btn.primary")).trim() === "Print / Save PDF", "button goes back to normal");

// Too long a wait: one more tap
await page.evaluate(() => { window.__denyNext = 1; });
await page.click(".modal button:has-text('Print / Save PDF')");
await page.waitForSelector(".modal button:has-text('PDF ready – tap to print or save')", { timeout: 15000 });
ok(true, "when the phone refuses (tap too old) the button says PDF ready – tap to print or save");
await page.screenshot({ path: "out/u72-ready.png" });
const before = await page.evaluate(() => window.__shared.length);
await page.click(".modal button:has-text('PDF ready')");
await page.waitForFunction((n) => window.__shared.length === n + 1, before, { timeout: 5000 });
ok((await page.textContent(".modal button.btn.primary")).trim() === "Print / Save PDF", "second tap opens the share sheet straight away, label back to normal");

// Errors show as a toast and the button comes back
await page.route("**/jobsheet?*format=pdf*", (r) => r.fulfill({ status: 501, contentType: "application/json", body: JSON.stringify({ error: "PDF making isn't set up (Browser Rendering)." }) }));
await page.click(".modal button:has-text('Print / Save PDF')");
await page.waitForSelector(".toast:has-text('PDF making isn')", { timeout: 8000 });
ok((await page.textContent(".modal button.btn.primary")).trim() === "Print / Save PDF", "a failed PDF shows a toast and the button is usable again");
await page.unroute("**/jobsheet?*format=pdf*");

// The job sheet page itself (opened with View)
const [tab] = await Promise.all([phone.waitForEvent("page"), page.click(".modal a.btn:has-text('View')")]);
tab.on("pageerror", (e) => errors.push(e.message));
await tab.waitForSelector(".toolbar button");
ok((await tab.textContent(".toolbar button")).trim() === "Print / Save PDF" && !(await tab.$(".toolbar a:has-text('Download PDF')")), "job sheet page: Print / Save PDF, no Download PDF link");
await tab.click(".toolbar button"); await tab.waitForFunction(() => window.__shared.length === 1, null, { timeout: 15000 });
sh = await tab.evaluate(() => window.__shared[0]);
ok(/^Job sheet Michael Johnson \d{4}-\d{2}-\d{2}\.pdf$/.test(sh.name) && sh.head === "%PDF-", "job sheet page shares the PDF: " + sh.name);
await tab.screenshot({ path: "out/u72-sheet-page.png" });
await tab.close();

// Termite plan
await page.goto(B + "/forms/#/tools"); await page.waitForSelector("#toolPlans");
await page.click("text=+ New plan"); await page.waitForSelector("#pCustQ");
await page.fill("#pCustQ", "jas"); await page.waitForSelector("[data-p-contact]"); await page.click("[data-p-contact]");
await page.waitForFunction(() => /^#\/plan\/(?!new|start)/.test(location.hash), null, { timeout: 15000 });
await page.waitForSelector('[data-pe="pdf"]');
ok((await page.textContent('[data-pe="pdf"]')).trim() === "Print / Save PDF", "plan: Print / Save PDF button");
await page.evaluate(() => { window.__shared = []; });
const popups = []; phone.on("page", (p) => popups.push(p.url()));
await page.click('[data-pe="pdf"]');
await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 15000 });
sh = await page.evaluate(() => window.__shared[0]);
ok(/\.pdf$/.test(sh.name) && sh.head === "%PDF-" && !popups.length, "plan PDF goes to the share sheet, no new tab: " + sh.name);
await phone.close();

// ---- Computer ----
const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
page = await signIn(desk);
ok(await page.evaluate(() => !matchMedia("(pointer: coarse)").matches), "computer: mouse, not touch");
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('[data-sheets="open"]');
await page.click('[data-sheets="open"]'); await page.waitForSelector(".modal h2:text('Job sheets')"); await page.click('[data-sh-range="today"]');
const [pdfTab] = await Promise.all([desk.waitForEvent("page"), page.click(".modal button:has-text('Print / Save PDF')")]);
// A real Chrome shows the PDF in the tab; this headless test browser has no PDF viewer, so the same tab saves it instead.
const dl = await pdfTab.waitForEvent("download", { timeout: 15000 }).catch(() => null);
ok((dl && dl.url().startsWith("blob:" + B)) || pdfTab.url().startsWith("blob:" + B), "computer: the PDF opens in a new tab (" + (dl ? dl.url().slice(0, 30) : pdfTab.url().slice(0, 30)) + "…)");
if (dl) { const fs = await import("node:fs"); const p = await dl.path(); ok(fs.readFileSync(p).subarray(0, 5).toString() === "%PDF-", "the new tab holds the PDF"); }
await pdfTab.close();
ok((await page.textContent(".modal button.btn.primary")).trim() === "Print / Save PDF", "button back to normal on the computer");
// Error on a computer closes the waiting tab
await page.route("**/jobsheet?*format=pdf*", (r) => r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "Browser Rendering is busy." }) }));
const pagesBefore = desk.pages().length;
await page.click(".modal button:has-text('Print / Save PDF')");
await page.waitForSelector(".toast:has-text('Browser Rendering is busy')", { timeout: 8000 });
await page.waitForTimeout(300);
ok(desk.pages().length === pagesBefore, "a failed PDF closes the 'Preparing PDF…' tab");
await desk.close();

console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
