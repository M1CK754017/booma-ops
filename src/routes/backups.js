/* Settings › Business › Backups (update 79, admin only): when the last backup ran, the list, Back up now, download. */
import { HttpError, json } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { runBackup, listBackups } from "../lib/backup.js";

const setting = async (env, key) => { try { return JSON.parse((await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(key).first())?.value || "null"); } catch { return null; } };

/** For Home: a warning when the last good backup is more than 2 days old (or there has never been one). */
export async function backupWarning(env) {
  const ok = await setting(env, "backup_last_ok");
  if (!ok) return { never: true };
  const age = (Date.now() - Date.parse(ok.at)) / 864e5;
  return age > 2 ? { days: Math.floor(age) } : null;
}

export function registerBackupRoutes(router) {
  router.get("/api/backups", async ({ env, user }) => {
    requireRole(user, "admin");
    return json({ success: true, last: await setting(env, "backup_last"), lastOk: await setting(env, "backup_last_ok"), backups: await listBackups(env) });
  });
  router.post("/api/backups/run", async ({ env, user }) => {
    requireRole(user, "admin");
    const r = await runBackup(env, { reason: "manual" });
    if (!r.ok) throw new HttpError(500, "The backup didn't work: " + r.error);
    return json({ success: true, backup: r });
  });
  router.get("/api/backups/file", async ({ env, user, url }) => {
    requireRole(user, "admin");
    const key = url.searchParams.get("key") || "";
    if (!/^backups\/(daily|monthly|manual)\/[0-9A-Za-z-]+\.json\.gz$/.test(key)) throw new HttpError(400, "That isn't a backup.");
    const obj = await env.FILES.get(key);
    if (!obj) throw new HttpError(404, "That backup wasn't found.");
    return new Response(obj.body, { headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="booma-${key.split("/").slice(1).join("-")}"`, "Cache-Control": "private, no-store" } });
  });
}
