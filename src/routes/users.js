// Settings → Users: admins add staff, change roles, reset passwords and turn accounts off.
import { HttpError, json, readJson, newId } from "../lib/http.js";
import { hashPassword, requireRole, resetTwoFactor, regenerateBackupCodes } from "../lib/auth.js";
import { listUsers } from "./schedule.js";
import { linkStaff } from "./jobsheets.js";
import { subProblems } from "../lib/subcheck.js";

const ROLES = ["technician", "office", "admin"];
const text = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function checkPassword(p) {
  if (typeof p !== "string" || p.length < 10) throw new HttpError(400, "The password needs at least 10 characters.");
  if (p.length > 200) throw new HttpError(400, "That password is too long.");
}

function fields(b) {
  const name = text(b.name, 100), email = text(b.email, 150).toLowerCase();
  if (!name) throw new HttpError(400, "Enter their name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address. It's what they sign in with.");
  const role = ROLES.includes(b.role) ? b.role : null;
  if (!role) throw new HttpError(400, "Choose a role.");
  // Update 113: a subcontractor's login – always a technician login, linked to their company in HR.
  const subcontractorId = "subcontractorId" in b ? text(b.subcontractorId, 60) || null : undefined;
  if (subcontractorId && role !== "technician") throw new HttpError(400, "A subcontractor signs in as a technician. Choose Technician as the role.");
  return { name, email, role, phone: text(b.phone, 30) || null, licence: text(b.licence, 200) || null, ghlUserId: "ghlUserId" in b ? text(b.ghlUserId, 60) || null : undefined,
    subcontractorId, subBlock: "subBlockExpired" in b ? (b.subBlockExpired === false ? 0 : 1) : undefined };
}

// Update 113: link (or unlink) the login to a subcontractor. Their licence number comes from the company record when none was typed.
async function saveSub(env, id, f) {
  if (f.subcontractorId !== undefined) {
    let sub = null;
    if (f.subcontractorId) {
      sub = await env.DB.prepare("SELECT id, pest_licence FROM subcontractors WHERE id = ?").bind(f.subcontractorId).first();
      if (!sub) throw new HttpError(400, "That subcontractor isn't in Settings › Subcontractors.");
    }
    await env.DB.prepare("UPDATE users SET subcontractor_id = ? WHERE id = ?").bind(sub ? sub.id : null, id).run();
    if (sub && sub.pest_licence && !f.licence) await env.DB.prepare("UPDATE users SET licence_numbers = ? WHERE id = ? AND (licence_numbers IS NULL OR licence_numbers = '')").bind(sub.pest_licence, id).run();
  }
  if (f.subBlock !== undefined) await env.DB.prepare("UPDATE users SET sub_block_expired = ? WHERE id = ?").bind(f.subBlock, id).run();
}

async function activeAdmins(env, exceptId) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?").bind(exceptId).first();
  return r.n;
}

async function loadUser(env, id) {
  const u = await env.DB.prepare("SELECT id, email, name, phone, role, licence_numbers, active, created_at, subcontractor_id, sub_block_expired FROM users WHERE id = ?").bind(id).first();
  if (!u) throw new HttpError(404, "User not found.");
  return u;
}

