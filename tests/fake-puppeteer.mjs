import { need as __need } from "./need.mjs";
// Test stand-in for @cloudflare/puppeteer, backed by local Playwright Chromium.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
export default {
  async launch() {
    const browser = await chromium.launch();
    return {
      async newPage() {
        const page = await browser.newPage();
        return { setContent: (h, o) => page.setContent(h, { waitUntil: "load" }), pdf: (o) => page.pdf(o),
          evaluate: (fn, ...args) => page.evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`) };
      },
      close: () => browser.close()
    };
  }
};
