/*
 * Nightly database backups (update 79). The pest regulation asks for records to be kept tamper-evident and readily
 * retrievable for 5 years (Medicines and Poisons (Pest Management Activities) Regulation 2021, s 62). Cloudflare's own
 * D1 restore only reaches back a short time, so every night Booma copies every table into the R2 bucket:
 *   backups/daily/YYYY-MM-DD.json.gz    – kept 60 days (older ones deleted here)
 *   backups/monthly/YYYY-MM.json.gz     – the first backup of each month, never deleted by Booma
 * Lock the monthly folder in Cloudflare (R2 bucket lock, see HANDOVER) so nobody – including Booma – can delete or
 * change those copies. Photos, signatures and PDFs are already files in R2 and aren't copied.
 *
 * File format (gzip of JSON lines): first line {"booma_backup":1, "createdAt", "tables":[…], "schema":[sql…]},
 * then one line per batch of rows: {"t":"table","rows":[{…},…]}. scripts/restore-backup.mjs turns it into SQL.
 * The sessions table (sign-in tokens) is left out.
 */
import { nowIso } from "./http.js";

const SKIP = new Set(["sessions", "_cf_KV", "sqlite_sequence"]); // d1_migrations is kept so a restored copy knows which migrations it has
const PAGE = 1000;
const DAILY_DAYS = 60;

const brisbaneDate = (d = new Date()) => new Date(d.getTime() + 10 * 3600e3).toISOString().slice(0, 10);

async function gzip(lines) {
  const stream = new Blob(lines).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function sha256Hex(buf) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Make a backup now. Returns a summary (also saved as app_settings 'backup_last'). */
export async function runBackup(env, { reason = "nightly", now = new Date() } = {}) {
  const started = Date.now();
  const summary = { at: nowIso(), day: brisbaneDate(now), reason, ok: false };
  try {
    const { results: tables } = await env.DB.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all();
    const { results: indexes } = await env.DB.prepare("SELECT sql, tbl_name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name").all();
    const keep = tables.filter((t) => !SKIP.has(t.name));
    const lines = [];
    const counts = {};
    for (const t of keep) {
      counts[t.name] = 0;
      for (let offset = 0; ; offset += PAGE) {
        const { results } = await env.DB.prepare(`SELECT * FROM "${t.name.replace(/"/g, '""')}" LIMIT ${PAGE} OFFSET ${offset}`).all();
        if (results.length) lines.push(JSON.stringify({ t: t.name, rows: results }) + "\n");
        counts[t.name] += results.length;
        if (results.length < PAGE) break;
      }
    }
    const head = JSON.stringify({ booma_backup: 1, createdAt: summary.at, tables: keep.map((t) => t.name), counts, schema: keep.map((t) => t.sql).concat(indexes.filter((i) => !SKIP.has(i.tbl_name)).map((i) => i.sql)) }) + "\n";
    const body = await gzip([head, ...lines]);
    const date = brisbaneDate(now), month = date.slice(0, 7);
    const meta = { httpMetadata: { contentType: "application/gzip" }, customMetadata: { rows: String(Object.values(counts).reduce((a, b) => a + b, 0)), sha256: await sha256Hex(body) } };
    const key = (reason === "manual" ? `backups/manual/${date}-${Date.now()}` : `backups/daily/${date}`) + ".json.gz";
    await env.FILES.put(key, body, meta);
    // The first backup each month is also kept as the monthly copy (never deleted by Booma).
    const monthlyKey = `backups/monthly/${month}.json.gz`;
    let monthly = null;
    if (!(await listKeys(env, monthlyKey)).length) { await env.FILES.put(monthlyKey, body, meta); monthly = monthlyKey; }
    const removed = reason === "nightly" ? await pruneDaily(env, now) : 0;
    Object.assign(summary, { ok: true, key, monthly, bytes: body.length, tables: keep.length, rows: Number(meta.customMetadata.rows), sha256: meta.customMetadata.sha256, removed, ms: Date.now() - started });
  } catch (err) {
    summary.error = String(err && err.message || err).slice(0, 300);
  }
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('backup_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(summary)).run().catch(() => {});
  if (summary.ok) await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('backup_last_ok', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(summary)).run().catch(() => {});
  return summary;
}

async function listKeys(env, prefix) {
  const out = [];
  let cursor;
  do {
    const r = await env.FILES.list({ prefix, cursor, limit: 1000 });
    out.push(...r.objects);
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out;
}

/** Delete daily backups older than 60 days (monthly ones are never deleted here). A locked file that refuses is left. */
async function pruneDaily(env, now) {
  const cutoff = brisbaneDate(new Date(now.getTime() - DAILY_DAYS * 864e5));
  const old = (await listKeys(env, "backups/daily/")).filter((o) => o.key.slice(14, 24) < cutoff).map((o) => o.key);
  let n = 0;
  for (const k of old) { try { await env.FILES.delete(k); n++; } catch { /* locked */ } }
  return n;
}

/** The backups that exist, newest first. */
export async function listBackups(env) {
  const all = await listKeys(env, "backups/");
  return all.map((o) => ({ key: o.key, kind: o.key.split("/")[1], size: o.size, uploaded: o.uploaded instanceof Date ? o.uploaded.toISOString() : o.uploaded }))
    .sort((a, b) => (b.uploaded || "").localeCompare(a.uploaded || "") || b.key.localeCompare(a.key));
}

/** Is it time for tonight's backup? 2am Brisbane, once a day (the hourly cron calls this every hour). */
export async function backupDue(env, now = new Date()) {
  if (new Date(now.getTime() + 10 * 3600e3).getUTCHours() !== 2) return false;
  const last = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'backup_last'").first().catch(() => null);
  try { const l = JSON.parse(last?.value || "{}"); return !(l.reason === "nightly" && (l.day || (l.at && brisbaneDate(new Date(l.at)))) === brisbaneDate(now)); } catch { return true; }
}
