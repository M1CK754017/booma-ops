// npm test – runs every API test (the *-test.mjs files) one after another and lists any that fail.
// Browser tests (ui-*.mjs) need the local server (node tests/server.mjs) and Playwright; run those one at a time.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const dir = fileURLToPath(new URL(".", import.meta.url));
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const files = readdirSync(dir).filter((f) => f.endsWith("-test.mjs") && f !== "ui-test.mjs" && (!only || only.test(f))).sort();
const failed = []; const t0 = Date.now();
for (const f of files) {
  const r = spawnSync(process.execPath, ["--no-warnings", f], { cwd: dir, encoding: "utf8", timeout: 180000 });
  if (r.status === 0) { process.stdout.write("."); continue; }
  failed.push(f); process.stdout.write("F");
  console.log("\n--- " + f + " failed:\n" + String((r.stdout || "") + (r.stderr || "")).trim().split("\n").slice(-8).join("\n"));
}
console.log(`\n${files.length - failed.length}/${files.length} test files passed in ${Math.round((Date.now() - t0) / 1000)}s` + (failed.length ? "\nFailed: " + failed.join(", ") : ""));
process.exit(failed.length ? 1 : 0);
