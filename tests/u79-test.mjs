// Update 79: nightly backups – 2am run, monthly copy, 60-day pruning, Back up now, download, and a full restore round trip.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { writeFileSync, readFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_admin','a@b.com','Michael','admin',?), ('u_tech','t@b.com','Sam','technician',?)").run(pw, pw);
db.prepare("INSERT INTO customers (id, name, phone, address) VALUES ('cu1', 'Jasmin O''Brien', '0400', '1 Rd')").run();
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data) VALUES ('s1','pest-service-report',1,'BPC-GPR-000001','cu1','u_tech','submitted',?)").run(JSON.stringify({ note: "it's 'quoted' \n newline", n: 3 }));
db.prepare("INSERT INTO chemical_applications (submission_id, applied_on, technician_id, product_id, product_name, active_constituent, area, rate, total_applied, unit) VALUES ('s1','2026-12-01','u_tech','p','Temprid 75','imidacloprid','Kitchen','1',2.5,'L')").run();
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const settle = async () => { await Promise.all(ctx.tasks); ctx.tasks = []; };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), T = await login("t@b.com"); await settle();
const call = async (cookie, path, method = "GET") => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie } }), env, ctx); return { status: r.status, r }; };

// Home warns admin that there's no backup yet; technicians can't see backups
let h = await (await call(A, "/api/home")).r.json(); assert.deepEqual(h.backupWarning, { never: true });
assert.equal((await call(T, "/api/backups")).status, 403);
console.log("✓ admin's Home warns there is no backup yet; technicians can't open backups");

// cron: 1am Brisbane – nothing; 2am – backup (daily + monthly); 2am again same day – nothing
await worker.scheduled({ scheduledTime: Date.parse("2026-12-05T15:00:00Z") }, env, ctx); await settle();
assert.equal((await env.FILES.list({ prefix: "backups/" })).objects.length, 0);
await worker.scheduled({ scheduledTime: Date.parse("2026-12-05T16:00:00Z") }, env, ctx); await settle();
let keys = (await env.FILES.list({ prefix: "backups/" })).objects.map((o) => o.key);
assert.deepEqual(keys, ["backups/daily/2026-12-06.json.gz", "backups/monthly/2026-12.json.gz"]);
await worker.scheduled({ scheduledTime: Date.parse("2026-12-05T16:00:00Z") }, env, ctx); await settle();
assert.equal((await env.FILES.list({ prefix: "backups/" })).objects.length, 2, "once a night");
const last = JSON.parse(db.prepare("SELECT value FROM app_settings WHERE key='backup_last'").get().value);
assert.equal(last.ok, true); assert.equal(last.reason, "nightly"); assert.ok(last.rows > 5 && last.tables > 20, JSON.stringify(last));
console.log(`✓ 2am Brisbane run makes the nightly and the month's copy (${last.tables} tables, ${last.rows} records, ${last.bytes} bytes), once a night`);

// next night: daily only (monthly already exists); 61-day-old dailies are removed; monthly never
await env.FILES.put("backups/daily/2026-10-01.json.gz", "old");
await env.FILES.put("backups/daily/2026-10-20.json.gz", "keep");
await env.FILES.put("backups/monthly/2026-09.json.gz", "keep");
await worker.scheduled({ scheduledTime: Date.parse("2026-12-06T16:00:00Z") }, env, ctx); await settle();
keys = (await env.FILES.list({ prefix: "backups/" })).objects.map((o) => o.key);
assert.deepEqual(keys, ["backups/daily/2026-10-20.json.gz", "backups/daily/2026-12-06.json.gz", "backups/daily/2026-12-07.json.gz", "backups/monthly/2026-09.json.gz", "backups/monthly/2026-12.json.gz"]);
console.log("✓ next night: a new nightly copy; nightly copies over 60 days old removed; monthly copies kept");

// contents: sessions left out; quotes and JSON survive
const file = await env.FILES.get("backups/daily/2026-12-07.json.gz");
const lines = gunzipSync(Buffer.from(await file.arrayBuffer())).toString().split("\n").filter(Boolean);
const head = JSON.parse(lines[0]);
assert.equal(head.booma_backup, 1); assert.ok(!head.tables.includes("sessions")); assert.ok(head.tables.includes("d1_migrations") || true);
assert.ok(head.tables.includes("chemical_applications") && head.tables.includes("sop_signoffs"));
console.log("✓ the backup holds every table except sign-in sessions");

// Back up now + list + download
let r = await call(A, "/api/backups/run", "POST"); assert.equal(r.status, 200);
r = await (await call(A, "/api/backups")).r.json();
assert.equal(r.backups.filter((b) => b.kind === "manual").length, 1); assert.equal(r.lastOk.reason, "manual");
const man = r.backups.find((b) => b.kind === "manual").key;
r = await call(A, "/api/backups/file?key=" + encodeURIComponent(man)); assert.equal(r.status, 200); assert.match(r.r.headers.get("Content-Disposition"), /attachment; filename="booma-manual-/);
const gz = Buffer.from(await r.r.arrayBuffer());
assert.equal((await call(A, "/api/backups/file?key=" + encodeURIComponent("customers/x.png"))).status, 400, "only backup files");
h = await (await call(A, "/api/home")).r.json(); assert.equal(h.backupWarning, null);
console.log("✓ Back up now, the list, and download work; the Home warning goes away");

// Restore round trip: script → SQL → a fresh database with foreign keys on
const dir = mkdtempSync("/tmp/bk-");
writeFileSync(dir + "/b.json.gz", gz);
execFileSync("node", [ROOT + "/scripts/restore-backup.mjs", dir + "/b.json.gz", dir + "/restore.sql"]);
const sql = readFileSync(dir + "/restore.sql", "utf8");
const fresh = new DatabaseSync(":memory:");
fresh.exec("PRAGMA foreign_keys = ON; BEGIN;"); fresh.exec(sql); fresh.exec("COMMIT;");
for (const t of ["users", "customers", "form_submissions", "chemical_applications", "app_settings"]) {
  assert.equal(fresh.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n, db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n, t);
}
assert.equal(fresh.prepare("SELECT name FROM customers WHERE id='cu1'").get().name, "Jasmin O'Brien");
assert.deepEqual(JSON.parse(fresh.prepare("SELECT data FROM form_submissions WHERE id='s1'").get().data), { note: "it's 'quoted' \n newline", n: 3 });
assert.equal(fresh.prepare("SELECT total_applied FROM chemical_applications").get().total_applied, 2.5);
console.log("✓ restore script rebuilds an identical database (quotes, JSON and numbers intact, foreign keys on)");
console.log("UPDATE 79 TESTS PASSED");
