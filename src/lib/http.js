/* Small HTTP helpers and a minimal router (no dependencies). */

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers }
  });
}

export function html(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-store", ...headers }
  });
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Random URL-safe ID with an optional prefix, e.g. newId("sub") -> "sub_k3J…" */
export function newId(prefix = "") {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const id = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return prefix ? prefix + "_" + id : id;
}

export function nowIso() {
  return new Date().toISOString();
}

/** Today's date in Brisbane as YYYY-MM-DD. */
export function brisbaneToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Brisbane" });
}

/**
 * Minimal router: router.get("/api/things/:id", handler)
 * Handlers receive (ctx) where ctx = { request, env, url, params, user, waitUntil }.
 */
export class Router {
  constructor() {
    this.routes = [];
  }
  add(method, pattern, handler) {
    const keys = [];
    const regex = new RegExp(
      "^" +
        pattern.replace(/\//g, "\\/").replace(/:([a-zA-Z_]+)/g, (_, key) => {
          keys.push(key);
          return "([^\\/]+)";
        }) +
        "\\/?$"
    );
    this.routes.push({ method, regex, keys, handler });
    return this;
  }
  get(p, h) { return this.add("GET", p, h); }
  post(p, h) { return this.add("POST", p, h); }
  put(p, h) { return this.add("PUT", p, h); }
  delete(p, h) { return this.add("DELETE", p, h); }
  patch(p, h) { return this.add("PATCH", p, h); } // update 70

  match(method, pathname) {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const m = pathname.match(route.regex);
      if (!m) continue;
      const params = {};
      route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { handler: route.handler, params };
    }
    return null;
  }
}
