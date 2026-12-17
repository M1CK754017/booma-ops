#!/usr/bin/env node
/*
 * Makes a separate copy of the app for a new business (update 69). Run it in the project folder on your PC:
 *
 *   node scripts/new-copy.mjs --slug coastal --business "Coastal Termite Co" --email owner@coastal.com.au --name "Sam Owner"
 *
 * Add --dry-run first to see every step without changing anything in Cloudflare.
 *
 * Update 124 – the demo copy (made-up data, pretend HighLevel/Xero/Stripe, nothing is ever sent):
 *   node scripts/new-copy.mjs --demo --slug demo --email you@example.com --name "Your Name"
 * Same steps, plus DEMO_MODE = "1" in its wrangler.toml and, at the end, the made-up data (dated to today).
 * Updating it later is the same as any copy (below); "Start the demo again" in its Demo outbox screen reloads the data.
 * It needs you signed in to Cloudflare in this folder (npx wrangler login) – the same account as Booma.
 *
 * What it does, in order (each step is printed before it runs; it stops at the first one that fails):
 *   1. creates the database   pest-ops-<slug>        (wrangler d1 create)
 *   2. creates the file store pest-ops-<slug>-files  (wrangler r2 bucket create)
 *   3. writes copies/<slug>/wrangler.toml from your wrangler.toml (own Worker, database and files; no Booma details)
 *   4. sets up the database (all migrations), then adds the starter settings and the business's first admin
 *   5. deploys the Worker pest-ops-<slug>
 *   6. gives it its own random SESSION_SECRET (never shown, never saved anywhere else)
 * Then it prints the app's address and the admin's first password. The admin signs in, and the app walks them through
 * the rest (#/setup): details and logo, HighLevel/Xero/Stripe/Square in Settings › Integrations, their own terms.
 *
 * Updating copies later: run `npm run deploy` and `npm run db:migrate` as usual for Booma, then for each copy:
 *   npx wrangler d1 migrations apply pest-ops-<slug> --remote --config copies/<slug>/wrangler.toml
 *   npx wrangler deploy --config copies/<slug>/wrangler.toml
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { SLUG, namesFor, parseDatabaseId, buildToml, seedSql, shortNameFor, prefixFor, nameOk, randomPassword, demoToml } from "./new-copy-lib.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const { hashPassword } = await import("../src/lib/auth.js");

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
  return acc;
}, []));
const dry = Boolean(args["dry-run"]);
const demo = Boolean(args.demo); // update 124
if (demo && !args.business) args.business = "Booma Pest Control (Demo)";
if (demo && !args.prefix) args.prefix = "BPC";
const fail = (msg) => { console.error("\n✗ " + msg); process.exit(1); };

const slug = String(args.slug || "").toLowerCase();
if (!SLUG.test(slug)) fail('--slug: 4 to 30 lower-case letters, numbers or dashes, starting with a letter (e.g. --slug coastal).');
if (!nameOk(args.business)) fail('--business: the business name, in quotes (no quote marks, backslashes or < > inside it).');
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(args.email || ""))) fail("--email: the email address the business's admin signs in with.");
if (!nameOk(args.name)) fail('--name: the admin\'s full name, in quotes.');
if (!existsSync("wrangler.toml")) fail("Run this in the project folder (where wrangler.toml is).");

const n = namesFor(slug);
if (existsSync(n.dir + "/wrangler.toml") && !args.again) fail(`${n.dir}/wrangler.toml already exists – this copy was made before. Add --again only if the first try stopped part-way.`);
const business = String(args.business).trim(), shortName = args.short ? String(args.short) : shortNameFor(business);
const prefix = String(args.prefix || prefixFor(business)).toUpperCase();
if (!/^[A-Z0-9]{1,6}$/.test(prefix)) fail("--prefix: letters and numbers only, 1 to 6 (e.g. CTC).");

function run(title, cmd, opts = {}) {
  console.log(`\n▸ ${title}\n  ${cmd}`);
  if (dry) return { ok: true, out: opts.dryOut || "" };
  const r = spawnSync(cmd, { shell: true, encoding: "utf8", input: opts.input, stdio: [opts.input ? "pipe" : "inherit", "pipe", "pipe"] });
  const out = (r.stdout || "") + (r.stderr || "");
  if (!opts.quiet) process.stdout.write(out.split("\n").map((l) => "  " + l).join("\n") + "\n");
  if (r.status !== 0 && !opts.allowFail) fail(`${title} didn't work (see above). Nothing after this step was done.`);
  return { ok: r.status === 0, out };
}

console.log(`New copy for ${business}${dry ? "  (dry run – nothing will be changed)" : ""}
  Worker ${n.worker} · database ${n.db} · files ${n.bucket}
  App name "${business}", short name "${shortName}", numbers ${prefix}-J…, ${prefix}-INV…
  First admin: ${args.name} <${String(args.email).toLowerCase()}>`);

// 1–2. database and file store
const created = run("Create the database", `npx wrangler d1 create ${n.db}`, { dryOut: 'database_id = "00000000-0000-4000-8000-000000000000"', allowFail: Boolean(args.again) });
let dbId = parseDatabaseId(created.out);
if (!dbId && args.again && existsSync(n.dir + "/wrangler.toml")) dbId = parseDatabaseId(readFileSync(n.dir + "/wrangler.toml", "utf8"));
if (!dbId) fail("Couldn't read the new database's ID from wrangler's answer above.");
run("Create the file store", `npx wrangler r2 bucket create ${n.bucket}`, { allowFail: Boolean(args.again) });

// 3. its wrangler.toml
let toml = buildToml(readFileSync("wrangler.toml", "utf8"), { worker: n.worker, db: n.db, dbId, bucket: n.bucket });
if (demo) toml = demoToml(toml);
console.log(`\n▸ Write ${n.dir}/wrangler.toml`);
if (!dry) { mkdirSync(n.dir, { recursive: true }); writeFileSync(n.dir + "/wrangler.toml", toml); } else console.log(toml.split("\n").map((l) => "  | " + l).join("\n"));
const cfg = `--config ${n.dir}/wrangler.toml`;

// 4. database: migrations, then starter settings + first admin
run("Set up the database (all migrations)", `npx wrangler d1 migrations apply ${n.db} --remote ${cfg}`, { input: "y\n" });
const password = randomPassword();
const seed = seedSql({ business, shortName, prefix, adminId: "usr_" + webcrypto.randomUUID().replace(/-/g, "").slice(0, 16),
  adminEmail: String(args.email), adminName: String(args.name), passwordHash: await hashPassword(password), demo });
const seedFile = `${n.dir}/.seed.tmp.sql`;
if (!dry) writeFileSync(seedFile, seed);
try { run("Add the starter settings and the first admin", `npx wrangler d1 execute ${n.db} --remote ${cfg} --file=${seedFile}`, { input: "y\n" }); }
finally { if (!dry && existsSync(seedFile)) unlinkSync(seedFile); }

// 5–6. deploy, then its own session secret
const dep = run("Deploy the app", `npx wrangler deploy ${cfg}`, { dryOut: `https://${n.worker}.example.workers.dev` });
const secret = Buffer.from(webcrypto.getRandomValues(new Uint8Array(48))).toString("base64url");
run("Give it its own SESSION_SECRET", `npx wrangler secret put SESSION_SECRET ${cfg}`, { input: secret + "\n", quiet: true });

const url = (dep.out.match(/https:\/\/[^\s]+\.workers\.dev/) || [`https://${n.worker}.<your-subdomain>.workers.dev`])[0];

// 7. (demo only) the made-up data, dated to today, with links pointing at the demo's address
if (demo) {
  const { restoreStatements, loadSeed } = await import("../src/demo/seed.js");
  const origin = String(args.origin || (dry ? "https://demo.example" : url)).replace(/\/+$/, "");
  const file = `${n.dir}/.demo-data.tmp.sql`;
  if (!dry) writeFileSync(file, ["PRAGMA defer_foreign_keys = ON;", ...restoreStatements(await loadSeed(), { origin }).map((x) => x + ";")].join("\n") + "\n");
  try { run("Load the made-up demo data", `npx wrangler d1 execute ${n.db} --remote ${cfg} --file=${file}`, { input: "y\n" }); }
  finally { if (!dry && existsSync(file)) unlinkSync(file); }
}
console.log(`
✓ ${dry ? "Dry run finished – nothing was changed." : "Done."}

  App:       ${url}/forms/
  Sign in:   ${String(args.email).toLowerCase()}
  Password:  ${dry ? "(made on the real run)" : password}

${demo ? `  This is the DEMO copy: made-up data, pretend HighLevel/Xero/Stripe, every text and email goes to its Demo outbox.
  Sign in, then add a login for each person in Settings › Users. "Start the demo again" is at the bottom of the Demo outbox.
  To use your own address (e.g. demo.yourdomain.com): Cloudflare › Workers & Pages › ${n.worker} › Settings › Domains & Routes › Add › Custom domain.
` : `  Give the owner these by phone or in person (not in the same email). After signing in they'll be asked to set up
  two-step sign-in, and Home shows "Setup steps left" – the checklist walks them through the rest.
  Their HighLevel sub-account (from your snapshot) is connected in Settings › Business › Integrations.
`}  Keep ${n.dir}/wrangler.toml – it's how you update this copy later (see the top of this script).
`);
