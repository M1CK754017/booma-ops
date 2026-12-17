import { need as __need } from "./need.mjs";
// Update 80 in the browser: technician adds a photo + video to a job on the phone; admin sets up accounts,
// reviews (AI check, blur boxes, captions) and schedules posts in HighLevel.
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const { chromium, devices } = __need("playwright");
const sharp = __need("sharp");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };
const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 180, g: 140, b: 90 } } })
  .composite([{ input: Buffer.from('<svg width="1200" height="900"><rect x="740" y="180" width="100" height="60" fill="#fff"/><text x="750" y="225" font-size="44">259</text></svg>'), top: 0, left: 0 }]).png().toBuffer();

// ---- technician on the phone ----
const ph = await browser.newContext({ ...devices["iPhone 13"] });
const t = await ph.newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/run"); await t.waitForSelector("#runFocus .rf-social");
ok(/Photos &|Photos & videos/.test(await t.textContent("#runFocus .rf-social")), "job screen has a Photos & videos for socials button");
await t.click("#runFocus .rf-social"); await t.waitForSelector("#socPhotos", { state: "attached" });
ok(/Sandgate/.test(await t.textContent("#app")) && !/Brighton/.test(await t.textContent("#app")), "job page shows the suburb only");
await t.fill("#socNote", "German cockroaches behind the fridge");
await t.setInputFiles("#socPhotos", { name: "IMG_0001.png", mimeType: "image/png", buffer: png });
await t.waitForSelector(".soc-grid .soc-item");
ok(/Waiting for review/.test(await t.textContent(".soc-grid")), "photo uploaded, waiting for review");
await t.setInputFiles("#socVideo", { name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(20000, 3) });
await t.waitForFunction(() => document.querySelectorAll(".soc-grid .soc-item").length === 2, null, { timeout: 10000 });
ok(true, "video uploaded too");
await t.click(".soc-faces summary"); await t.fill("#socFacesNote", "Asked on site, Jasmin said yes"); await t.click("#socFacesOn");
await t.waitForSelector(".soc-faces .ok-line");
ok(/Customer OK.d showing faces/.test(await t.textContent(".soc-faces")), "customer's OK to show faces recorded");
await t.screenshot({ path: "out/u80-job.png", fullPage: true });

// ---- admin on a computer ----
const ad = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const a = await ad.newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
await a.goto(B + "/forms/#/"); await a.waitForFunction(() => /waiting for a social post/.test(document.getElementById("app").textContent), null, { timeout: 10000 }).catch(() => {});
ok(/Photos and videos waiting for a social post/.test(await a.textContent("#app")), "admin Home: photos and videos waiting");
await a.goto(B + "/forms/#/settings/social"); await a.waitForSelector("#socAuto");
await a.click("#socAuto"); await a.fill("#socTimes", "08:30, 17:30"); await a.click("#socSaveSet"); await a.waitForTimeout(500);
ok((await a.$eval('[data-acc="gbp"]', (s) => s.value)) === "acc_gbp", "Settings › Social media: accounts matched (Google → GBP)");
await a.goto(B + "/forms/#/social"); await a.waitForSelector(".soc-grid .soc-link");
ok((await a.$$(".soc-grid .soc-link")).length === 2 && !/To finish setting up/.test(await a.textContent("#app")), "Social posts: 2 to review, set up");
// photo
await a.click(".soc-grid .soc-link:has(img)"); await a.waitForSelector("#socCanvas");
await a.waitForFunction(() => document.getElementById("socCanvas").width > 0);
ok(/Found something to hide/.test(await a.textContent("#app")), "AI found something to hide");
ok(/for Jasmin Spletter \(never posted\)/.test(await a.textContent("#app")), "admin sees who it was for, marked never posted");
const caps = await a.$$eval(".soc-post", (els) => els.map((e) => e.querySelector("strong").textContent));
ok(caps.join(",") === "Facebook,Google Business,Instagram", "photo posts: " + caps.join(","));
ok((await a.$("#socGo")).isDisabled && await a.$eval("#socGo", (b) => b.disabled), "can't schedule before the photo is checked");
// tap the face box (pixels 100–300 → fractions .083–.25 / .056–.278) to show it (staff)
const cv = await (await a.$("#socCanvas")).boundingBox();
await a.mouse.click(cv.x + cv.width * 0.16, cv.y + cv.height * 0.16);
await a.screenshot({ path: "out/u80-blur.png" });
await a.click("#socSave"); await a.waitForSelector(".pill.ok >> text=Checked");
ok(!(await a.$eval("#socGo", (b) => b.disabled)), "after saving the blurred photo the schedule button works");
await a.fill('.soc-post:has-text("Facebook") .soc-caption', "Thanks Jasmin! All done.");
await a.click("#socGo"); await a.waitForTimeout(1500);
ok(/Jasmin/.test(await a.textContent(".toast, #toast").catch(() => "")), "a caption naming the customer is refused");
await a.fill('.soc-post:has-text("Facebook") .soc-caption', "German cockroaches sorted in Sandgate. Call Booma Pest Control on 1300 004 017.");
await a.click("#socGo"); await a.waitForSelector("text=Every post for this photo is scheduled or done", { timeout: 10000 });
ok((await a.$$(".soc-post.sched")).length === 3, "all 3 photo posts scheduled");
await a.screenshot({ path: "out/u80-photo-done.png", fullPage: true });
// video
await a.goto(B + "/forms/#/social"); await a.waitForSelector(".soc-grid .soc-link");
await a.click(".soc-grid .soc-link:has(.soc-vid)"); await a.waitForSelector(".soc-clip");
const clipHeads = await a.$$eval(".soc-clip h3", (h) => h.map((x) => x.textContent.replace("▶ Play", "").trim()));
ok(clipHeads.length === 2, "two clips from one video: " + clipHeads.join(" | "));
ok((await a.$$(".soc-clip .soc-post")).length === 10, "5 platforms per clip");
await a.click("#socWatched"); await a.waitForSelector("text=You’ve watched these clips");
ok(await a.$eval("#socSpread", (c) => c.checked), "clips posted a day apart by default");
await a.screenshot({ path: "out/u80-video.png", fullPage: true });
await a.click("#socGo"); await a.waitForSelector("text=Every post for this video is scheduled or done", { timeout: 20000 });
await a.goto(B + "/forms/#/social"); await a.waitForSelector("h2:has-text('Scheduled')");
ok(/Scheduled \(13\)/.test(await a.textContent("#app")), "13 posts scheduled (3 photo + 10 video)");
const whens = await a.$$eval(".table tbody tr td:first-child", (tds) => [...new Set(tds.map((t) => t.textContent.slice(0, 10)))]);
ok(whens.length >= 2, "posted on more than one day: " + whens.join(" / "));
// cancel one
await a.click("[data-soc-cancel]"); await a.waitForFunction(() => /Scheduled \(12\)/.test(document.getElementById("app").textContent));
ok(true, "cancel takes one off the schedule");
await a.screenshot({ path: "out/u80-list.png", fullPage: true });
// technician can't open the review screens
await t.goto(B + "/forms/#/social"); await t.waitForSelector("#app .alert");
ok(/Only an admin/.test(await t.textContent("#app")), "technicians can't review");
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
