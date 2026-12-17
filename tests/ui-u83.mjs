import { need as __need } from "./need.mjs";
// Update 83 in the browser: policies, leave (and the schedule), toolbox talk, training, a written warning.
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };
const day = (n) => new Date(Date.now() + 10 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const draw = async (p, sel) => { const c = await p.$(sel); await c.scrollIntoViewIfNeeded(); const b = await c.boundingBox(); await p.mouse.move(b.x + 20, b.y + 30); await p.mouse.down(); await p.mouse.move(b.x + 120, b.y + 60, { steps: 8 }); await p.mouse.move(b.x + 200, b.y + 25, { steps: 8 }); await p.mouse.up(); };

const ad = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const a = await ad.newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
await a.goto(B + "/forms/#/settings/sops"); await a.waitForSelector("text=Workplace policies");
const st = await a.textContent("#app");
ok(/Procedures \(SOPs\)/.test(st) && /POL 02 – Respect at work/.test(st) && /\+ New policy/.test(st), "Settings: SOPs and workplace policies listed separately");
await a.click("a:has-text('POL 06')"); await a.waitForSelector("#sopPreview");
ok(/right not to read or answer work calls/.test(await a.textContent("#sopPreview")), "policy wording shows");
await a.click("#sopPub"); await a.waitForSelector("text=Publish", { state: "attached" });
const pubBtn = await a.$("#sopPubGo, button:has-text('Publish version'), button:has-text('Publish now')");
if (pubBtn) { await pubBtn.click(); await a.waitForTimeout(500); }

// ---- technician ----
const ph = await browser.newContext({ ...devices["iPhone 13"] });
const t = await ph.newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
t.on("dialog", (d) => d.accept());
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/more"); await t.waitForSelector(".more-list");
const more = await t.textContent(".more-list");
ok(/Leave/.test(more) && /Toolbox talks/.test(more) && /SOPs & policies/.test(more), "More: Leave, Toolbox talks, SOPs & policies");
await t.goto(B + "/forms/#/leave"); await t.waitForSelector("#lvForm");
await t.selectOption("#lvKind", "annual"); await t.fill("#lvStart", day(1)); await t.dispatchEvent("#lvStart", "change"); await t.fill("#lvEnd", day(2)); await t.fill("#lvNote", "Brother's wedding");
await t.click("#lvForm button.primary"); await t.waitForSelector(".leave-row .pill.warn");
ok(/Waiting/.test(await t.textContent(".leave-row")), "leave asked for");
await t.goto(B + "/forms/#/hr/me"); await t.waitForSelector("#hrTrn");
await t.click("#trnAdd"); await t.fill("#tfCourse", "Heat stress awareness"); await t.fill("#tfProv", "WHSQ"); await t.fill("#tfDone", day(-10));
await t.click("#trnF button.primary"); await t.waitForSelector("text=Heat stress awareness");
ok(/Not checked yet/.test(await t.textContent("#hrTrn")), "technician adds their own training");

// ---- admin approves; schedule shows On leave ----
await a.goto(B + "/forms/#/"); await a.waitForFunction(() => /Leave request/.test(document.getElementById("app").textContent), null, { timeout: 10000 }).catch(() => {});
ok(/Leave request to approve/.test(await a.textContent("#app")), "Home: leave request to approve");
await a.goto(B + "/forms/#/leave"); await a.waitForSelector("[data-lv-ok]");
ok(/Brother's wedding/.test(await a.textContent("#app")), "admin sees the request and note");
await a.click("[data-lv-ok]"); await a.waitForFunction(() => /Coming up/.test(document.body.textContent) && document.querySelectorAll(".leave-row .pill.ok").length >= 1);
ok(true, "approved");
await a.goto(B + "/forms/#/schedule/day/" + day(1)); await a.waitForSelector(".on-leave", { timeout: 10000 }).catch(() => {});
ok(/On leave: Sam/.test(await a.textContent("#app")) && !/wedding|Annual/.test(await a.textContent(".on-leave")), "schedule: On leave: Sam (no kind or note)");
await a.screenshot({ path: "out/u83-schedule.png" });

// ---- toolbox talk ----
await a.goto(B + "/forms/#/toolbox/new"); await a.waitForSelector("#tbForm");
await a.fill("#tbTopic", "Working in roof spaces in summer (heat, solar and live cables)"); await a.fill("#tbNotes", "Isolate solar, check for damaged cables, 20 min max in roof over 35°C");
await a.fill("#tbHaz", "No shade at Deagon jobs"); await a.fill("#tbAct", "Buy cooling vests – Michael, by Friday");
await a.click("#tbForm button.primary"); await a.waitForSelector("[data-tb-mark]");
ok(/To sign/.test(await a.textContent("#app")), "talk saved, waiting for signatures");

// ---- written warning ----
await a.goto(B + "/forms/#/hr"); await a.waitForSelector("a.hr-row:has-text('Sam')"); await a.click("a.hr-row:has-text('Sam')"); await a.waitForSelector("#revAdd");
await a.click("#revAdd"); await a.selectOption("#rf_kind", "warning_first"); await a.waitForSelector("#rf_happened");
await a.fill("#rf_heldOn", day(0)); await a.fill("#rf_happened", "Two reports sent 3 days late"); await a.fill("#rf_expected", "Send reports the same day"); await a.fill("#rf_byWhen", "From now");
await a.check("#rf_supportOffered");
await a.click("#revF button.primary"); await a.waitForSelector("[data-rev-share]");
a.once("dialog", (d) => d.accept());
await a.click("[data-rev-share]"); await a.waitForTimeout(600);
ok(/Draft – not shared/.test(await a.textContent("#hrRev")), "warning can't be shared until the reason was explained");
await a.click("[data-rev-edit]"); await a.check("#rf_reasonExplained"); await a.fill("#rf_theirResponse", "Van broke down");
await a.click("#revF button.primary"); await a.waitForSelector("[data-rev-share]"); await a.click("[data-rev-share]"); await a.waitForSelector("text=Waiting for them to sign");
ok(true, "warning shared");
await a.click("[data-trn-check]"); await a.waitForSelector("#hrTrn :text('Checked by the office')").catch(() => {});
await a.screenshot({ path: "out/u83-file.png", fullPage: true });

// ---- technician signs the talk and the warning ----
await t.goto(B + "/forms/#/hr/me"); await t.reload(); await t.waitForSelector(".hr-todo");
ok(/Toolbox talk: Working in roof spaces/.test(await t.textContent(".hr-todo")), "technician's to do lists the toolbox talk");
await t.click(".hr-todo a:has-text('Toolbox talk')"); await t.waitForSelector("#tbSign");
await t.fill("#tbName", "Sam Nguyen"); await draw(t, "#tbCanvas"); await t.click("#tbSign button.primary"); await t.waitForSelector("text=Signed");
ok(!(await t.$("#tbSign")), "talk signed");
await t.goto(B + "/forms/#/hr/me"); await t.waitForSelector("[data-rev-ack]");
await t.click("[data-rev-ack]"); await t.check("#raAgree"); await t.fill("#raComment", "The van was in the shop both days."); await t.fill("#raName", "Sam Nguyen"); await draw(t, "#raCanvas");
await t.click("#raF button.primary"); await t.waitForSelector("#hrRev .pill.ok");
ok(/Received/.test(await t.textContent("#hrRev")), "warning received and signed, with a comment");
await t.screenshot({ path: "out/u83-tech.png", fullPage: true });
const recHref = await t.getAttribute("#hrRev a:has-text('Open')", "href");
const rec = await ph.newPage(); await rec.goto(B + recHref);
ok(/Matches – unchanged/.test(await rec.textContent("body")) && /does not mean I agree/.test(await rec.textContent("body")), "warning record checks out");

ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
