import { need as __need } from "./need.mjs";
// Update 81 in the browser: admin lists competitors, runs the research, reads the ideas; a technician sees what to film.
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };

const ad = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
const a = await ad.newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
await a.goto(B + "/forms/#/social"); await a.waitForSelector(".soc-ideas-card");
ok(/Nothing yet/.test(await a.textContent(".soc-ideas-card")) && /Add competitors/.test(await a.textContent(".soc-ideas-card")), "Social posts: the ideas card explains the Monday research");

await a.goto(B + "/forms/#/settings/social"); await a.waitForSelector("#socComps");
ok(await a.isChecked("#socResOn") && await a.isChecked("#socSuggest") && (await a.inputValue("#socArea")) === "Brisbane", "Settings: weekly ideas on, Brisbane, Google suggestions on");
await a.fill("#socComps", "Rival Pest Control, www.rivalpest.com.au\nbugbusters.example.au");
await a.click("#socSaveSet"); await a.waitForSelector(".toast", { state: "attached" }).catch(() => {});
await a.waitForTimeout(400);
await a.goto(B + "/forms/#/"); await a.goto(B + "/forms/#/settings/social"); await a.waitForSelector("#socComps");
ok((await a.inputValue("#socComps")) === "Rival Pest Control, https://www.rivalpest.com.au/\nbugbusters.example.au, https://bugbusters.example.au/", "competitors saved: " + JSON.stringify(await a.inputValue("#socComps")));

await a.goto(B + "/forms/#/social/ideas"); await a.waitForSelector("#socResearch");
ok(/No research yet/.test(await a.textContent("#app")), "ideas page: nothing yet, with Research now");
await a.click("#socResearch"); await a.waitForSelector(".soc-idea", { timeout: 15000 });
const txt = await a.textContent("#app");
ok((await a.$$(".soc-idea")).length === 2, "two ideas shown");
ok(/What a termite swarm looks like/.test(txt) && /Seen these flying around your lights/.test(txt) && /Termite alates near a light/.test(txt), "idea has a title, opening line and what to film");
ok(/termite inspection brisbane/.test(txt) && /#brisbanepest/.test(txt), "search phrases and hashtags");
ok(/Rival Pest/.test(txt) && /Your chance: Show a real swarm/.test(txt), "competitor note with the opportunity");
ok(/Worth filming this week/.test(txt), "what to film");
await a.click(".soc-idea details summary"); await a.click("[data-copy-cap='0']");
ok(/Termites are flying/.test(await a.evaluate(() => navigator.clipboard.readText())), "Copy caption");
await a.click("#socCopyTags");
ok((await a.evaluate(() => navigator.clipboard.readText())) === "#termites #brisbanepest #cockroaches", "Copy hashtags");
await a.click("[data-idea-used='0']"); await a.waitForSelector(".soc-idea.used");
await a.click("text=What Booma looked at");
const looked = await a.textContent("#app");
ok(/Jobs:/.test(looked) && /Weather near Sandgate/.test(looked) && /Google suggestions/.test(looked) && /asks robots not to read it/.test(looked), "What Booma looked at: jobs, weather, searches, and what it couldn't do");
await a.click("text=What Booma saw on their websites");
ok(/first look/.test(await a.textContent("#app")) && /Termite swarm season is here/.test(await a.textContent("#app")), "what it saw on competitors' websites");
await a.screenshot({ path: "out/u81-ideas.png", fullPage: true });

await a.goto(B + "/forms/#/social"); await a.waitForSelector(".soc-ideas-card .soc-idea-mini");
const card = await a.textContent(".soc-ideas-card");
ok(/Storm season/.test(card) && /Cockroach gel under the sink/.test(card) && !/What a termite swarm/.test(card) && /See all 2/.test(card), "Social posts card: summary and ideas not done yet");
await a.screenshot({ path: "out/u81-social.png" });

// ---- technician on the phone ----
const ph = await browser.newContext({ ...devices["iPhone 13"] });
const t = await ph.newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/run"); await t.waitForSelector("#runFocus .rf-social");
await t.click("#runFocus .rf-social"); await t.waitForSelector(".soc-film");
ok(/Termite mud leads on a slab edge/.test(await t.textContent(".soc-film")) && /no need to go looking/.test(await t.textContent(".soc-film")), "technician sees what's worth filming this week");
await t.screenshot({ path: "out/u81-tech.png", fullPage: true });

ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
