/*
 * Update 124: the demo's made-up data, and "Start the demo again".
 *
 * seed-data.js is made by scripts/demo/build-seed.mjs: the app itself is run with the pretend services and fed
 * made-up customers, jobs, reports, invoices and so on, then every table is saved. Dates in it are moved forward
 * so "today" in the data is always today: past jobs stay in the past, booked jobs stay ahead.
 *
 * Starting again keeps everyone's logins (users, sessions, sign-in codes) and the app's settings (business name,
 * branding, …); everything else is wiped and the made-up data is put back.
 */
/** The made-up data (about 2 MB), only loaded when it's needed – the real app never loads it. */
export async function loadSeed() { return (await import("./seed-data.js")).default; }

// Kept as they are when the demo starts again.
const KEEP = new Set(["users", "sessions", "trusted_devices", "login_attempts", "login_challenges", "backup_codes", "app_settings", "d1_migrations", "sqlite_sequence", "_cf_KV", "_cf_METADATA"]);
const DAY = 864e5;
const LONG = 30000; // characters of one value per statement

/** Today's date in Brisbane, as YYYY-MM-DD. */
export const brisbaneToday = (at = Date.now()) => new Date(at + 10 * 3600e3).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY);

const DATE_RE = /\b(20[2-3]\d)-(0[1-9]|1[0-2])-([0-2]\d|3[01])/g;
const EPOCH_RE = /\b1[7-9]\d{11}\b/g; // millisecond times (the pretend HighLevel keeps some)

/** Moves every date (and millisecond time) in a value by `days` days. */
export function shiftValue(v, days, { epochs = false } = {}) {
  if (!days || typeof v !== "string") return v;
  let out = v.replace(DATE_RE, (d) => new Date(Date.parse(d + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10));
  if (epochs) out = out.replace(EPOCH_RE, (n) => String(Number(n) + days * DAY));
  return out;
}

const lit = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "bigint") return String(v);
  if (typeof v === "boolean") return v ? "1" : "0";
  if (v && typeof v === "object" && v.$hex) return "X'" + v.$hex + "'";
  return "'" + String(v).replace(/'/g, "''") + "'";
};

/**
 * The SQL that puts the made-up data in place, with its dates moved to `today`.
 * origin = the demo's address, for links.
 */
export function restoreStatements(seed, { today = brisbaneToday(), origin = "" } = {}) {
  if (!seed || !seed.tables) throw new Error("The demo's made-up data hasn't been built (run: node scripts/demo/build-seed.mjs).");
  const days = daysBetween(seed.baseDate, today);
  // links in the data (pay links, report links in texts) point at the demo's own address
  const from = seed.origin || "https://demo.invalid", to = String(origin || "").replace(/\/+$/, "");
  const fix = (v, opts) => { const x = shiftValue(v, days, opts); return typeof x === "string" && x.includes(from) ? x.split(from).join(to) : x; };
  const order = seed.order || Object.keys(seed.tables);
  const out = [];
  // Wipe first (also on a brand-new database: the starter rows its migrations added are in the data too).
  for (const t of [...order].reverse()) {
    if (t === "users") out.push("DELETE FROM users WHERE id LIKE 'demo\\_u\\_%' ESCAPE '\\'");
    else if (!KEEP.has(t)) out.push(`DELETE FROM "${t}"`);
  }
  for (const t of order) {
    const tab = seed.tables[t];
    if (!tab || !tab.rows.length || (KEEP.has(t) && t !== "users" && t !== "app_settings")) continue;
    const verb = t === "app_settings" || t === "users" ? "INSERT OR IGNORE" : "INSERT";
    const head = `${verb} INTO "${t}" (${tab.cols.map((c) => `"${c}"`).join(", ")}) VALUES `;
    let chunk = [], size = head.length;
    const later = []; // long values go in afterwards, a piece at a time (D1 takes at most 100 KB per statement)
    const flush = () => { if (chunk.length) out.push(head + chunk.join(",\n")); chunk = []; size = head.length; out.push(...later.splice(0)); };
    const pk = tab.pk && tab.pk.length ? tab.pk : [tab.cols[0]];
    for (const raw of tab.rows) {
      const row = raw.map((v) => fix(v, { epochs: t === "demo_state" }));
      row.forEach((v, i) => {
        if (typeof v !== "string" || v.length <= LONG) return;
        const where = pk.map((c) => `"${c}" = ${lit(row[tab.cols.indexOf(c)])}`).join(" AND ");
        for (let at = LONG; at < v.length; at += LONG) later.push(`UPDATE "${t}" SET "${tab.cols[i]}" = "${tab.cols[i]}" || ${lit(v.slice(at, at + LONG))} WHERE ${where}`);
        row[i] = v.slice(0, LONG);
      });
      const one = "(" + row.map(lit).join(", ") + ")";
      if (size + one.length > 90000 || chunk.length >= 400) flush();
      chunk.push(one); size += one.length + 2;
    }
    flush();
  }
  return out;
}

/** "Start the demo again": wipes the demo's work and puts the made-up data back. Logins and settings stay. */
export async function restoreDemo(env, { keepUserId } = {}) {
  const sql = restoreStatements(await loadSeed(), { today: brisbaneToday(), origin: env.PUBLIC_BASE_URL || env.REQUEST_ORIGIN || "" });
  // One batch = one transaction: if anything fails, nothing changes.
  await env.DB.batch(["PRAGMA defer_foreign_keys = ON", ...sql].map((s) => env.DB.prepare(s)));
  // Photos, PDFs and uploads made while people looked around (the made-up data has none of its own).
  // The uploaded logo/icon (branding/) and backups stay.
  let removed = 0;
  if (env.FILES) {
    try {
      let cursor;
      for (let i = 0; i < 20; i++) {
        const l = await env.FILES.list({ limit: 1000, ...(cursor ? { cursor } : {}) });
        const gone = l.objects.map((o) => o.key).filter((k) => !k.startsWith("branding/") && !k.startsWith("backups/"));
        if (gone.length) { await env.FILES.delete(gone); removed += gone.length; }
        if (!l.truncated) break;
        cursor = l.cursor;
      }
    } catch (err) { console.error("Demo restart: files not all removed", err); }
  }
  return { statements: sql.length, today: brisbaneToday(), keptUser: keepUserId || null, filesRemoved: removed };
}
