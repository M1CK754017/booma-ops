/* Per-user login: PBKDF2 password hashes, server-side sessions in D1, login rate limiting. */

import { brandText, currentBrand } from "./brand.js";
import { subBlockReason } from "./subcheck.js";
import { HttpError, escapeHtml, html, newId } from "./http.js";
import { newTotpSecret, checkTotp, otpauthUrl, sealSecret, openSecret } from "./totp.js";
import { qrSvg } from "./qr.js";

export const SESSION_COOKIE = "boomops_session";
const CHALLENGE_COOKIE = "boomops_2fa";
const TRUST_COOKIE = "boomops_trust";
const TRUST_DAYS = 30;
const CHALLENGE_MIN = 10;
const CHALLENGE_TRIES = 5;
/** Two-step sign-in is on for everyone. Emergency switch only: set TWO_FACTOR_OFF=1 (wrangler secret) to turn it off. */
const twoFactorOn = (env) => env.TWO_FACTOR_OFF !== "1";
const SESSION_DAYS = 14;
const PBKDF2_ITERATIONS = 100000; // Workers' maximum for PBKDF2
const MAX_FAILURES = 8;           // per IP or per email…
const FAILURE_WINDOW_MIN = 15;    // …within this many minutes

const enc = new TextEncoder();

function b64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
function unb64(str) {
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
}
function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

/** Returns "pbkdf2$<iterations>$<salt b64>$<hash b64>" */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, iter, salt, hash] = String(stored || "").split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !hash) return false;
  const bits = await pbkdf2(password, unb64(salt), Number(iter));
  return timingSafeEqual(b64(bits), hash);
}

async function sha256Hex(value) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

/** Looks up the logged-in user from the session cookie, or returns null. */
export async function getSessionUser(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || token.length < 20) return null;
  const sessionId = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.phone, u.role, u.licence_numbers, u.subcontractor_id, u.sub_block_expired, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND u.active = 1`
  ).bind(sessionId).first();
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
    return null;
  }
  delete row.expires_at;
  // Update 113: a subcontractor is signed out once their licence or insurance has expired (unless that's switched off for them).
  if (row.subcontractor_id && Number(row.sub_block_expired) && (await subBlockReason(env, row.id))) return null;
  delete row.sub_block_expired;
  return row;
}

async function tooManyFailures(env, ip, email) {
  const since = new Date(Date.now() - FAILURE_WINDOW_MIN * 60000).toISOString();
  const row = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN ip = ? THEN 1 ELSE 0 END) AS by_ip,
       SUM(CASE WHEN email = ? THEN 1 ELSE 0 END) AS by_email
     FROM login_attempts WHERE success = 0 AND created_at > ?`
  ).bind(ip, email, since).first();
  return (row?.by_ip || 0) >= MAX_FAILURES || (row?.by_email || 0) >= MAX_FAILURES;
}

export async function handleLogin(request, env) {
  const form = await request.formData();
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const ip = clientIp(request);

  if (await tooManyFailures(env, ip, email)) {
    return html(loginPageHtml("Too many failed attempts. Please wait 15 minutes and try again.", email), 429);
  }

  const user = email
    ? await env.DB.prepare("SELECT id, password_hash FROM users WHERE email = ? AND active = 1").bind(email).first()
    : null;
  const ok = user ? await verifyPassword(password, user.password_hash) : false;

  await env.DB.prepare("INSERT INTO login_attempts (ip, email, success) VALUES (?, ?, ?)")
    .bind(ip, email, ok ? 1 : 0).run();

  if (!ok) {
    return html(loginPageHtml("Incorrect email or password.", email), 401);
  }
  // Update 113: a subcontractor whose licence or insurance has expired can't sign in.
  const blocked = await subBlockReason(env, user.id);
  if (blocked) return html(loginPageHtml(blocked, email), 403);

  const next = safeNext(new URL(request.url).searchParams.get("next"));
  if (!twoFactorOn(env)) return startSession(request, env, user.id, next);
  const full = await env.DB.prepare("SELECT id, email, totp_secret FROM users WHERE id = ?").bind(user.id).first();
  // A phone remembered in the last 30 days skips the code.
  if (full.totp_secret && (await trustedDevice(request, env, user.id))) return startSession(request, env, user.id, next);
  return startChallenge(env, full, next);
}

