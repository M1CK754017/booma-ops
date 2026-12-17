/*
 * Standard Operating Procedures (update 78). Admin/office edit each SOP's working copy and publish it as a numbered
 * version; everyone who has to sign reads the current version on their phone and signs it once: tick the statement,
 * type their name, sign with their finger. Nothing is added to individual jobs (Michael: "I don't want the techs to do
 * steps for every job, but they need to acknowledge they will comply").
 *
 * Records: a signature belongs to one version and is never edited or deleted. Each has a SHA-256 over the version's
 * hash, the person, the typed name, the time and the signature image, so a later change to any of them shows.
 * Electronic signatures: Electronic Transactions (Queensland) Act 2001 – the method identifies the person (their own
 * sign-in, name typed, drawn signature) and their intention (the statement ticked).
 */
import { HttpError, json, readJson, newId, nowIso, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { genericise, currentBrand } from "../lib/brand.js";
import { sopHtml } from "../lib/sopmd.js";
import { htmlToPdf, pdfAvailable } from "../lib/pdf.js";
import { STARTER_SOPS } from "../sops/starter.js";
import { STARTER_POLICIES } from "../sops/policies.js";

export const SIGN_STATEMENT = "I have read and understood this procedure, I have had the chance to ask questions about it, and I will comply with it.";
const MANAGERS = ["admin", "office"];
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (data) => hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data));
const versionHash = (ref, title, body) => sha256(JSON.stringify([ref, title, body]));