export function registerUserRoutes(router) {
  router.get("/api/users", async ({ env, user }) => {
    requireRole(user, "admin");
    const ghlUsers = await listUsers(env); // HighLevel team members, to link each Booma user to their jobs
    if (ghlUsers) await linkStaff(env, ghlUsers);
    const { results } = await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.phone, u.role, u.licence_numbers, u.active, u.created_at, u.totp_enabled_at, u.ghl_user_id, u.subcontractor_id, u.sub_block_expired,
              (SELECT name FROM subcontractors x WHERE x.id = u.subcontractor_id) AS subcontractor_name,
              (SELECT COUNT(*) FROM backup_codes b WHERE b.user_id = u.id AND b.used_at IS NULL) AS backup_left,
              (SELECT MAX(a.created_at) FROM login_attempts a WHERE a.email = u.email AND a.success = 1) AS last_sign_in,
              (SELECT COUNT(*) FROM form_submissions s WHERE s.technician_id = u.id AND s.status = 'submitted') AS reports
       FROM users u ORDER BY u.active DESC, u.name COLLATE NOCASE`
    ).all();
    const subs = (await env.DB.prepare("SELECT id, name, contact_name, pest_licence FROM subcontractors ORDER BY name COLLATE NOCASE").all().catch(() => ({ results: [] }))).results;
    const users = [];
    for (const u of results) users.push(u.subcontractor_id ? { ...u, subProblems: await subProblems(env, { subcontractorId: u.subcontractor_id, userId: u.id }) } : u);
    return json({ success: true, users, me: user.id, ghlUsers: (ghlUsers || []).map((g) => ({ id: g.id, name: g.name })), subcontractors: subs });
  });

  // Update 113: subcontractors' expired or expiring licences and insurance, by their HighLevel team member – for a warning when booking them.
  router.get("/api/users/tech-checks", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare("SELECT id, name, ghl_user_id, subcontractor_id, sub_block_expired FROM users WHERE active = 1 AND subcontractor_id IS NOT NULL").all();
    const out = [];
    for (const u of results) {
      const p = await subProblems(env, { subcontractorId: u.subcontractor_id, userId: u.id });
      if (p.expired.length || p.soon.length) out.push({ userId: u.id, ghlUserId: u.ghl_user_id, name: u.name, blocked: Boolean(Number(u.sub_block_expired) && p.expired.length), ...p });
    }
    return json({ success: true, checks: out });
  });

  router.post("/api/users", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), f = fields(b);
    checkPassword(b.password);
    if (await env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(f.email).first()) throw new HttpError(409, "Someone already signs in with that email. Find them in the list to reset their password or turn them back on.");
    const id = newId("usr");
    await env.DB.prepare("INSERT INTO users (id, email, name, phone, role, licence_numbers, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, f.email, f.name, f.phone, f.role, f.licence, await hashPassword(b.password)).run();
    if (f.ghlUserId) await env.DB.prepare("UPDATE users SET ghl_user_id = ? WHERE id = ?").bind(f.ghlUserId, id).run();
    await saveSub(env, id, f);
    return json({ success: true, user: await loadUser(env, id) }, 201);
  });

  router.put("/api/users/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin");
    const u = await loadUser(env, params.id), f = fields(await readJson(request));
    if (u.role === "admin" && f.role !== "admin") {
      if (u.id === user.id) throw new HttpError(400, "You can't remove your own admin access.");
      if (!(await activeAdmins(env, u.id))) throw new HttpError(400, "Booma needs at least one admin.");
    }
    if (f.email !== u.email && (await env.DB.prepare("SELECT 1 FROM users WHERE email = ? AND id != ?").bind(f.email, u.id).first())) {
      throw new HttpError(409, "Someone else already signs in with that email.");
    }
    await env.DB.prepare("UPDATE users SET name = ?, email = ?, phone = ?, role = ?, licence_numbers = ? WHERE id = ?")
      .bind(f.name, f.email, f.phone, f.role, f.licence, u.id).run();
    if (f.ghlUserId !== undefined) await env.DB.prepare("UPDATE users SET ghl_user_id = ? WHERE id = ?").bind(f.ghlUserId, u.id).run();
    await saveSub(env, u.id, f);
    return json({ success: true, user: await loadUser(env, u.id) });
  });

  // New password: signs them out everywhere (except your own current session when it's your password).
  router.post("/api/users/:id/password", async ({ env, request, params, user }) => {
    requireRole(user, "admin");
    const u = await loadUser(env, params.id), b = await readJson(request);
    checkPassword(b.password);
    await env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(await hashPassword(b.password), u.id).run();
    if (u.id !== user.id) await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(u.id).run();
    return json({ success: true });
  });

  // Lost phone: clear their two-step sign-in. They set it up again (new QR code) next time they sign in.
  router.post("/api/users/:id/reset-2fa", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const u = await loadUser(env, params.id);
    await resetTwoFactor(env, u.id);
    return json({ success: true, signedOut: u.id === user.id });
  });

  // Your own new backup codes (the old ones stop working).
  router.post("/api/me/backup-codes", async ({ env, user }) => {
    const row = await env.DB.prepare("SELECT totp_enabled_at FROM users WHERE id = ?").bind(user.id).first();
    if (!row?.totp_enabled_at) throw new HttpError(409, "Two-step sign-in isn't set up for you yet.");
    return json({ success: true, codes: await regenerateBackupCodes(env, user.id) });
  });

  router.post("/api/users/:id/active", async ({ env, request, params, user }) => {
    requireRole(user, "admin");
    const u = await loadUser(env, params.id), { active } = await readJson(request);
    if (!active) {
      if (u.id === user.id) throw new HttpError(400, "You can't turn off your own account.");
      if (u.role === "admin" && !(await activeAdmins(env, u.id))) throw new HttpError(400, "Booma needs at least one admin.");
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(u.id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(u.id)
      ]);
    } else {
      await env.DB.prepare("UPDATE users SET active = 1 WHERE id = ?").bind(u.id).run();
    }
    return json({ success: true, user: await loadUser(env, u.id) });
  });
}
