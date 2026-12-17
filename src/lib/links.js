/*
 * Short customer links: /r/K7QX2MPA (reports) and /q/K7QX2MPA (quotes).
 * 8 random characters from 32 letters and digits with no look-alikes (0/O, 1/I): about 1.1 trillion
 * possibilities, plus a limit of 30 wrong codes per visitor per hour. Links last 180 days and can be
 * turned off. Older long links (signed tokens) keep working until they expire or are turned off.
 */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 characters (no 0, 1, I, O)
const LINK_DAYS = 180;
const MAX_MISSES_PER_HOUR = 30;
export const SHORT_CODE = /^[2-9A-HJ-NP-Z]{8}$/;

/** Customer links use PUBLIC_BASE_URL (e.g. https://app.boomapests.com.au) when set, else the address Booma was opened at. */
export const publicOrigin = (env, origin) => String(env.PUBLIC_BASE_URL || origin).replace(/\/+$/, "");

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = "";
  for (const b of bytes) out += ALPHABET[b & 31]; // 256 is a multiple of 32, so every character is equally likely
  return out;
}

/** The current short code for a report or quote, creating one if needed. */
export async function shortCode(env, kind, targetId) {
  const now = new Date().toISOString();
  const soon = new Date(Date.now() + 30 * 864e5).toISOString(); // reuse unless it expires within 30 days
  const existing = await env.DB.prepare(
    "SELECT code FROM short_links WHERE kind = ? AND target_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1"
  ).bind(kind, targetId, soon).first();
  if (existing) return existing.code;
  const expires = new Date(Date.now() + LINK_DAYS * 864e5).toISOString();
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try {
      await env.DB.prepare("INSERT INTO short_links (code, kind, target_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").bind(code, kind, targetId, now, expires).run();
      return code;
    } catch (err) { if (!/UNIQUE|PRIMARY/i.test(String(err?.message))) throw err; }
  }
  throw new Error("Couldn't create a short link. Please try again.");
}

const visitor = (request) => (request && (request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For"))) || "unknown";

/** Too many wrong codes from this visitor this hour? */
export async function tooManyMisses(env, request) {
  const r = await env.DB.prepare("SELECT n FROM link_misses WHERE ip = ? AND hour = ?").bind(visitor(request), new Date().toISOString().slice(0, 13)).first();
  return !!r && r.n >= MAX_MISSES_PER_HOUR;
}

export async function recordMiss(env, request) {
  const hour = new Date().toISOString().slice(0, 13);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO link_misses (ip, hour, n) VALUES (?, ?, 1) ON CONFLICT(ip, hour) DO UPDATE SET n = n + 1").bind(visitor(request), hour),
    env.DB.prepare("DELETE FROM link_misses WHERE hour < ?").bind(new Date(Date.now() - 2 * 3600e3).toISOString().slice(0, 13))
  ]);
}

/** The report or quote id for a short code, or null. Counts opens and wrong guesses. */
export async function resolveShort(env, kind, code, request, { count = true } = {}) {
  const row = await env.DB.prepare("SELECT * FROM short_links WHERE code = ? AND kind = ?").bind(code, kind).first();
  if (!row || row.revoked_at || row.expires_at < new Date().toISOString()) {
    if (!row) await recordMiss(env, request);
    return null;
  }
  if (count) await env.DB.prepare("UPDATE short_links SET opens = opens + 1, last_opened = ? WHERE code = ?").bind(new Date().toISOString(), code).run();
  return row.target_id;
}

/** Old long links: refused if the link was turned off after they were issued. */
export async function longLinkRevoked(env, kind, targetId, expMs) {
  const r = await env.DB.prepare("SELECT revoked_at FROM link_revocations WHERE kind = ? AND target_id = ?").bind(kind, targetId).first();
  if (!r) return false;
  const issued = Number(expMs) - LINK_DAYS * 864e5;
  return issued < Date.parse(r.revoked_at);
}

/** Turn off every customer link for a report or quote. A new link is made next time it's sent. */
export async function revokeLinks(env, kind, targetId) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE short_links SET revoked_at = ? WHERE kind = ? AND target_id = ? AND revoked_at IS NULL").bind(now, kind, targetId),
    env.DB.prepare("INSERT INTO link_revocations (kind, target_id, revoked_at) VALUES (?, ?, ?) ON CONFLICT(kind, target_id) DO UPDATE SET revoked_at = excluded.revoked_at").bind(kind, targetId, now)
  ]);
}

export async function linkStats(env, kind, targetId) {
  return env.DB.prepare(
    "SELECT code, created_at, expires_at, opens, last_opened FROM short_links WHERE kind = ? AND target_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1"
  ).bind(kind, targetId, new Date().toISOString()).first();
}