async function startSession(request, env, userId, next, extraCookies = []) {
  const token = newId() + newId(); // ~32 random bytes
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, expires, (request.headers.get("User-Agent") || "").slice(0, 200))
    .run();
  const h = new Headers({ Location: next });
  h.append("Set-Cookie", `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
  for (const c of extraCookies) h.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers: h });
}

// ---------- two-step sign-in ----------

async function trustedDevice(request, env, userId) {
  const t = getCookie(request, TRUST_COOKIE);
  if (!t || t.length < 20) return false;
  const row = await env.DB.prepare("SELECT expires_at FROM trusted_devices WHERE id = ? AND user_id = ?").bind(await sha256Hex(t), userId).first();
  return Boolean(row && Date.parse(row.expires_at) > Date.now());
}

async function startChallenge(env, user, next) {
  const token = newId() + newId();
  const setup = !user.totp_secret;
  await env.DB.prepare("DELETE FROM login_challenges WHERE user_id = ? OR expires_at < ?").bind(user.id, new Date().toISOString()).run();
  await env.DB.prepare("INSERT INTO login_challenges (id, user_id, mode, pending_secret, next, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(await sha256Hex(token), user.id, setup ? "setup" : "code", setup ? await sealSecret(env, newTotpSecret()) : null, next,
      new Date(Date.now() + CHALLENGE_MIN * 60000).toISOString()).run();
  return new Response(null, { status: 302, headers: { Location: "/login/2fa", "Set-Cookie": `${CHALLENGE_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/login; Max-Age=${CHALLENGE_MIN * 60}` } });
}

async function loadChallenge(request, env) {
  const t = getCookie(request, CHALLENGE_COOKIE);
  if (!t || t.length < 20) return null;
  const id = await sha256Hex(t);
  const c = await env.DB.prepare(`SELECT c.*, u.email, u.name, u.totp_secret, u.totp_last_step FROM login_challenges c JOIN users u ON u.id = c.user_id
    WHERE c.id = ? AND u.active = 1`).bind(id).first();
  if (!c || Date.parse(c.expires_at) < Date.now() || c.attempts >= CHALLENGE_TRIES) return null;
  return c;
}

const backToLogin = (msg) => html(loginPageHtml(msg || "Your sign-in timed out. Please sign in again."), 401);

/** GET /login/2fa: the code page, or first-time setup. */
export async function twoFactorPage(request, env) {
  const c = await loadChallenge(request, env);
  if (!c) return backToLogin();
  return html(await challengePageHtml(env, c, ""));
}

/** POST /login/2fa */
export async function handleTwoFactor(request, env) {
  const c = await loadChallenge(request, env);
  if (!c) return backToLogin();
  const form = await request.formData();
  const code = String(form.get("code") || "").trim();
  const remember = form.get("remember") === "on";
  const ip = clientIp(request);
  if (await tooManyFailures(env, ip, c.email)) return backToLogin("Too many failed attempts. Please wait 15 minutes and try again.");

  if (c.mode === "codes") {
    // Backup codes were shown; finish signing in.
    await env.DB.prepare("DELETE FROM login_challenges WHERE id = ?").bind(c.id).run();
    return finish(request, env, c, remember, true);
  }

  let ok = false;
  if (c.mode === "setup") {
    const secret = await openSecret(env, c.pending_secret);
    const step = secret ? await checkTotp(secret, code) : null;
    if (step !== null) {
      ok = true;
      await env.DB.prepare("UPDATE users SET totp_secret = ?, totp_enabled_at = ?, totp_last_step = ? WHERE id = ?").bind(c.pending_secret, new Date().toISOString(), step, c.user_id).run();
      const codes = await newBackupCodes(env, c.user_id);
      await env.DB.prepare("UPDATE login_challenges SET mode = 'codes', pending_secret = NULL, expires_at = ? WHERE id = ?").bind(new Date(Date.now() + 30 * 60000).toISOString(), c.id).run();
      await env.DB.prepare("INSERT INTO login_attempts (ip, email, success) VALUES (?, ?, 1)").bind(ip, c.email).run();
      return html(backupCodesPageHtml(codes, true));
    }
  } else {
    const secret = await openSecret(env, c.totp_secret);
    const step = secret ? await checkTotp(secret, code) : null;
    if (step !== null && step > (c.totp_last_step || 0)) {
      ok = true;
      await env.DB.prepare("UPDATE users SET totp_last_step = ? WHERE id = ?").bind(step, c.user_id).run();
    } else if (/^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(code)) {
      const h = await sha256Hex("bk:" + code.toLowerCase().replace("-", ""));
      const res = await env.DB.prepare("UPDATE backup_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL").bind(new Date().toISOString(), c.user_id, h).run();
      ok = res.meta.changes === 1;
    }
  }
  await env.DB.prepare("INSERT INTO login_attempts (ip, email, success) VALUES (?, ?, ?)").bind(ip, c.email, ok ? 1 : 0).run();
  if (!ok) {
    await env.DB.prepare("UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?").bind(c.id).run();
    if (c.attempts + 1 >= CHALLENGE_TRIES) return backToLogin("Too many wrong codes. Please sign in again.");
    return html(await challengePageHtml(env, { ...c, attempts: c.attempts + 1 }, c.mode === "setup" ? "That code didn't match. Check the time on your phone is set automatically, and try the newest code." : "That code didn't work. Try the newest code in your authenticator app."), 401);
  }
  await env.DB.prepare("DELETE FROM login_challenges WHERE id = ?").bind(c.id).run();
  return finish(request, env, c, remember, false);
}

async function finish(request, env, c, remember, firstSetup) {
  const cookies = [`${CHALLENGE_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/login; Max-Age=0`];
  if (remember || firstSetup) {
    const t = newId() + newId();
    await env.DB.prepare("INSERT INTO trusted_devices (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)")
      .bind(await sha256Hex(t), c.user_id, new Date(Date.now() + TRUST_DAYS * 86400000).toISOString(), (request.headers.get("User-Agent") || "").slice(0, 200)).run();
    cookies.push(`${TRUST_COOKIE}=${t}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${TRUST_DAYS * 86400}`);
  }
  return startSession(request, env, c.user_id, c.next || "/", cookies);
}

async function newBackupCodes(env, userId) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const codes = Array.from({ length: 10 }, () => { const b = crypto.getRandomValues(new Uint8Array(8)); const s = [...b].map((x) => chars[x % chars.length]).join(""); return s.slice(0, 4) + "-" + s.slice(4); });
  await env.DB.prepare("DELETE FROM backup_codes WHERE user_id = ?").bind(userId).run();
  for (const code of codes) await env.DB.prepare("INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)").bind(userId, await sha256Hex("bk:" + code.replace("-", ""))).run();
  return codes;
}

/** Admin: clear someone's 2FA (lost phone). They set it up again at next sign-in. Also signs them out everywhere. */
export async function resetTwoFactor(env, userId) {
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ?").bind(userId),
    env.DB.prepare("DELETE FROM backup_codes WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM trusted_devices WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM login_challenges WHERE user_id = ?").bind(userId)
  ]);
}

/** Signed-in user: a fresh set of 10 backup codes (old ones stop working). */
export const regenerateBackupCodes = (env, userId) => newBackupCodes(env, userId);

export async function handleLogout(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256Hex(token)).run();
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/",
      "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
    }
  });
}

function safeNext(next) {
  // Only allow same-site relative paths, never "//evil.com".
  // Default to the Booma Operations app (update 44); "/" is the classic dashboard.
  return next && next.startsWith("/") && !next.startsWith("//") && next !== "/" ? next : "/forms/";
}

export function requireRole(user, ...roles) {
  if (!roles.includes(user.role)) throw new HttpError(403, "You don't have access to this.");
}

export function loginPageHtml(errorMessage, email = "", next = "") {
  return brandText("login.html", loginPage(errorMessage, email, next));
}
function loginPage(errorMessage, email, next) {
  const action = next ? `/login?next=${encodeURIComponent(next)}` : "/login";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#159447">
<title>Booma Pest Control — Sign in</title><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/forms/manifest.webmanifest">
<style>
  :root { --green:#159447; --green-dark:#0d7334; --bg:#f4f7f5; --text:#162033; --muted:#687386; --border:#e2e8e4; }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:var(--bg);
         font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif; color:var(--text); }
  .card { width:100%; max-width:360px; margin:20px; padding:32px 28px; background:#fff; border-radius:18px;
          border:1px solid var(--border); box-shadow:0 10px 30px rgba(18,45,29,.08); }
  .mark { object-fit:cover; width:48px; height:48px; border-radius:14px; background:var(--green); color:#fff; display:grid;
          place-items:center; font-weight:800; font-size:22px; margin-bottom:18px; }
  h1 { font-size:20px; margin:0 0 6px; } p { color:var(--muted); font-size:14px; margin:0 0 22px; }
  label { display:block; font-size:12px; font-weight:750; margin:14px 0 7px; }
  input { width:100%; padding:13px; border:1px solid #ccd5d0; border-radius:11px; font-size:16px; }
  input:focus { outline:none; border-color:var(--green); box-shadow:0 0 0 3px rgba(21,148,71,.09); }
  button { width:100%; margin-top:20px; padding:14px; border:0; border-radius:12px; background:var(--green);
           color:#fff; font-weight:750; font-size:15px; cursor:pointer; }
  button:hover { background:var(--green-dark); }
  .error { margin-top:14px; padding:10px 12px; border-radius:10px; background:#fff0f0; color:#d84545; font-size:13px; }
</style>
</head>
<body>
  <div class="card">
    <img class="mark" src="/apple-touch-icon.png" alt="Booma">
    <h1>Booma Pest Control</h1>
    <p>Sign in to the operations dashboard.</p>
    <form method="POST" action="${escapeHtml(action)}">
      <label for="email">Email</label>
      <input type="email" id="email" name="email" value="${escapeHtml(email)}" autocomplete="username" required ${email ? "" : "autofocus"}>
      <label for="password">Password</label>
      <input type="password" id="password" name="password" autocomplete="current-password" required ${email ? "autofocus" : ""}>
      <button type="submit">Sign in</button>
    </form>
    ${errorMessage ? `<div class="error">${escapeHtml(errorMessage)}</div>` : ""}
  </div>
</body>
</html>`;
}

const PAGE_CSS = `:root{--green:#159447;--green-dark:#0d7334;--bg:#f4f7f5;--text:#162033;--muted:#687386;--border:#e2e8e4}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:var(--text)}
.card{width:100%;max-width:400px;margin:20px;padding:28px 24px;background:#fff;border-radius:18px;border:1px solid var(--border);box-shadow:0 10px 30px rgba(18,45,29,.08)}
.mark{width:48px;height:48px;border-radius:14px;object-fit:cover;background:var(--green);color:#fff;display:grid;place-items:center;font-weight:800;font-size:22px;margin-bottom:16px}
h1{font-size:20px;margin:0 0 6px}p,li{color:#3b4656;font-size:14px;margin:0 0 12px}ol{padding-left:20px;margin:0 0 12px}label{display:block;font-size:12px;font-weight:750;margin:14px 0 7px}
input[type=text]{width:100%;padding:13px;border:1px solid #ccd5d0;border-radius:11px;font-size:22px;letter-spacing:.2em;text-align:center}
.chk{display:flex;gap:8px;align-items:center;font-size:14px;font-weight:600;margin-top:14px}.chk input{width:20px;height:20px}
button{width:100%;margin-top:18px;padding:14px;border:0;border-radius:12px;background:var(--green);color:#fff;font-weight:750;font-size:15px;cursor:pointer}
.error{margin-top:14px;padding:10px 12px;border-radius:10px;background:#fff0f0;color:#d84545;font-size:13px}.qr{display:flex;justify-content:center;margin:6px 0}.qr svg{width:200px;height:200px}
.secret{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;background:#f1f4f2;border-radius:8px;padding:8px;text-align:center;word-break:break-all}
.codes{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0 14px}.codes span{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:17px;background:#f1f4f2;border-radius:8px;padding:9px;text-align:center}
.muted{color:var(--muted);font-size:13px}a{color:var(--green-dark)}`;
const shell = (title, body) => brandText("shell.html", `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#159447">
<title>Booma Pest Control — ${escapeHtml(title)}</title><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/forms/manifest.webmanifest"><style>${PAGE_CSS}</style></head><body><div class="card"><img class="mark" src="/apple-touch-icon.png" alt="Booma">${body}</div></body></html>`);

async function challengePageHtml(env, c, error) {
  const codeField = `<label for="code">${c.mode === "setup" ? "6-digit code from the app" : "Code"}</label>
    <input type="text" id="code" name="code" inputmode="${c.mode === "setup" ? "numeric" : "text"}" autocomplete="one-time-code" maxlength="9" required autofocus>`;
  const remember = `<label class="chk"><input type="checkbox" name="remember" checked> Remember this phone for 30 days</label>`;
  if (c.mode === "setup") {
    const secret = await openSecret(env, c.pending_secret);
    return shell("Set up two-step sign-in", `<h1>Set up two-step sign-in</h1>
      <p>Booma now asks for a code from your phone as well as your password. This takes about a minute, once.</p>
      <ol><li>Install <strong>Google Authenticator</strong> or <strong>Microsoft Authenticator</strong> (free) on your phone.</li>
      <li>In the app, tap <strong>+</strong> and scan this code:</li></ol>
      <div class="qr">${qrSvg(otpauthUrl(secret, c.email, currentBrand().appName), { size: 200 })}</div>
      <p class="muted">Setting up on this phone, or can't scan? Choose "Enter a setup key" in the app and type:</p><div class="secret">${escapeHtml(secret.replace(/(.{4})/g, "$1 ").trim())}</div>
      <ol start="3"><li>Type the 6-digit code the app shows for <strong>Booma Operations</strong>.</li></ol>
      <form method="POST" action="/login/2fa">${codeField}<button type="submit">Turn on and continue</button></form>
      ${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}`);
  }
  return shell("Enter your code", `<h1>Enter your code</h1>
    <p>Open your authenticator app and type the 6-digit code for <strong>Booma Operations</strong>.</p>
    <form method="POST" action="/login/2fa">${codeField}${remember}<button type="submit">Sign in</button></form>
    <p class="muted" style="margin-top:14px">Lost your phone? Type one of your backup codes instead (like <code>abcd-2345</code>), or ask your admin to reset your two-step sign-in.</p>
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}<p class="muted"><a href="/login">Start again</a></p>`);
}

function backupCodesPageHtml(codes, firstSetup) {
  return shell("Your backup codes", `<h1>${firstSetup ? "Done! Now save your backup codes" : "Your new backup codes"}</h1>
    <p>If you lose your phone, each of these codes lets you sign in <strong>once</strong>. Write them down or take a screenshot and keep them somewhere safe (not just on this phone). They won't be shown again.</p>
    <div class="codes">${codes.map((c) => `<span>${escapeHtml(c)}</span>`).join("")}</div>
    ${firstSetup ? `<form method="POST" action="/login/2fa"><label class="chk"><input type="checkbox" name="saved" required> I've saved my backup codes</label><button type="submit">Continue to Booma</button></form>` : `<p><a href="/forms/">Back to Booma</a></p>`}`);
}
export { backupCodesPageHtml };
