export async function resolve(spec, ctx, next) {
  if (spec === "@cloudflare/puppeteer") return { url: new URL("./fake-flaky.mjs", import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
