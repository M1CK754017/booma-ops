/*
 * Update 103: "Best order for the day" (part 2 of the service map, agreed 6 Dec 2026 and again 12 Dec 2026).
 * For one technician's day: Booma keeps the day's time slots and swaps which job goes in which slot so the driving is shortest.
 * Jobs ticked "keep this time" (default: confirmed with the customer) don't move. Shows the minutes and km saved; Apply moves the
 * changed jobs in HighLevel (customers aren't notified – call any whose time changed).
 * Drive times from OpenRouteService (one matrix call, ≤ 25 stops) or, without a key, straight-line estimates. Only coordinates are sent.
 */
import { HttpError, json, readJson } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { currentBrand } from "../lib/brand.js";
import { ghlFetch } from "../lib/ghl.js";
import { scheduleRange, friendlyGhlError, attachCustomers } from "./schedule.js";
import { geocodeMany, km } from "./geo.js";

const ORS = "https://api.openrouteservice.org";
const MAX_STOPS = 24;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const toMin = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return h * 60 + m; };
const toTime = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

/** minutes[i][j] and km[i][j] between all points. */
export async function travelMatrix(env, pts) {
  const rough = () => ({ minutes: pts.map((a) => pts.map((b) => Math.round(km(a, b) * 1.3 / 40 * 60))), km: pts.map((a) => pts.map((b) => Math.round(km(a, b) * 13) / 10)), source: "straight" });
  if (!env.ORS_API_KEY || pts.length < 2) return rough();
  try {
    const r = await fetch(ORS + "/v2/matrix/driving-car", { method: "POST", headers: { Authorization: env.ORS_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ locations: pts.map((p) => [p.lng, p.lat]), metrics: ["duration", "distance"], units: "km" }) });
    const d = await r.json();
    if (!r.ok || !d.durations) throw new Error((d && (d.error?.message || d.error)) || "OpenRouteService " + r.status);
    return { minutes: d.durations.map((row) => row.map((s) => Math.round((s || 0) / 60))), km: d.distances.map((row) => row.map((x) => Math.round((x || 0) * 10) / 10)), source: "ors" };
  } catch (err) { return { ...rough(), error: String(err.message || err).slice(0, 200) }; }
}

/** Total drive for visiting stops in this order, from the start point (index 0 of the matrix; stops are 1..n). */
export function pathCost(order, m) { let c = 0, at = 0; for (const s of order) { c += m[at][s]; at = s; } return c; }

/**
 * Best order of stops 1..n, keeping each fixed stop at its position (fixedAt: position → stop).
 * Up to 8 free stops: every arrangement is tried. More: nearest-neighbour then swaps (2-opt-style) until nothing improves.
 */
