// Update 88: service map and "Who's nearby".
// Where jobs are: the Queensland Government address service (the same one the new-customer form uses), cached in geo_cache;
// if the house isn't found, the street, then the middle of the suburb (marked approximate).
// Road distances and times: OpenRouteService (free key, Settings › Integrations › Routing). Without a key Booma uses
// straight-line distances. Only coordinates go to OpenRouteService – never names or addresses.
import { HttpError, json, readJson, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { scheduleRange } from "./schedule.js";
import { geocode as suburbGeocode } from "./dashboard.js";

const MANAGERS = ["admin", "office"];
const QLD_ADDR = "https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Basemaps/FoundationData/FeatureServer/0/query";
const ORS = "https://api.openrouteservice.org";
const NEW_PER_CALL = 20; // new addresses looked up per request (keeps within Cloudflare's sub-request limit)

const TYPES = { RD: "ROAD", ST: "STREET", AVE: "AVENUE", AV: "AVENUE", DR: "DRIVE", CT: "COURT", PL: "PLACE", CRES: "CRESCENT", CR: "CRESCENT", PDE: "PARADE",
  TCE: "TERRACE", LN: "LANE", CL: "CLOSE", BVD: "BOULEVARD", BLVD: "BOULEVARD", HWY: "HIGHWAY", ESP: "ESPLANADE", CCT: "CIRCUIT", GR: "GROVE", GRV: "GROVE",
  WY: "WAY", PKWY: "PARKWAY", SQ: "SQUARE", RISE: "RISE", ST_: "STREET" };
const FULL = new Set(["ROAD", "STREET", "AVENUE", "DRIVE", "COURT", "PLACE", "CRESCENT", "PARADE", "TERRACE", "LANE", "CLOSE", "BOULEVARD", "HIGHWAY", "ESPLANADE",
  "CIRCUIT", "GROVE", "WAY", "PARKWAY", "SQUARE", "RISE", "STREET", "QUAY", "ROW", "TRACK", "VIEW", "WALK", "MEWS", "PROMENADE", "LOOP", "BEND", "RIDGE", "HILL", "GARDENS", "GLEN"]);

export const addrKey = (a) => String(a || "").toUpperCase().replace(/[.,]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

// Update 114: unit, apartment, villa, townhouse, flat, suite, shop, level and lot prefixes ("Unit 3, 12 Smith St", "Villa 2/15 …").
const UNIT_WORDS = "UNIT|U|APARTMENT|APT|FLAT|F|VILLA|V|TOWNHOUSE|TNHS|TH|SUITE|STE|SHOP|SE|DUPLEX|DUP|OFFICE|OFF";
const UNIT_RE = new RegExp("^(?:(?:" + UNIT_WORDS + ")\\s*(\\d+[A-Z]?)\\s*[/,]?\\s*|(\\d+[A-Z]?)\\s*/\\s*)(?=\\d)");
const LEVEL_RE = /^(?:LEVEL|LVL|L|FLOOR|FL)\s*\d+[A-Z]?\s*,?\s*(?=\d)/;
const LOT_RE = /^LOT\s*\d+[A-Z]?\s*,?\s*/;

/** "U2/259 Brighton Rd, Sandgate QLD 4017" → { unit: "2", number: "259", street: "BRIGHTON ROAD", locality: "SANDGATE", postcode: "4017" } */
export function parseAddress(a) {
  let s = String(a || "").toUpperCase().replace(/\bAUSTRALIA\b/g, " ").replace(/[.]/g, " ");
  // the suburb is after the last comma that comes after the street ("Unit 3, 12 Smith St, Sandgate" → Sandgate)
  const parts = s.split(",").map((x) => x.trim()).filter(Boolean).filter((x, i, all) => !(i === 0 && all.length > 1 && /^(?:(?:UNIT|U|APARTMENT|APT|FLAT|VILLA|TOWNHOUSE|SUITE|SHOP|LEVEL|LVL|LOT|DUPLEX|OFFICE)\s*)?\d+[A-Z]?$/.test(x)));
  s = s.replace(/,/g, " ").replace(/\s+/g, " ").trim();
  const pc = (s.match(/\b(4\d{3})\b\s*$/) || [])[1] || "";
  s = s.replace(/\b(QLD|QUEENSLAND)\b/g, " ").replace(/\b4\d{3}\b\s*$/, " ").replace(/\s+/g, " ").trim();
  s = s.replace(LEVEL_RE, "");
  let unit = "";
  const um = UNIT_RE.exec(s);
  if (um) { unit = (um[1] || um[2] || "").replace(/[A-Z]$/, ""); s = s.slice(um[0].length); }
  else s = s.replace(LOT_RE, (x) => (/\d/.test(s.slice(x.length, x.length + 1)) ? x : ""));
  const tok = s.split(" ");
  const m = /^(\d+)([A-Z]?)(-\d+[A-Z]?)?$/.exec(tok[0] || "");
  const number = m ? m[1] : "", suffix = m ? m[2] : "";
  const rest = m ? tok.slice(1) : tok;
  let ti = -1;
  // the first street-type word after the street name ("3 Bald Hills Rd Bracken Ridge" → RD, not RIDGE)
  for (let i = 1; i < rest.length; i++) { const t = rest[i]; if (FULL.has(t) || TYPES[t]) { ti = i; break; } }
  let street = "", locality = "";
  if (ti > 0) { street = rest.slice(0, ti).concat(TYPES[rest[ti]] || rest[ti]).join(" "); locality = rest.slice(ti + 1).join(" "); }
  // "259 Brighton Road, Sandgate" – the part after the first comma is the suburb when no street type was found
  if ((!locality || ti < 0) && parts.length > 1) locality = parts[1].replace(/\b(QLD|QUEENSLAND)\b|\b4\d{3}\b/g, " ").replace(/\s+/g, " ").trim();
  if (ti < 0 && !street && parts.length > 1) street = parts[0].replace(/^[\d/A-Z-]*\d[A-Z]?\s+/, "").trim();
  return { unit, number, suffix, street, locality, postcode: pc };
}

// Update 114: geo_cache rows placed only roughly before this fix are looked up again (the house couldn't be found
// because Booma sent the street in capitals and the Queensland list matches exact case).
const FIXED_AT = "2026-12-14T00:00:00Z";
const stale = (r) => !r || (r.quality === "none" && Date.now() - Date.parse(r.looked_at) >= 7 * 864e5) || (r.quality !== "exact" && String(r.looked_at) < FIXED_AT);

const sq = (v) => "'" + String(v).replace(/'/g, "''") + "'";

/**
 * Update 114: the address search box's query for the Queensland list. Forgiving: "Unit 9/86 Brighton Rd, Sandgate",
 * "9/86 brighton road", "Apartment 9, 86 Brighton Rd" all find U9/86 Brighton Road Sandgate. Each word must appear somewhere;
 * abbreviations match either form (Rd or Road). Returns { where, unit } or null when there's nothing to search for.
 */
export function addressSearchWhere(q) {
  let s = String(q || "").toUpperCase().replace(/\bAUSTRALIA\b/g, " ").replace(/[.,]/g, " ").replace(/\b(QLD|QUEENSLAND)\b/g, " ").replace(/\b4\d{3}\b/g, " ")
    .replace(/[^A-Z0-9/\- ']/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(LEVEL_RE, "");
  const clauses = [];
  let unit = "";
  const um = UNIT_RE.exec(s);
  if (um) { unit = (um[1] || um[2] || "").replace(/[A-Z]$/, ""); s = s.slice(um[0].length); clauses.push("unit_number = " + sq(unit)); }
  else s = s.replace(LOT_RE, "");
  const tok = s.split(" ").filter(Boolean);
  const nm = /^(\d+)([A-Z]?)(-\d+[A-Z]?)?$/.exec(tok[0] || "");
  if (nm) {
    tok.shift();
    clauses.push(tok.length ? "(street_no_1 = " + sq(nm[1]) + " OR street_number = " + sq(nm[1]) + ")" : "street_no_1 LIKE " + sq(nm[1] + "%"));
  }
  for (const w of tok.slice(0, 6)) {
    if (w.length < 2 && !/\d/.test(w)) continue;
    const full = TYPES[w];
    const like = (x) => "UPPER(address) LIKE " + sq("%" + x.replace(/[%_]/g, "") + "%");
    clauses.push(full ? "(" + like(w) + " OR " + like(full) + ")" : like(w));
  }
  if (!clauses.length || (clauses.length === 1 && unit)) return null;
  return { where: clauses.join(" AND "), unit };
}
async function qldQuery(where) {
  const p = new URLSearchParams({ where, outFields: "address,unit_number,street_number,street_no_1,street_full,locality,latitude,longitude", returnGeometry: "false", resultRecordCount: "25", f: "json" });
  const r = await fetch(QLD_ADDR + "?" + p.toString(), { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("Address service " + r.status);
  const d = await r.json();
  return (d.features || []).map((f) => f.attributes || {}).filter((x) => Number.isFinite(Number(x.latitude)) && Number.isFinite(Number(x.longitude)));
}

/** One address → { lat, lng, quality, label }. Uses the cache; looks it up if new. */
export async function geocodeAddress(env, address) {
  const key = addrKey(address);
  if (!key) return { lat: null, lng: null, quality: "none", label: "" };
  const hit = await env.DB.prepare("SELECT * FROM geo_cache WHERE addr_key = ?").bind(key).first().catch(() => null);
  if (hit && !stale(hit)) return { lat: hit.lat, lng: hit.lng, quality: hit.quality, label: hit.label || "" };
  const p = parseAddress(address);
  let out = { lat: null, lng: null, quality: "none", label: "" };
  try {
    if (p.street && p.locality) {
      // Update 114: the list stores "Brighton Road" / "Sandgate" – compare in capitals on both sides.
      const base = `UPPER(street_full) = ${sq(p.street)} AND UPPER(locality) = ${sq(p.locality)}`;
      let rows = p.number ? await qldQuery(`${base} AND (street_number = ${sq(p.number)} OR street_no_1 = ${sq(p.number)})`) : [];
      // a unit: that unit if the list has it, otherwise the building
      // best match first: the same unit (or no unit), then the same letter ("86A" not "86B")
      const score = (x) => (String(x.unit_number || "") === (p.unit || "") ? 0 : p.unit && !x.unit_number ? 1 : 2) * 2 +
        (new RegExp("^(?:U?\\d+[A-Z]?/)?" + p.number + (p.suffix || "") + "(?:\\s|-)", "i").test(String(x.address || "")) ? 0 : 1);
      rows = rows.slice().sort((a, b) => score(a) - score(b));
      if (rows.length) out = { lat: Number(rows[0].latitude), lng: Number(rows[0].longitude), quality: "exact", label: rows[0].address || "" };
      else {
        rows = await qldQuery(base);
        if (rows.length) {
          const lat = rows.reduce((t, x) => t + Number(x.latitude), 0) / rows.length, lng = rows.reduce((t, x) => t + Number(x.longitude), 0) / rows.length;
          out = { lat, lng, quality: "street", label: p.street + " " + p.locality };
        }
      }
    }
    if (out.quality === "none" && p.locality) {
      const g = await suburbGeocode(p.locality.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
      if (g && /queensland/i.test(g.admin1 || "")) out = { lat: g.latitude, lng: g.longitude, quality: "suburb", label: g.name || p.locality };
    }
  } catch (err) {
    console.error("Geocode failed", String(err?.message || err));
    return { ...out, failed: true }; // not cached – try again next time
  }
  await env.DB.prepare("INSERT INTO geo_cache (addr_key, lat, lng, quality, label, looked_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(addr_key) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, quality = excluded.quality, label = excluded.label, looked_at = excluded.looked_at")
    .bind(key, out.lat, out.lng, out.quality, out.label, nowIso()).run();
  return out;
}

/** Many addresses: cached ones straight away, at most `max` new look-ups; the rest come back as pending. */
export async function geocodeMany(env, addresses, max = NEW_PER_CALL) {
  const uniq = [...new Set(addresses.map((a) => String(a || "").trim()).filter(Boolean))].slice(0, 300);
  const points = {}, todo = [];
  for (let k = 0; k < uniq.length; k += 90) {
    const chunk = uniq.slice(k, k + 90), keys = chunk.map(addrKey);
    const { results } = await env.DB.prepare(`SELECT * FROM geo_cache WHERE addr_key IN (${keys.map(() => "?").join(",")})`).bind(...keys).all();
    const byKey = new Map(results.map((r) => [r.addr_key, r]));
    chunk.forEach((a, i) => {
      const r = byKey.get(keys[i]);
      if (r && !stale(r)) points[a] = { lat: r.lat, lng: r.lng, quality: r.quality };
      else { if (r && r.lat != null) points[a] = { lat: r.lat, lng: r.lng, quality: r.quality }; todo.push(a); } // old rough spot shown until the new look-up
    });
  }
  const now = todo.slice(0, max);
  for (let i = 0; i < now.length; i += 5) {
    const got = await Promise.all(now.slice(i, i + 5).map((a) => geocodeAddress(env, a)));
    got.forEach((g, j) => { points[now[i + j]] = { lat: g.lat, lng: g.lng, quality: g.quality }; });
  }
  return { points, pending: todo.length - now.length };
}

export function km(a, b) {
  const R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Without a routing key: roads are roughly 1.3 × the straight line, about 40 km/h in town.
const roughKm = (d) => d * 1.3, roughMin = (d) => (d * 1.3) / 40 * 60;

async function orsFetch(env, path, body) {
  const r = await fetch(ORS + path, { method: "POST", headers: { Authorization: env.ORS_API_KEY, "Content-Type": "application/json", Accept: "application/json, application/geo+json" }, body: JSON.stringify(body) });
  let d = null; try { d = await r.json(); } catch { d = null; }
  if (!r.ok) throw new Error((d && (d.error?.message || d.error || d.message)) || "OpenRouteService " + r.status);
  return d;
}

/** Road route through points [{lat,lng}] in order → { line: [[lat,lng]], km, minutes, source } */
export async function routeThrough(env, pts) {
  const straight = () => {
    let d = 0; for (let i = 1; i < pts.length; i++) d += km(pts[i - 1], pts[i]);
    return { line: pts.map((p) => [p.lat, p.lng]), km: Math.round(roughKm(d) * 10) / 10, minutes: Math.round(roughMin(d)), source: "straight" };
  };
  if (pts.length < 2) return { line: pts.map((p) => [p.lat, p.lng]), km: 0, minutes: 0, source: "straight" };
  if (!env.ORS_API_KEY) return straight();
  try {
    const d = await orsFetch(env, "/v2/directions/driving-car/geojson", { coordinates: pts.slice(0, 50).map((p) => [p.lng, p.lat]) });
    const f = d.features && d.features[0];
    const sum = (f && f.properties && f.properties.summary) || {};
    const coords = (f && f.geometry && f.geometry.coordinates) || [];
    // thin the line a little for the phone
    const step = Math.max(1, Math.floor(coords.length / 600));
    const line = coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map(([lng, lat]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]);
    return { line, km: Math.round((sum.distance || 0) / 100) / 10, minutes: Math.round((sum.duration || 0) / 60), source: "ors" };
  } catch (err) {
    return { ...straight(), error: String(err.message || err).slice(0, 200) };
  }
}

/** Drive from one point to many → [{ km, minutes }] */
async function driveFrom(env, from, tos) {
  const rough = () => tos.map((t) => { const d = km(from, t); return { km: Math.round(roughKm(d) * 10) / 10, minutes: Math.round(roughMin(d)), rough: true }; });
  if (!tos.length) return [];
  if (!env.ORS_API_KEY) return rough();
  try {
    const d = await orsFetch(env, "/v2/matrix/driving-car", { locations: [from, ...tos].map((p) => [p.lng, p.lat]), sources: [0], destinations: tos.map((_, i) => i + 1), metrics: ["duration", "distance"], units: "km" });
    return tos.map((_, i) => ({ km: Math.round((d.distances?.[0]?.[i] || 0) * 10) / 10, minutes: Math.round((d.durations?.[0]?.[i] || 0) / 60) }));
  } catch (err) { return rough().map((x) => ({ ...x, error: String(err.message || err).slice(0, 200) })); }
}

const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

export function registerGeoRoutes(router) {
  router.get("/api/geo/status", async ({ env, user }) => {
    requireRole(user, ...MANAGERS);
    return json({ success: true, roads: Boolean(env.ORS_API_KEY) });
  });

  // Where these addresses are. Called again while `pending` > 0.
  router.post("/api/geo/points", async ({ env, request, user }) => {
    requireRole(user, ...MANAGERS, "technician"); // update 91: technicians map their own day
    const b = await readJson(request);
    const list = Array.isArray(b.addresses) ? b.addresses.map(String) : [];
    if (list.length > 300) throw new HttpError(400, "Too many addresses at once.");
    return json({ success: true, ...(await geocodeMany(env, list)) });
  });

  // A technician's day in visit order → the road route.
  router.post("/api/geo/route", async ({ env, request, user }) => {
    requireRole(user, ...MANAGERS, "technician");
    const b = await readJson(request);
    const pts = (Array.isArray(b.points) ? b.points : []).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180).slice(0, 50);
    return json({ success: true, ...(await routeThrough(env, pts)) });
  });

  // Book a job: which days and technicians are already working near this address.
  router.get("/api/geo/nearby", async ({ env, url, user }) => {
    requireRole(user, ...MANAGERS);
    const address = String(url.searchParams.get("address") || "").trim();
    if (address.length < 6) throw new HttpError(400, "Enter the job's address first.");
    const today = brisbaneToday();
    let from = url.searchParams.get("from") || today; if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from < today) from = today;
    const days = Math.min(28, Math.max(1, Number(url.searchParams.get("days")) || 14));
    const exclude = String(url.searchParams.get("exclude") || "");
    const target = await geocodeAddress(env, address);
    if (target.quality === "none") return json({ success: true, target, options: [], roads: Boolean(env.ORS_API_KEY), message: "Booma couldn't find that address on the map." });
    const sched = await scheduleRange(env, from, addDays(from, days - 1), { planned: true });
    const jobs = sched.jobs.filter((j) => !j.cancelled && !j.unassigned && j.address && j.id !== exclude);
    const { points, pending } = await geocodeMany(env, jobs.map((j) => j.address), 25);
    const leaveOn = (techId, d) => (sched.leave || []).some((l) => l.techId && l.techId === techId && l.start <= d && l.end >= d);
    const groups = new Map();
    for (const j of jobs) {
      const p = points[j.address]; if (!p || p.lat == null) continue;
      const k = j.date + "|" + j.technicianId;
      const d = km(target, p);
      const g = groups.get(k) || { date: j.date, techId: j.technicianId, tech: j.technician, jobs: 0, best: null };
      g.jobs++;
      if (!g.best || d < g.best.d) g.best = { d, p, start: j.start, end: j.end, address: j.address };
      groups.set(k, g);
    }
    const colors = new Map((sched.technicians || []).map((t) => [t.id, t.color]));
    let opts = [...groups.values()].filter((g) => g.best.d <= 25 && !leaveOn(g.techId, g.date)).sort((a, b) => a.best.d - b.best.d).slice(0, 6);
    const drives = await driveFrom(env, target, opts.map((g) => g.best.p));
    const suburbOf = (a) => { const p = parseAddress(a); return p.locality ? p.locality.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : ""; };
    opts = opts.map((g, i) => ({ date: g.date, techId: g.techId, technician: g.tech, color: colors.get(g.techId) || "", jobsThatDay: g.jobs,
      nearSuburb: suburbOf(g.best.address), nearStart: g.best.start, nearEnd: g.best.end, straightKm: Math.round(g.best.d * 10) / 10,
      km: drives[i] ? drives[i].km : null, minutes: drives[i] ? drives[i].minutes : null, rough: Boolean(drives[i] && drives[i].rough) }));
    return json({ success: true, target: { lat: target.lat, lng: target.lng, quality: target.quality }, options: opts, pending, roads: Boolean(env.ORS_API_KEY) });
  });
}
