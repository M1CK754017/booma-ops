#!/usr/bin/env node
/*
 * Update 79: turn a Booma backup (backups/…/*.json.gz, downloaded from Settings › Business › Backups or from the
 * R2 bucket) into an SQL file that rebuilds the database.
 *
 *   node scripts/restore-backup.mjs booma-daily-2026-12-06.json.gz restore.sql
 *
 * Then load it into a NEW, empty D1 database (never over the live one):
 *   npx wrangler d1 create booma-ops-restore
 *   npx wrangler d1 execute booma-ops-restore --remote --file restore.sql
 * Check it, then point wrangler.toml's database_id at it (or copy what you need across). Sign-in sessions aren't in
 * backups, so everyone signs in again.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const [, , input, output = "restore.sql"] = process.argv;
if (!input) { console.error("Usage: node scripts/restore-backup.mjs <backup.json.gz> [restore.sql]"); process.exit(1); }
const lines = gunzipSync(readFileSync(input)).toString("utf8").split("\n").filter(Boolean);
const head = JSON.parse(lines[0]);
if (head.booma_backup !== 1) { console.error("That doesn't look like a Booma backup."); process.exit(1); }
const q = (v) => v === null || v === undefined ? "NULL" : typeof v === "number" ? (Number.isFinite(v) ? String(v) : "NULL")
  : typeof v === "boolean" ? (v ? "1" : "0") : "'" + String(typeof v === "object" ? JSON.stringify(v) : v).replace(/'/g, "''") + "'";
const id = (n) => '"' + n.replace(/"/g, '""') + '"';
const out = ["-- Booma backup made " + head.createdAt, "PRAGMA defer_foreign_keys = ON;"];
for (const sql of head.schema) out.push(sql.replace(/^CREATE (TABLE|INDEX|UNIQUE INDEX) /i, (m) => m + "IF NOT EXISTS ") + ";");
let rows = 0;
for (const line of lines.slice(1)) {
  const { t, rows: rs } = JSON.parse(line);
  for (let i = 0; i < rs.length; i += 50) {
    const chunk = rs.slice(i, i + 50), cols = Object.keys(chunk[0]);
    out.push(`INSERT INTO ${id(t)} (${cols.map(id).join(", ")}) VALUES\n` + chunk.map((r) => "(" + cols.map((c) => q(r[c])).join(", ") + ")").join(",\n") + ";");
    rows += chunk.length;
  }
}
writeFileSync(output, out.join("\n") + "\n");
console.log(`Wrote ${output}: ${head.tables.length} tables, ${rows} rows (backup made ${head.createdAt}).`);
