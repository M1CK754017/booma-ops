/*
 * Dashboard weather (update 49): now, today and tomorrow for a suburb (the office is Deagon by default;
 * technicians see their next job's suburb), with a simple "good to spray" check for outdoor treatments.
 * Uses Open-Meteo (free, no key). Kept for 30 minutes per suburb so the dashboard stays quick.
 */
import { HttpError, json } from "../lib/http.js";

const CODES = [[0, "Clear"], [1, "Mostly clear"], [2, "Partly cloudy"], [3, "Cloudy"], [45, "Fog"], [48, "Fog"], [51, "Drizzle"], [53, "Drizzle"], [55, "Drizzle"],
  [61, "Light rain"], [63, "Rain"], [65, "Heavy rain"], [80, "Showers"], [81, "Showers"], [82, "Heavy showers"], [95, "Storms"], [96, "Storms"], [99, "Storms"]];
const describe = (c) => (CODES.find((x) => x[0] === Number(c)) || [0, "—"])[1];

/** Outdoor spraying: rain chance, rain amount and wind against the job. */
export function sprayCheck({ rainChance, rainMm, windMax }) {
  if (rainChance >= 70 || rainMm >= 5 || windMax >= 30) return { level: "poor", text: "Not good to spray" };
  if (rainChance >= 40 || rainMm >= 2 || windMax >= 20) return { level: "check", text: "Check before spraying" };
  return { level: "good", text: "Good to spray" };
}

export async function geocode(suburb) {
  const u = new URL("https://geocoding-api.open-meteo.com/v1/search");
  u.searchParams.set("name", suburb); u.searchParams.set("country", "AU"); u.searchParams.set("count", "10"); u.searchParams.set("language", "en");
  const r = await fetch(u.toString()), d = await r.json();
  const list = d.results || [];
  return list.find((x) => /queensland/i.test(x.admin1 || "")) || list[0] || null;
}

export function registerDashboardRoutes(router) {
  router.get("/api/home/weather", async ({ env, url }) => {
    const setting = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'office_suburb'").first().catch(() => null);
    const suburb = (url.searchParams.get("suburb") || setting?.value || "Deagon").trim().slice(0, 60);
    const key = "wx:" + suburb.toLowerCase();
    const cached = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(key).first().catch(() => null);
    if (cached) { try { const c = JSON.parse(cached.value); if (Date.now() - c.at < 30 * 60e3) return json({ success: true, ...c.data, cached: true }); } catch { /* refresh */ } }
    const place = await geocode(suburb);
    if (!place) throw new HttpError(404, "Couldn't find " + suburb + " for the weather.");
    const u = new URL("https://api.open-meteo.com/v1/forecast");
    u.searchParams.set("latitude", place.latitude); u.searchParams.set("longitude", place.longitude); u.searchParams.set("timezone", "Australia/Brisbane");
    u.searchParams.set("current", "temperature_2m,weather_code,wind_speed_10m");
    u.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max");
    u.searchParams.set("forecast_days", "3");
    const r = await fetch(u.toString()), d = await r.json();
    if (!r.ok || !d.daily) throw new HttpError(502, "The weather service didn't answer. Try again shortly.");
    const day = (i) => {
      const x = { date: d.daily.time[i], summary: describe(d.daily.weather_code[i]), max: Math.round(d.daily.temperature_2m_max[i]), min: Math.round(d.daily.temperature_2m_min[i]),
        rainChance: Math.round(d.daily.precipitation_probability_max[i] || 0), rainMm: Math.round((d.daily.precipitation_sum[i] || 0) * 10) / 10, windMax: Math.round(d.daily.wind_speed_10m_max[i] || 0) };
      return { ...x, spray: sprayCheck(x) };
    };
    const data = { suburb: place.name || suburb, now: d.current ? { temp: Math.round(d.current.temperature_2m), summary: describe(d.current.weather_code), wind: Math.round(d.current.wind_speed_10m) } : null,
      today: day(0), tomorrow: day(1) };
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify({ at: Date.now(), data })).run().catch(() => {});
    return json({ success: true, ...data });
  });
}
