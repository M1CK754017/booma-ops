// Test-only packages (sharp, pdf-lib, playwright) aren't in package.json so a normal `npm install` stays small.
// They're found in this project's node_modules if installed (npm i --no-save sharp pdf-lib), else in a shared tools folder.
import { createRequire } from "node:module";
export function need(name) {
  for (const base of [import.meta.url, (process.env.TEST_MODULES || "/opt/npm-tools") + "/"]) {
    try { return createRequire(base)(name); } catch { /* try the next place */ }
  }
  throw new Error(`This test needs the "${name}" package: npm i --no-save ${name}`);
}
