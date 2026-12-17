#!/usr/bin/env node
/*
 * Creates a user (or resets a password) by printing a SQL statement and, with --apply,
 * running it against D1 through wrangler.
 *
 *   node scripts/create-user.mjs --email you@boomapests.com.au --name "Michael Johnson" \
 *     --role admin --licence "PMT…, QBCC…" --phone 0490… [--apply] [--local]
 *
 * You'll be prompted for the password (it's never passed on the command line).
 * Works in PowerShell, Command Prompt and Mac/Linux terminals. Type the command on one line on Windows.
 */
import { execSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { createInterface } from "node:readline";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const { hashPassword } = await import("../src/lib/auth.js");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
    return acc;
  }, [])
);

if (!args.email || !args.name) {
  console.error('Usage: node scripts/create-user.mjs --email you@example.com --name "Full Name" [--role admin|technician|office] [--licence "..."] [--phone "..."] [--apply] [--local]');
  process.exit(1);
}

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(question, (a) => { rl.close(); res(a); }));
}

const password = args.password || (await ask("Password (min 10 characters): "));
if (String(password).length < 10) {
  console.error("Password must be at least 10 characters.");
  process.exit(1);
}

const q = (v) => (v === undefined || v === true ? "NULL" : "'" + String(v).replace(/'/g, "''") + "'");
const id = "usr_" + webcrypto.randomUUID().replace(/-/g, "").slice(0, 16);
const hash = await hashPassword(password);
const role = ["admin", "technician", "office"].includes(args.role) ? args.role : "technician";

const sql =
  `INSERT INTO users (id, email, name, phone, role, licence_numbers, password_hash) VALUES ` +
  `(${q(id)}, ${q(String(args.email).toLowerCase())}, ${q(args.name)}, ${q(args.phone)}, ${q(role)}, ${q(args.licence)}, ${q(hash)}) ` +
  `ON CONFLICT(email) DO UPDATE SET name=excluded.name, phone=COALESCE(excluded.phone, users.phone), role=excluded.role, ` +
  `licence_numbers=COALESCE(excluded.licence_numbers, users.licence_numbers), password_hash=excluded.password_hash, active=1;`;

// The SQL goes into a temporary file so no shell (PowerShell, cmd, bash) can mangle the
// password hash's "$" signs or the quotes. The file is deleted straight afterwards.
const sqlFile = ".create-user.tmp.sql";
writeFileSync(sqlFile, sql + "\n");
const command = `npx wrangler d1 execute booma-ops ${args.local ? "--local" : "--remote"} --file=${sqlFile}`;

if (!args.apply) {
  console.log("\nSQL written to " + sqlFile + ". Run this, then delete the file:\n");
  console.log(command);
} else {
  try {
    // shell: true lets this find npx on Windows (npx.cmd) as well as Mac/Linux.
    execSync(command, { stdio: "inherit", shell: true });
    console.log(`\nUser ${args.email} saved.`);
  } catch (err) {
    console.error("\nCouldn't save the user. Check the message above (are you logged in? run: npx wrangler whoami)");
    process.exitCode = 1;
  } finally {
    try { unlinkSync(sqlFile); } catch { /* already gone */ }
  }
}