/** Load the starter SOPs as unpublished working copies the first time anyone opens SOPs. */
export async function seedSops(env) {
  await seedPolicies(env).catch(() => false); // update 83
  const have = await env.DB.prepare("SELECT COUNT(*) AS n FROM sops WHERE category = 'sop'").first();
  if (have && have.n > 0) return false;
  const stmts = STARTER_SOPS.map((s, i) => env.DB.prepare("INSERT OR IGNORE INTO sops (id, key, ref, sort, draft_title, draft_body, draft_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind("sop_" + s.key, s.key, s.ref, (i + 1) * 10, genericise(s.title), genericise(s.body), nowIso()));
  await env.DB.batch(stmts);
  return true;
}

/** Update 83: the starter workplace policies, loaded once (unpublished) – an archived one isn't brought back. */
export async function seedPolicies(env) {
  const done = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'policies_seeded'").first().catch(() => null);
  if (done) return false;
  const stmts = STARTER_POLICIES.map((s, i) => env.DB.prepare("INSERT OR IGNORE INTO sops (id, key, ref, sort, draft_title, draft_body, draft_updated_at, category) VALUES (?, ?, ?, ?, ?, ?, ?, 'policy')")
    .bind("sop_" + s.key, s.key, s.ref, 1000 + (i + 1) * 10, genericise(s.title), genericise(s.body), nowIso()));
  stmts.push(env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('policies_seeded', ?)").bind(nowIso()));
  await env.DB.batch(stmts);
  return true;
}

/** Every active SOP with its latest version and the latest version that needs signing. */
async function sopRows(env) {
  const { results } = await env.DB.prepare(
    `SELECT s.*, v.id AS v_id, v.version AS v_version, v.title AS v_title, v.ref AS v_ref, v.body AS v_body, v.published_at AS v_published_at, v.hash AS v_hash,
            (SELECT MAX(version) FROM sop_versions x WHERE x.sop_id = s.id AND x.needs_resign = 1) AS sign_from
       FROM sops s LEFT JOIN sop_versions v ON v.sop_id = s.id AND v.version = (SELECT MAX(version) FROM sop_versions y WHERE y.sop_id = s.id)
      WHERE s.archived_at IS NULL ORDER BY s.sort, s.ref, s.draft_title`).all();
  return results;
}

/** A person's latest signature per SOP (with the version number they signed). */
async function signoffsFor(env, userId) {
  const { results } = await env.DB.prepare(
    `SELECT so.id, so.sop_id, so.signed_at, v.version FROM sop_signoffs so JOIN sop_versions v ON v.id = so.version_id WHERE so.user_id = ? ORDER BY v.version`).bind(userId).all();
  const m = new Map();
  for (const r of results) m.set(r.sop_id, r); // ordered by version: the last one wins
  return m;
}

/** Is a person up to date on an SOP? They must have signed the newest version that asked everyone to sign again (or later). */
const upToDate = (row, signed) => Boolean(row.v_id && signed && signed.version >= (row.sign_from || 1));

export async function sopsToSignCount(env, user) {
  if (!user || user.sops_required === 0) return 0;
  const u = await env.DB.prepare("SELECT sops_required FROM users WHERE id = ?").bind(user.id).first().catch(() => null);
  if (u && u.sops_required === 0) return 0;
  const rows = (await sopRows(env).catch(() => [])).filter((r) => r.v_id);
  if (!rows.length) return 0;
  const mine = await signoffsFor(env, user.id);
  return rows.filter((r) => !upToDate(r, mine.get(r.id))).length;
}

function sopShape(r, signed, manager) {
  const published = r.v_id ? { versionId: r.v_id, version: r.v_version, title: r.v_title, ref: r.v_ref, publishedAt: r.v_published_at } : null;
  const out = {
    id: r.id, ref: published ? published.ref : r.ref, title: published ? published.title : r.draft_title, published, category: r.category || "sop",
    status: !published ? "unpublished" : upToDate(r, signed) ? "signed" : signed ? "resign" : "tosign",
    signedAt: signed ? signed.signed_at : null, signedVersion: signed ? signed.version : null
  };
  if (manager) {
    out.draft = { ref: r.ref, title: r.draft_title, updatedAt: r.draft_updated_at };
    out.changed = !published || published.title !== r.draft_title || published.ref !== r.ref || r.v_body !== r.draft_body;
  }
  return out;
}

/** Who has to sign: active users who haven't been marked as not needing to. */
async function signers(env) {
  const { results } = await env.DB.prepare("SELECT id, name, role, email FROM users WHERE active = 1 AND sops_required = 1 ORDER BY name").all();
  return results;
}

async function team(env, rows) {
  const people = await signers(env);
  const { results } = await env.DB.prepare(
    `SELECT so.id, so.sop_id, so.user_id, so.signed_at, v.version FROM sop_signoffs so JOIN sop_versions v ON v.id = so.version_id ORDER BY v.version`).all();
  const by = new Map();
  for (const s of results) by.set(s.user_id + "|" + s.sop_id, s);
  const published = rows.filter((r) => r.v_id);
  return people.map((p) => {
    const cells = published.map((r) => {
      const s = by.get(p.id + "|" + r.id);
      return { sopId: r.id, status: upToDate(r, s) ? "signed" : s ? "resign" : "tosign", signedAt: s ? s.signed_at : null, version: s ? s.version : null, signoffId: s ? s.id : null };
    });
    return { userId: p.id, name: p.name, role: p.role, cells, outstanding: cells.filter((c) => c.status !== "signed").length };
  });
}

export async function sopsOutstandingTeam(env) {
  const rows = (await sopRows(env).catch(() => [])).filter((r) => r.v_id);
  if (!rows.length) return 0;
  return (await team(env, rows)).reduce((n, p) => n + p.outstanding, 0);
}

async function loadSop(env, id) {
  const s = await env.DB.prepare("SELECT * FROM sops WHERE id = ?").bind(id).first();
  if (!s) throw new HttpError(404, "That SOP wasn't found.");
  return s;
}

function draftFields(b) {
  const title = clip(b.title, 160), ref = clip(b.ref, 20), body = typeof b.body === "string" ? b.body.replace(/\r\n/g, "\n").trim().slice(0, 40000) : "";
  if (!title) throw new HttpError(400, "Give the SOP a title.");
  return { title, ref, body, category: b.category === "policy" ? "policy" : "sop" };
}

function recordHtml(x) {
  const b = currentBrand();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(x.ref)} ${escapeHtml(x.title)} – signed by ${escapeHtml(x.name)}</title>
<style>body{font:11pt/1.45 -apple-system,Segoe UI,Arial,sans-serif;color:#162033;margin:0;padding:18mm 16mm}h1{font-size:17pt;margin:0 0 2px;color:#0f6b33}
h3{font-size:12pt;margin:16px 0 4px;color:#0f6b33}h4{font-size:11pt;margin:12px 0 4px}p{margin:4px 0}ul,ol{margin:4px 0 4px 20px;padding:0}li{margin:2px 0}
.meta{color:#566;font-size:9.5pt}.sign{border:1.5px solid #159447;border-radius:8px;padding:12px 14px;margin-top:20px;page-break-inside:avoid}
.sign img{height:80px;display:block;margin:6px 0;border-bottom:1px solid #ccd}.sign dl{display:grid;grid-template-columns:150px 1fr;gap:3px 10px;margin:8px 0 0;font-size:9.5pt}
.sign dt{color:#566}.sign dd{margin:0;word-break:break-all}</style></head><body>
<p class="meta">${escapeHtml(b.name)} · Standard Operating Procedure</p>
<h1>${escapeHtml(x.ref)} – ${escapeHtml(x.title)}</h1>
<p class="meta">Version ${x.version}, published ${escapeHtml(x.publishedAt.slice(0, 10))}</p>
${sopHtml(x.body)}
<div class="sign"><strong>Signed</strong><p>${escapeHtml(x.statement)}</p>
<img src="${x.signatureSrc}" alt="Signature">
<dl><dt>Name typed</dt><dd>${escapeHtml(x.typedName)}</dd><dt>Booma user</dt><dd>${escapeHtml(x.name)} (${escapeHtml(x.email)})</dd>
<dt>Signed at</dt><dd>${escapeHtml(new Date(x.signedAt).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "long", timeStyle: "short" }))} (Brisbane)</dd>
<dt>Device</dt><dd>${escapeHtml(x.userAgent || "")}${x.ip ? " · " + escapeHtml(x.ip) : ""}</dd>
<dt>Version fingerprint</dt><dd>${escapeHtml(x.versionHash)}</dd><dt>Signature fingerprint</dt><dd>${escapeHtml(x.hash)}</dd>
<dt>Record check</dt><dd>${x.intact ? "Matches – unchanged since signing" : "DOES NOT MATCH – the record has changed since signing"}</dd></dl></div>
</body></html>`;
}

async function signoffRecord(env, id, user) {
  const s = await env.DB.prepare(
    `SELECT so.*, v.version, v.ref, v.title, v.body, v.hash AS version_hash, v.published_at, u.name, u.email
       FROM sop_signoffs so JOIN sop_versions v ON v.id = so.version_id JOIN users u ON u.id = so.user_id WHERE so.id = ?`).bind(id).first();
  if (!s) throw new HttpError(404, "That signature wasn't found.");
  if (!MANAGERS.includes(user.role) && s.user_id !== user.id) throw new HttpError(403, "You don't have access to this.");
  const obj = await env.FILES.get(s.signature_key);
  const png = obj ? new Uint8Array(await obj.arrayBuffer()) : new Uint8Array();
  const check = await sha256(JSON.stringify([s.version_hash, s.user_id, s.typed_name, s.statement, s.signed_at, await sha256(png)]));
  const vcheck = await versionHash(s.ref, s.title, s.body);
  let b64 = ""; for (let i = 0; i < png.length; i += 0x8000) b64 += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return {
    ref: s.ref, title: s.title, body: s.body, version: s.version, publishedAt: s.published_at, statement: s.statement, typedName: s.typed_name,
    name: s.name, email: s.email, signedAt: s.signed_at, userAgent: s.user_agent, ip: s.ip, hash: s.hash, versionHash: s.version_hash,
    intact: check === s.hash && vcheck === s.version_hash, signatureSrc: "data:image/png;base64," + btoa(b64)
  };
}

export function registerSopRoutes(router) {
  // The list: everyone sees what they have to sign; admin/office also see working copies and the team's progress.
  router.get("/api/sops", async ({ env, user }) => {
    const manager = MANAGERS.includes(user.role);
    if (manager) await seedSops(env);
    const rows = await sopRows(env);
    const mine = await signoffsFor(env, user.id);
    const sops = rows.filter((r) => manager || r.v_id).map((r) => sopShape(r, mine.get(r.id), manager));
    const required = user.realUser ? true : (await env.DB.prepare("SELECT sops_required FROM users WHERE id = ?").bind(user.id).first())?.sops_required !== 0;
    const out = { success: true, sops, required, statement: SIGN_STATEMENT, toSign: required ? sops.filter((s) => s.published && s.status !== "signed").length : 0 };
    if (manager) {
      const t = await team(env, rows);
      out.team = { people: t.length, outstanding: t.reduce((n, p) => n + p.outstanding, 0), upToDate: t.filter((p) => !p.outstanding).length };
    }
    return json(out);
  });

  // Who has signed what (admin/office).
  router.get("/api/sops/status", async ({ env, user }) => {
    requireRole(user, ...MANAGERS);
    const rows = await sopRows(env);
    const published = rows.filter((r) => r.v_id).map((r) => ({ id: r.id, ref: r.v_ref, title: r.v_title, version: r.v_version }));
    const { results: notRequired } = await env.DB.prepare("SELECT id, name, role FROM users WHERE active = 1 AND sops_required = 0 ORDER BY name").all();
    return json({ success: true, sops: published, people: await team(env, rows), notRequired });
  });

  router.post("/api/sops/preview", async ({ request, user }) => {
    requireRole(user, ...MANAGERS);
    const b = await readJson(request);
    return json({ success: true, html: sopHtml(typeof b.body === "string" ? b.body.slice(0, 40000) : "") });
  });

  router.post("/api/sops", async ({ env, request, user }) => {
    requireRole(user, ...MANAGERS);
    const f = draftFields(await readJson(request));
    const id = newId("sop_");
    const max = await env.DB.prepare("SELECT MAX(sort) AS m FROM sops").first();
    const category = f.category; // update 83: 'sop' or 'policy'
    await env.DB.prepare("INSERT INTO sops (id, ref, sort, draft_title, draft_body, draft_updated_at, draft_updated_by, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, f.ref, (max?.m || 0) + 10, f.title, f.body, nowIso(), user.id, category).run();
    return json({ success: true, id });
  });

  // One SOP: the current version to read (and the person's own signature); admin/office also get the working copy and versions.
  router.get("/api/sops/:id", async ({ env, params, user }) => {
    const manager = MANAGERS.includes(user.role);
    const s = await loadSop(env, params.id);
    const v = await env.DB.prepare("SELECT * FROM sop_versions WHERE sop_id = ? ORDER BY version DESC LIMIT 1").bind(s.id).first();
    if (!v && !manager) throw new HttpError(404, "That SOP hasn't been published yet.");
    if (s.archived_at && !manager) throw new HttpError(404, "That SOP is no longer in use.");
    const row = (await sopRows(env)).find((r) => r.id === s.id) || { ...s, v_id: v?.id, v_version: v?.version, sign_from: 1 };
    const mine = (await signoffsFor(env, user.id)).get(s.id);
    const out = {
      success: true, sop: sopShape(row, mine, manager), statement: SIGN_STATEMENT,
      current: v ? { versionId: v.id, version: v.version, ref: v.ref, title: v.title, publishedAt: v.published_at, changeNote: v.change_note || "", html: sopHtml(v.body) } : null,
      mySignoffId: mine ? mine.id : null
    };
    if (manager) {
      out.draft = { ref: s.ref, title: s.draft_title, body: s.draft_body, updatedAt: s.draft_updated_at, html: sopHtml(s.draft_body) };
      const { results } = await env.DB.prepare(
        `SELECT v.version, v.needs_resign, v.change_note, v.published_at, u.name AS by_name,
                (SELECT COUNT(*) FROM sop_signoffs so WHERE so.version_id = v.id) AS signatures
           FROM sop_versions v LEFT JOIN users u ON u.id = v.published_by WHERE v.sop_id = ? ORDER BY v.version DESC`).bind(s.id).all();
      out.versions = results.map((r) => ({ version: r.version, needsResign: Boolean(r.needs_resign), changeNote: r.change_note || "", publishedAt: r.published_at, by: r.by_name || "", signatures: r.signatures }));
    }
    return json(out);
  });

  router.put("/api/sops/:id", async ({ env, params, request, user }) => {
    requireRole(user, ...MANAGERS);
    const s = await loadSop(env, params.id);
    const f = draftFields(await readJson(request));
    await env.DB.prepare("UPDATE sops SET ref = ?, draft_title = ?, draft_body = ?, draft_updated_at = ?, draft_updated_by = ? WHERE id = ?")
      .bind(f.ref, f.title, f.body, nowIso(), user.id, s.id).run();
    return json({ success: true });
  });

  // Publish the working copy as the next version. needsResign: false = a small fix, earlier signatures still count.
  router.post("/api/sops/:id/publish", async ({ env, params, request, user }) => {
    requireRole(user, ...MANAGERS);
    const s = await loadSop(env, params.id);
    if (s.archived_at) throw new HttpError(400, "That SOP is no longer in use.");
    const b = await readJson(request);
    if (!s.draft_body.trim()) throw new HttpError(400, "The SOP has no wording yet.");
    const last = await env.DB.prepare("SELECT * FROM sop_versions WHERE sop_id = ? ORDER BY version DESC LIMIT 1").bind(s.id).first();
    if (last && last.title === s.draft_title && last.ref === s.ref && last.body === s.draft_body) throw new HttpError(400, "Nothing has changed since version " + last.version + ".");
    const needsResign = !last || b.needsResign !== false;
    const version = (last?.version || 0) + 1, id = newId("sopv_");
    await env.DB.prepare("INSERT INTO sop_versions (id, sop_id, version, ref, title, body, needs_resign, change_note, hash, published_by, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, s.id, version, s.ref, s.draft_title, s.draft_body, needsResign ? 1 : 0, clip(b.changeNote, 300) || null, await versionHash(s.ref, s.draft_title, s.draft_body), user.id, nowIso()).run();
    return json({ success: true, version, needsResign });
  });

  // Publish every working copy that has changes, in one go (first roll-out).
  router.post("/api/sops/publish-all", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    await seedSops(env);
    const rows = await sopRows(env);
    let n = 0;
    for (const r of rows) {
      const changed = !r.v_id || r.v_title !== r.draft_title || r.v_ref !== r.ref || r.v_body !== r.draft_body;
      if (!changed || !r.draft_body.trim()) continue;
      await env.DB.prepare("INSERT INTO sop_versions (id, sop_id, version, ref, title, body, needs_resign, change_note, hash, published_by, published_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)")
        .bind(newId("sopv_"), r.id, (r.v_version || 0) + 1, r.ref, r.draft_title, r.draft_body, clip(b.changeNote, 300) || null, await versionHash(r.ref, r.draft_title, r.draft_body), user.id, nowIso()).run();
      n++;
    }
    return json({ success: true, published: n });
  });

  // Take an SOP out of use (its versions and signatures stay on record).
  router.delete("/api/sops/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const s = await loadSop(env, params.id);
    await env.DB.prepare("UPDATE sops SET archived_at = ? WHERE id = ?").bind(nowIso(), s.id).run();
    return json({ success: true });
  });

  // Sign the current version: { versionId, agree: true, typedName, signature: "data:image/png;base64,…" }.
  router.post("/api/sops/:id/sign", async ({ env, params, request, user }) => {
    if (user.realUser) throw new HttpError(403, "SOPs can only be signed by the person themselves, not through View as.");
    const s = await loadSop(env, params.id);
    if (s.archived_at) throw new HttpError(400, "That SOP is no longer in use.");
    const b = await readJson(request);
    const v = await env.DB.prepare("SELECT * FROM sop_versions WHERE sop_id = ? ORDER BY version DESC LIMIT 1").bind(s.id).first();
    if (!v) throw new HttpError(400, "That SOP hasn't been published yet.");
    if (b.versionId !== v.id) throw new HttpError(409, "This SOP has just been updated. Read the new version before signing.");
    if (b.agree !== true) throw new HttpError(400, "Tick the statement to agree to it.");
    const typedName = clip(b.typedName, 120);
    if (typedName.length < 3) throw new HttpError(400, "Type your full name.");
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.signature === "string" ? b.signature : "");
    if (!m) throw new HttpError(400, "Sign in the box first.");
    const png = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
    if (png.length < 200 || png.length > 400000) throw new HttpError(400, "The signature didn't come through. Clear it and sign again.");
    const already = await env.DB.prepare("SELECT id FROM sop_signoffs WHERE version_id = ? AND user_id = ?").bind(v.id, user.id).first();
    if (already) return json({ success: true, id: already.id, already: true });
    const id = newId("sos_"), signedAt = nowIso(), key = "sop-signatures/" + id + ".png";
    await env.FILES.put(key, png, { httpMetadata: { contentType: "image/png" } });
    const hash = await sha256(JSON.stringify([v.hash, user.id, typedName, SIGN_STATEMENT, signedAt, await sha256(png)]));
    await env.DB.prepare(
      "INSERT INTO sop_signoffs (id, sop_id, version_id, user_id, typed_name, statement, signature_key, signed_at, ip, user_agent, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, s.id, v.id, user.id, typedName, SIGN_STATEMENT, key, signedAt, request.headers.get("CF-Connecting-IP") || null, clip(request.headers.get("User-Agent") || "", 300) || null, hash).run();
    return json({ success: true, id, toSign: await sopsToSignCount(env, user) });
  });

  // The signed record: the SOP as signed, the signature and the details (HTML to view/print, or PDF).
  router.get("/api/sop-signoffs/:id", async ({ env, params, user, url }) => {
    const rec = await signoffRecord(env, params.id, user);
    const html = recordHtml(rec);
    if (url.searchParams.get("format") === "pdf") {
      if (!pdfAvailable(env)) throw new HttpError(501, "PDF making isn't set up. Use the page and print it instead.");
      const pdf = await htmlToPdf(env, html, { margin: { top: "10mm", bottom: "12mm", left: "10mm", right: "10mm" } });
      const name = `${rec.ref} signed by ${rec.name}`.replace(/[^A-Za-z0-9 .-]/g, "") + ".pdf";
      return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" } });
    }
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
  });

  // Mark someone as needing to sign or not (admin).
  router.put("/api/sops/required/:userId", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const r = await env.DB.prepare("UPDATE users SET sops_required = ? WHERE id = ?").bind(b.required === false ? 0 : 1, params.userId).run();
    if (!r.meta?.changes) throw new HttpError(404, "That person wasn't found.");
    return json({ success: true });
  });
}