export function bestOrder(n, m, fixedAt) {
  const positions = [...Array(n).keys()], freePos = positions.filter((p) => fixedAt[p] === undefined);
  const fixedStops = new Set(Object.values(fixedAt)), freeStops = [...Array(n).keys()].map((i) => i + 1).filter((s) => !fixedStops.has(s));
  const build = (perm) => positions.map((p) => (fixedAt[p] !== undefined ? fixedAt[p] : perm[freePos.indexOf(p)]));
  if (freeStops.length <= 8) {
    let best = null, bestCost = Infinity;
    const permute = (arr, k) => {
      if (k === arr.length) { const o = build(arr), c = pathCost(o, m); if (c < bestCost) { bestCost = c; best = o; } return; }
      for (let i = k; i < arr.length; i++) { [arr[k], arr[i]] = [arr[i], arr[k]]; permute(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
    };
    permute([...freeStops], 0);
    return best || build(freeStops);
  }
  // nearest neighbour through the free positions
  let order = [], left = new Set(freeStops), at = 0;
  for (const p of positions) {
    if (fixedAt[p] !== undefined) { order.push(fixedAt[p]); at = fixedAt[p]; continue; }
    let pick = null; for (const s of left) if (pick === null || m[at][s] < m[at][pick]) pick = s;
    order.push(pick); left.delete(pick); at = pick;
  }
  let improved = true, cost = pathCost(order, m);
  while (improved) {
    improved = false;
    for (let a = 0; a < freePos.length; a++) for (let b = a + 1; b < freePos.length; b++) {
      const o = order.slice(); [o[freePos[a]], o[freePos[b]]] = [o[freePos[b]], o[freePos[a]]];
      const c = pathCost(o, m); if (c < cost) { order = o; cost = c; improved = true; }
    }
  }
  return order;
}

async function dayPlan(env, date, technicianId, keep, from) {
  const sr = await scheduleRange(env, date, date);
  await attachCustomers(env, sr.jobs); // update 112: names open the customer's page
  const jobs = sr.jobs.filter((j) => j.technicianId === technicianId && !j.cancelled && j.address);
  const noAddress = sr.jobs.filter((j) => j.technicianId === technicianId && !j.cancelled && !j.address).length;
  if (jobs.length < 2) return { jobs, tooFew: true, noAddress };
  if (jobs.length > MAX_STOPS) throw new HttpError(400, `That day has more than ${MAX_STOPS} jobs – too many to sort at once.`);
  const office = (currentBrand() || {}).address || "";
  const addrs = [...new Set([...(from === "office" && office ? [office] : []), ...jobs.map((j) => j.address)])];
  const g = await geocodeMany(env, addrs, 40);
  const at = (a) => { const p = g.points?.[a]; return p && p.lat != null && Number.isFinite(Number(p.lat)) ? { lat: Number(p.lat), lng: Number(p.lng) } : null; };
  const located = jobs.map((j) => ({ ...j, pt: at(j.address), approx: (g.points?.[j.address] || {}).quality === "suburb" }));
  const missing = located.filter((j) => !j.pt);
  if (missing.length) return { jobs, missing: missing.map((j) => ({ id: j.id, title: j.title, address: j.address })), pending: g.pending || 0 };
  const startPt = from === "office" && office && at(office) ? at(office) : located[0].pt;
  const pts = [startPt, ...located.map((j) => j.pt)];
  const mx = await travelMatrix(env, pts);
  // keep: jobs that stay in their slot. Default: confirmed ones.
  const keepSet = new Set(Array.isArray(keep) ? keep : located.filter((j) => /confirm/i.test(j.status || "")).map((j) => j.id));
  const fixedAt = {}; located.forEach((j, i) => { if (keepSet.has(j.id)) fixedAt[i] = i + 1; });
  const now = located.map((_, i) => i + 1), best = bestOrder(located.length, mx.minutes, fixedAt);
  const kmOf = (o) => Math.round(pathCost(o, mx.km) * 10) / 10;
  // the slots stay; each job keeps its own length; a job never starts before the previous one ends
  let prevEnd = 0;
  const proposed = best.map((stop, pos) => {
    const j = located[stop - 1], slot = located[pos], dur = Math.max(15, toMin(j.end || j.start) - toMin(j.start) || 60);
    const start = Math.max(toMin(slot.start), prevEnd); prevEnd = start + dur;
    return { id: j.id, title: j.title, address: j.address, contactId: j.contactId, customerId: j.customerId || null, customerName: j.customerName || "", kept: keepSet.has(j.id), from: j.start, start: toTime(start), end: toTime(start + dur), moved: toTime(start) !== j.start };
  });
  return { source: mx.source, error: mx.error, fromOffice: from === "office" && !!office && !!at(office), noAddress, approximate: located.filter((j) => j.approx).map((j) => j.title),
    current: { minutes: pathCost(now, mx.minutes), km: kmOf(now), order: located.map((j) => ({ id: j.id, title: j.title, start: j.start, end: j.end, address: j.address, kept: keepSet.has(j.id), status: j.status, contactId: j.contactId, customerId: j.customerId || null, customerName: j.customerName || "" })) },
    best: { minutes: pathCost(best, mx.minutes), km: kmOf(best), order: proposed } };
}

export function registerRoutePlanRoutes(router) {
  router.post("/api/geo/best-order", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    if (!isDate(b.date) || !b.technicianId) throw new HttpError(400, "Choose a day and a technician.");
    const plan = await dayPlan(env, b.date, String(b.technicianId), b.keep, b.from === "first" ? "first" : "office");
    return json({ success: true, ...plan, saving: plan.best ? { minutes: plan.current.minutes - plan.best.minutes, km: Math.round((plan.current.km - plan.best.km) * 10) / 10 } : null });
  });

  // Apply: move the changed jobs in HighLevel. Each move must be one of that technician's jobs that day.
  router.post("/api/geo/best-order/apply", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    if (!isDate(b.date) || !b.technicianId || !Array.isArray(b.moves) || !b.moves.length) throw new HttpError(400, "Nothing to change.");
    const sr = await scheduleRange(env, b.date, b.date);
    const mine = new Map(sr.jobs.filter((j) => j.technicianId === String(b.technicianId) && !j.cancelled).map((j) => [j.id, j]));
    const results = [];
    for (const mv of b.moves.slice(0, MAX_STOPS)) {
      const j = mine.get(String(mv.id));
      if (!j || !/^([01]\d|2[0-3]):[0-5]\d$/.test(mv.start || "") || !/^([01]\d|2[0-3]):[0-5]\d$/.test(mv.end || "") || toMin(mv.end) <= toMin(mv.start)) { results.push({ id: mv.id, ok: false, error: "Not one of this technician's jobs that day, or a bad time." }); continue; }
      try {
        await ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(j.id), { method: "PUT", version: "2021-04-15",
          body: { ignoreFreeSlotValidation: true, ignoreDateRange: true, toNotify: false, startTime: `${b.date}T${mv.start}:00+10:00`, endTime: `${b.date}T${mv.end}:00+10:00` } });
        results.push({ id: j.id, ok: true, title: j.title });
      } catch (err) { results.push({ id: j.id, ok: false, error: friendlyGhlError(err).message }); }
    }
    return json({ success: true, results, moved: results.filter((r) => r.ok).length });
  });
}
