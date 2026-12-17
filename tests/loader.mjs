export async function resolve(spec, ctx, next) {
  if (spec === "@cloudflare/puppeteer") return { url: new URL("./fake-puppeteer.mjs", import.meta.url).href, shortCircuit: true };
  if (spec === "cloudflare:sockets") return { url: new URL("./fake-sockets.mjs", import.meta.url).href, shortCircuit: true }; // update 122
  return next(spec, ctx);
}
