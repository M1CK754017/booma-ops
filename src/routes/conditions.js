/* Termite condition library (update 33): Booma's paired comments, picked per area on the Termite Inspection report. */
import { HttpError, json, readJson, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";

export const PRIORITIES = ["Monitor", "Action required"];
export const KINDS = ["conducive", "limitation", "deterioration"];
export const ZONES = ["External", "Internal", "Roof void", "Subfloor"];
const zonesOf = (r) => { try { const z = JSON.parse(r.zones || '["External"]'); return Array.isArray(z) && z.length ? z : ["External"]; } catch { return ["External"]; } };
const areasOf = (r) => { try { const a = JSON.parse(r.areas || "[]"); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : []; } catch { return []; } };
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const listOf = (v) => { try { const a = JSON.parse(v || "[]"); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : []; } catch { return []; } };
const shape = (r) => ({ id: r.id, category: r.category, categoryOrder: r.category_order, condition: r.condition, finding: r.finding,
  recommendation: r.recommendation, priority: r.priority, kind: r.kind, alsoIn: JSON.parse(r.also_in || "[]"), zones: zonesOf(r), areas: areasOf(r), active: !!r.active,
  // Update 96: "caused by" choices ({choices} in the wording) and the observation groups it shows in.
  choices: listOf(r.choices), areaGroups: listOf(r.area_groups) });

export function registerConditionRoutes(router) {
  // Everyone filling in a report needs the library.
  router.get("/api/condition-library", async ({ env, url }) => {
    const all = url.searchParams.get("all") === "1";
    const { results } = await env.DB.prepare(`SELECT * FROM condition_library ${all ? "" : "WHERE active = 1"} ORDER BY category_order, sort_order`).all();
    const items = results.map(shape);
    const categories = [];
    for (const i of items) if (!categories.includes(i.category)) categories.push(i.category);
    const { results: g } = await env.DB.prepare("SELECT value FROM option_lists WHERE list_key = 'termite_obs_groups' AND active = 1 ORDER BY sort_order, value").all().catch(() => ({ results: [] }));
    return json({ success: true, items, categories, groups: g.map((r) => r.value) });
  });

  const fields = async (env, b, existing) => {
    const f = {
      category: text(b.category, 80) || existing?.category, condition: text(b.condition, 120) || existing?.condition,
      finding: text(b.finding, 1500) || existing?.finding, recommendation: text(b.recommendation, 1500) || existing?.recommendation,
      priority: b.priority ?? existing?.priority, kind: b.kind ?? existing?.kind ?? "conducive",
      alsoIn: Array.isArray(b.alsoIn) ? b.alsoIn.map((c) => text(c, 80)).filter(Boolean).slice(0, 5) : JSON.parse(existing?.also_in || "[]"),
      zones: Array.isArray(b.zones) ? ZONES.filter((z) => b.zones.includes(z)) : existing ? zonesOf(existing) : ["External"],
      // Update 64: the exact areas an observation is written for ([] = general, shown by area type).
      areas: Array.isArray(b.areas) ? [...new Set(b.areas.map((a) => text(a, 80)).filter(Boolean))].slice(0, 40) : existing ? areasOf(existing) : [],
      choices: Array.isArray(b.choices) ? [...new Set(b.choices.map((c) => text(c, 100)).filter(Boolean))].slice(0, 20) : existing ? listOf(existing.choices) : [],
      areaGroups: Array.isArray(b.areaGroups) ? [...new Set(b.areaGroups.map((c) => text(c, 60)).filter(Boolean))].slice(0, 30) : existing ? listOf(existing.area_groups) : []
    };
    if (f.areaGroups.length && !Array.isArray(b.zones) && !existing) f.zones = ["External"];
    if (!f.zones.length) throw new HttpError(400, "Choose at least one area type this applies to.");
    if (!f.category || !f.condition || !f.finding || !f.recommendation) throw new HttpError(400, "Category, condition, finding and recommendation are all needed.");
    if (!PRIORITIES.includes(f.priority)) throw new HttpError(400, "Priority must be Monitor or Action required.");
    if (!KINDS.includes(f.kind)) throw new HttpError(400, "Choose conducive condition, inspection limitation or timber deterioration.");
    const cat = await env.DB.prepare("SELECT MIN(category_order) AS o FROM condition_library WHERE category = ?").bind(f.category).first();
    const max = await env.DB.prepare("SELECT MAX(category_order) AS o FROM condition_library").first();
    f.categoryOrder = cat?.o ?? (max?.o || 0) + 1;
    return f;
  };

  router.post("/api/condition-library", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const f = await fields(env, await readJson(request));
    const prefix = f.category.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() || "CON";
    const last = await env.DB.prepare("SELECT id FROM condition_library WHERE id LIKE ? ORDER BY id DESC LIMIT 1").bind(prefix + "-%").first();
    const id = `${prefix}-${String((last ? Number(last.id.split("-")[1]) || 0 : 0) + 1).padStart(3, "0")}`;
    const order = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 AS s FROM condition_library").first();
    await env.DB.prepare(`INSERT INTO condition_library (id, category, category_order, condition, finding, recommendation, priority, kind, also_in, zones, areas, choices, area_groups, sort_order, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, f.category, f.categoryOrder, f.condition, f.finding, f.recommendation, f.priority, f.kind, JSON.stringify(f.alsoIn), JSON.stringify(f.zones), JSON.stringify(f.areas), JSON.stringify(f.choices), JSON.stringify(f.areaGroups), order.s, nowIso()).run();
    return json({ success: true, item: shape(await env.DB.prepare("SELECT * FROM condition_library WHERE id = ?").bind(id).first()) }, 201);
  });

  router.put("/api/condition-library/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const existing = await env.DB.prepare("SELECT * FROM condition_library WHERE id = ?").bind(String(params.id)).first();
    if (!existing) throw new HttpError(404, "Comment not found.");
    const b = await readJson(request);
    const f = await fields(env, b, existing);
    const active = typeof b.active === "boolean" ? (b.active ? 1 : 0) : existing.active;
    await env.DB.prepare(`UPDATE condition_library SET category = ?, category_order = ?, condition = ?, finding = ?, recommendation = ?, priority = ?, kind = ?, also_in = ?, zones = ?, areas = ?, choices = ?, area_groups = ?, active = ?, updated_at = ? WHERE id = ?`)
      .bind(f.category, f.categoryOrder, f.condition, f.finding, f.recommendation, f.priority, f.kind, JSON.stringify(f.alsoIn), JSON.stringify(f.zones), JSON.stringify(f.areas), JSON.stringify(f.choices), JSON.stringify(f.areaGroups), active, nowIso(), existing.id).run();
    return json({ success: true, item: shape(await env.DB.prepare("SELECT * FROM condition_library WHERE id = ?").bind(existing.id).first()) });
  });
}
