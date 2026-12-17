import { need as __need } from "./need.mjs";
// Update 49 in the browser: dashboard (office + technician), technician colours, team week, tray drag → confirm, address lookup everywhere.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 } });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);

// ---- office dashboard
await page.goto(B + "/forms/#/"); await page.waitForSelector(".dash-head"); await page.waitForSelector(".wx-card .wx-temp");
ok((await page.textContent(".dash-head h1")).startsWith("Good"), "greeting");
ok(await page.isVisible(".dash-head a[href='/logout']"), "Sign out on the dashboard");
const qa = await page.locator(".quick .qa").allInnerTexts();
ok(qa.join("|") === "Book a job|New quote|Start a report|New invoice|New customer|Add a task", "office quick actions: " + qa.join(", "));
ok(/Good to spray|Check before spraying|Not good to spray/.test(await page.textContent("#homeWx")), "weather card with spray flag");
await page.fill("#homeQ", "jas"); await page.waitForSelector("[data-home-cust]");
await page.click("[data-home-cust]"); await page.waitForURL(/#\/customer\//);
ok(true, "customer search opens the customer");
await page.goto(B + "/forms/#/"); await page.waitForSelector(".quick");
await page.click(".qa:has-text('Add a task')"); await page.waitForSelector("#todoTitle");
ok(true, "Add a task opens the add form");

// ---- technician colours on the schedule, team week, tray
await page.goto(B + "/forms/#/schedule/week/" + today); await page.waitForSelector(".job .tbadge");
ok((await page.locator(".tech-key").count()) >= 2, "technician key chips");
await api("/api/allocate", "POST", { contactId: "c_jasmin", title: "Spider treatment – Spletter", durationMin: 60 });
await page.click("[data-layout=techs]"); await page.waitForSelector(".team-week");
await page.reload(); await page.waitForSelector(".team-week"); await page.waitForSelector(".tray .titem");
ok((await page.locator(".tw-tech").allInnerTexts()).some((t) => /Unassigned/.test(t)), "Unassigned row in the team week");
const item = page.locator(".titem", { hasText: "Spider treatment" });
const zone = page.locator(`.tw-cell[data-drop-tech="u_sam"]`).first();
await item.dragTo(zone); await page.waitForSelector("#allocForm");
ok(await page.inputValue("#alTech") === "u_sam", "drop on Sam's row picks Sam");
await page.screenshot({ path: "out/u49-alloc.png" });
await page.click("#allocForm button[type=submit]"); await page.waitForSelector(".job:has-text('Spider treatment')");
ok(!(await page.locator(".titem", { hasText: "Spider treatment" }).count()), "booked job left the tray");

// ---- address lookup: booking, new site in booking, job edit, customer site form, report
const lookup = async (sel, label) => {
  await page.locator(sel).first().fill(""); await page.locator(sel).first().type("12 Boa", { delay: 20 });
  await page.waitForSelector(".addr-pop [data-addr-pick='0']");
  await page.locator(".addr-pop [data-addr-pick='0']").dispatchEvent("mousedown");
  const v = await page.inputValue(sel);
  ok(v === "12 Board Street, Deagon QLD", label + " → " + v);
};
await page.goto(B + "/forms/#/schedule/new?date=" + today); await page.waitForSelector("#bkAddr");
await lookup("#bkAddr", "booking address lookup");
await page.locator("#bkAddr").fill(""); await page.locator("#bkAddr").type("Lot 4 Somewhere Rd", { delay: 10 });
await page.waitForSelector(".addr-pop [data-addr-pick='manual']"); await page.locator(".addr-pop [data-addr-pick='manual']").dispatchEvent("mousedown");
ok(await page.inputValue("#bkAddr") === "Lot 4 Somewhere Rd" && !(await page.locator(".addr-pop").count()), "Not listed keeps what was typed");

await page.goto(B + "/forms/#/schedule/day/" + today + "?job=e3"); await page.waitForSelector('[data-modal="edit"]');
await page.click('[data-modal="edit"]'); await page.waitForSelector("#jobForm");
await lookup("#jobForm input[name=address]", "job edit address lookup");

const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector('[data-site="add"]');
await page.click('[data-site="add"]'); await page.waitForSelector("#siteAddress");
await lookup("#siteAddress", "customer site address lookup");

await page.goto(B + "/forms/#/new/pest-service-report?contact=c_jasmin&preset="); await page.waitForSelector('input[data-path="siteAddress"]');
await lookup('input[data-path="siteAddress"]', "report site address lookup");

// ---- technician dashboard
await api("/api/users", "POST", { name: "Sam Nguyen", email: "sam@boomapests.com.au", role: "technician", password: "correct-horse-battery-2", ghlUserId: "u_sam" });
const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
const tp = await tctx.newPage(); tp.on("pageerror", (e) => errors.push(e.message));
await tp.goto(B + "/forms/"); await tp.fill("#email", "sam@boomapests.com.au"); await tp.fill("#password", "correct-horse-battery-2"); await tp.click("button[type=submit]");
await tp.waitForSelector("#mainNav a", { state: "attached" });
await tp.goto(B + "/forms/#/"); await tp.waitForSelector(".dash-head"); await tp.waitForSelector(".run-top");
const tqa = await tp.locator(".quick .qa").allInnerTexts();
ok(tqa.join("|") === "On my way|Start a report|Take a payment|Job sheets", "technician quick actions: " + tqa.join(", "));
ok(await tp.isVisible(".dash-head a[href='/logout']"), "technician Sign out");
await tp.waitForSelector(".wx-card .wx-temp");
await tp.screenshot({ path: "out/u49-tech-home.png", fullPage: true });
const omwHref = await tp.getAttribute(".qa:has-text('On my way')", "href");
if (/omw=1/.test(omwHref)) { await tp.click(".qa:has-text('On my way')"); await tp.waitForSelector(".omw"); ok(true, "On my way opens the next job's picker"); }
else ok(omwHref === "#/run", "On my way with no job left goes to the run");

console.log("page errors:", errors.join(" | ") || "none");
await browser.close();
