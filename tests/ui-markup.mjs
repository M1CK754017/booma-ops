import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
await page.click("text=+ Termite Inspection"); await page.waitForSelector("#presetChips");
await page.fill("#custq", "jas"); await page.waitForSelector("[data-contact]"); await page.click("[data-contact]");
await page.waitForSelector("[data-section=areas]");
await page.click('[data-open-row="areas"][data-index="0"]'); await page.waitForSelector(".area-card.open");
await page.setInputFiles('input[data-photo-input="areas.0.photos"]', "out/house.jpg");
await page.waitForSelector('.area-card.open .photo img');
const subId = page.url().split("/edit/")[1];
const data = async () => { await page.waitForTimeout(1600); return page.evaluate(async (id) => (await (await fetch("/api/submissions/" + id)).json()).submission.data.areas[0].photos[0], subId); };
const original = (await data()).id;
// open the editor and draw
await page.click('[data-markup="areas.0.photos"][data-index="0"]');
await page.waitForSelector(".markup canvas"); await page.waitForFunction(() => !document.querySelector(".mk-loading"));
const box = await page.locator(".markup canvas").boundingBox();
const P = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
const drag = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); for (let k = 1; k <= 8; k++) await page.mouse.move(a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8); await page.mouse.up(); };
await drag(P(0.15, 0.85), P(0.45, 0.6));                     // arrow (default tool)
await page.click('[data-mk-tool="circle"]'); await drag(P(0.5, 0.35), P(0.8, 0.7));
await page.click('[data-mk-colour="yellow"]'); await page.click('[data-mk-tool="pen"]'); await drag(P(0.1, 0.1), P(0.35, 0.2));
await page.click('[data-mk-tool="number"]'); await page.mouse.click(...P(0.6, 0.2)); await page.mouse.click(...P(0.85, 0.85));
await page.click('[data-mk-tool="text"]'); await page.mouse.click(...P(0.05, 0.5)); await page.fill(".mk-text input", "Mud lead"); await page.click('[data-mk="text-add"]');
await page.screenshot({ path: "out/mk-1-editor.png" });
await page.click('[data-mk="save"]'); await page.waitForSelector(".markup", { state: "detached" });
let p = await data();
console.log("  shapes:", p.markup.shapes.map((s) => s.type + (s.n ? s.n : "") + (s.text ? ":" + s.text : "") + "/" + s.colour).join(", "));
ok(p.id === original && p.markedId && p.markedId !== original, "original kept, marked-up copy saved");
ok(p.markup.shapes.length === 6 && p.markup.shapes.filter((s) => s.type === "number").map((s) => s.n).join() === "1,2", "6 shapes incl. numbered markers 1 and 2");
ok((await page.getAttribute(".area-card.open .photo img", "src")).includes(p.markedId), "thumbnail shows the marked-up copy");
ok((await page.textContent(".area-card.open .markup-btn")).includes("Edit"), "button now says Edit");
await page.screenshot({ path: "out/mk-2-thumb.png" });
// report preview uses the marked-up copy; the original isn't shown
const html = await (await page.request.get(B + "/reports/" + subId)).text();
ok(html.includes(p.markedId) && !html.includes("/api/attachments/" + original), "report shows the marked-up photo");
// edit again: shapes come back; undo one; save → new copy
await page.click('[data-markup="areas.0.photos"][data-index="0"]'); await page.waitForFunction(() => document.querySelector(".markup canvas") && !document.querySelector(".mk-loading"));
await page.click('[data-mk="undo"]'); await page.click('[data-mk="save"]'); await page.waitForSelector(".markup", { state: "detached" });
const p2 = await data();
ok(p2.markup.shapes.length === 5 && p2.markedId !== p.markedId && p2.id === original, "reopened with its markings; Undo + Save made a new copy from the original");
// cancel with changes asks first
await page.click('[data-markup="areas.0.photos"][data-index="0"]'); await page.waitForFunction(() => document.querySelector(".markup canvas") && !document.querySelector(".mk-loading"));
await page.click('[data-mk="undo"]'); await page.click('[data-mk="cancel"]');
ok(await page.locator(".markup").count() === 1 && (await page.textContent('[data-mk="cancel"]')) === "Discard?", "Cancel with changes asks Discard?");
await page.click('[data-mk="cancel"]'); await page.waitForSelector(".markup", { state: "detached" });
ok((await data()).markup.shapes.length === 5, "discarded changes weren't saved");
// clear all + save removes the markup
await page.click('[data-markup="areas.0.photos"][data-index="0"]'); await page.waitForFunction(() => document.querySelector(".markup canvas") && !document.querySelector(".mk-loading"));
await page.click('[data-mk="clear"]'); await page.click('[data-mk="clear"]'); await page.click('[data-mk="save"]'); await page.waitForSelector(".markup", { state: "detached" });
const p3 = await data();
ok(p3.id === original && !p3.markedId && !p3.markup, "Clear all + Save goes back to the original photo");
// mark up again for the PDF check, then condition photo
await page.click('[data-markup="areas.0.photos"][data-index="0"]'); await page.waitForFunction(() => document.querySelector(".markup canvas") && !document.querySelector(".mk-loading"));
await drag(P(0.2, 0.8), P(0.5, 0.5)); await page.click('[data-mk="save"]'); await page.waitForSelector(".markup", { state: "detached" });
await page.click('[data-cond-open="areas.0.conditionItems"]');
await page.click('[data-cond-cat="areas.0.conditionItems"][data-value="Vegetation and landscaping"]');
await page.click('[data-cond-add="areas.0.conditionItems"][data-id="VEG-001"]'); await page.click('[data-cond-close="areas.0.conditionItems"]');
await page.setInputFiles('input[data-photo-input="areas.0.conditionItems.0.photos"]', "out/detail.jpg");
await page.waitForSelector('[data-markup="areas.0.conditionItems.0.photos"]');
await page.click('[data-markup="areas.0.conditionItems.0.photos"][data-index="0"]'); await page.waitForFunction(() => document.querySelector(".markup canvas") && !document.querySelector(".mk-loading"));
await page.click('[data-mk-tool="number"]'); await page.mouse.click(...P(0.5, 0.5)); await page.click('[data-mk="save"]'); await page.waitForSelector(".markup", { state: "detached" });
const cp = await page.evaluate(async (id) => { await new Promise((r) => setTimeout(r, 1600)); return (await (await fetch("/api/submissions/" + id)).json()).submission.data.areas[0].conditionItems[0].photos[0]; }, subId);
ok(cp.markedId && cp.markup.shapes[0].n === 1, "condition photos can be marked up too");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
