/*
 * Helpers for scripts/new-copy.mjs (update 69), kept separate so they can be tested without touching Cloudflare.
 */

export const SLUG = /^[a-z][a-z0-9-]{2,28}[a-z0-9]$/;
export const namesFor = (slug) => ({ worker: `pest-ops-${slug}`, db: `pest-ops-${slug}`, bucket: `pest-ops-${slug}-files`, dir: `copies/${slug}` });

/** The database ID from `wrangler d1 create` output (TOML or JSON style). */
export function parseDatabaseId(out) {
  const m = String(out).match(/database_id["'\s]*[:=]\s*["']([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})["']/i);
  return m ? m[1] : null;
}

/**
 * The new copy's wrangler.toml, made from Booma's: same code, settings and cron times, its own Worker, database and
 * file bucket, none of Booma's business details or custom domain. It lives in copies/<slug>/, so paths point back up.
 */
export function buildToml(base, { worker, db, dbId, bucket }) {
  const out = [];
  let section = "", skipBlock = false;
  for (const raw of String(base).replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#")) continue; // Booma's notes (they name Booma's database and bucket)
    const header = line.match(/^\[\[?([^\]]+)\]\]?$/);
    if (header) {
      section = header[1].trim();
      skipBlock = section === "routes" || section === "route"; // Booma's custom domain stays with Booma
      if (skipBlock) continue;
    }
    if (skipBlock) continue;
    if (!section && /^(routes|route)\s*=/.test(line)) continue;
    if (!section && /^workers_dev\s*=/.test(line)) continue;
    if (!section && /^name\s*=/.test(line)) { out.push(`name = "${worker}"`); continue; }
    if (!section && /^main\s*=/.test(line)) { out.push(`main = "../../${line.split("=")[1].trim().replace(/^"|"$/g, "").replace(/^\.\//, "")}"`); continue; }
    if (section === "assets" && /^directory\s*=/.test(line)) { out.push(`directory = "../../${line.split("=")[1].trim().replace(/^"|"$/g, "").replace(/^\.\//, "")}"`); continue; }
    if (section === "d1_databases" && /^database_name\s*=/.test(line)) { out.push(`database_name = "${db}"`); continue; }
    if (section === "d1_databases" && /^database_id\s*=/.test(line)) { out.push(`database_id = "${dbId}"`); continue; }
    if (section === "d1_databases" && /^migrations_dir\s*=/.test(line)) { out.push(`migrations_dir = "../../${line.split("=")[1].trim().replace(/^"|"$/g, "").replace(/^\.\//, "")}"`); continue; }
    if (section === "r2_buckets" && /^bucket_name\s*=/.test(line)) { out.push(`bucket_name = "${bucket}"`); continue; }
    if (section === "vars" && /^(BUSINESS_[A-Z_]+|PUBLIC_BASE_URL)\s*=/.test(line)) continue; // set in the app instead
    out.push(raw);
  }
  // workers_dev must sit before the first table; put it straight after the top-level keys.
  const firstTable = out.findIndex((l) => /^\s*\[/.test(l));
  let at = firstTable < 0 ? out.length : firstTable;
  for (let i = at - 1; i >= 0; i--) if (/^[A-Za-z_]+\s*=/.test(out[i])) { at = i + 1; break; }
  out.splice(at, 0, "workers_dev = true");
  return "# Made by scripts/new-copy.mjs – a separate copy of the app for one business.\n" + out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

const q = (v) => (v === undefined || v === null ? "NULL" : "'" + String(v).replace(/'/g, "''") + "'");

/** First data for the new copy: generic starter pack, setup checklist, the business's name, and its first admin. */
export function seedSql({ business, shortName, prefix, adminId, adminEmail, adminName, passwordHash, now = new Date().toISOString(), demo = false }) {
  const set = (k, v) => `INSERT INTO app_settings (key, value) VALUES (${q(k)}, ${q(JSON.stringify(v))}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`;
  return [
    // update 124: the demo copy looks like Booma's own app (no first-run setup steps)
    set("setup", demo ? { pack: "booma", status: "done", demo: true, createdAt: now } : { pack: "generic", status: "pending", createdAt: now }),
    set("business", { name: business, prefix, seeded: true, version: String(Date.parse(now)) }),
    set("branding", { appName: business, shortName, version: String(Date.parse(now)) }),
    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('office_suburb', '');",
    `INSERT INTO users (id, email, name, role, password_hash) VALUES (${q(adminId)}, ${q(adminEmail.toLowerCase())}, ${q(adminName)}, 'admin', ${q(passwordHash)}) ` +
      "ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = 'admin', password_hash = excluded.password_hash, active = 1;"
  ].join("\n") + "\n";
}

/** A short name for the phone icon: the business name's first word(s), 14 characters at most. */
export function shortNameFor(business) {
  const words = String(business).replace(/\b(pest|control|services?|pty|ltd|co|company)\b\.?/gi, "").trim().split(/\s+/).filter(Boolean);
  let s = "";
  for (const w of words.length ? words : String(business).split(/\s+/)) { if ((s + " " + w).trim().length > 14) break; s = (s + " " + w).trim(); }
  return s || String(business).slice(0, 14).trim();
}

/** A number prefix from the business name's initials (e.g. Coastal Termite Co → CTC). */
export const prefixFor = (business) => (String(business).match(/[A-Za-z0-9]+/g) || ["NEW"]).map((w) => w[0]).join("").toUpperCase().slice(0, 4) || "NEW";

/** Names must suit the app's own checks (Settings › Business & branding). */
export const nameOk = (s) => typeof s === "string" && s.trim().length > 1 && s.length <= 80 && !/[<>"'`\\\r\n]/.test(s);

export function randomPassword(n = 16) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

/** Update 124: the demo copy's wrangler.toml – the copy's, plus DEMO_MODE = "1" (pretend services, made-up data). */
export function demoToml(toml) {
  const lines = String(toml).split("\n").filter((l) => !/^\s*DEMO_MODE\s*=/.test(l));
  const at = lines.findIndex((l) => /^\s*\[vars\]\s*$/.test(l));
  if (at >= 0) lines.splice(at + 1, 0, 'DEMO_MODE = "1"');
  else { while (lines.length && lines[lines.length - 1] === "") lines.pop(); lines.push("", "[vars]", 'DEMO_MODE = "1"', ""); }
  return lines.join("\n").replace(/^# Made by scripts\/new-copy\.mjs – a separate copy of the app for one business\./, "# Made by scripts/new-copy.mjs --demo – the demo copy: made-up data, pretend HighLevel/Xero/Stripe, nothing is sent.");
}
