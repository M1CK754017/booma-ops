/* HTML -> PDF using Cloudflare Browser Rendering (binding "BROWSER" in wrangler.toml). */

export function pdfAvailable(env) {
  return Boolean(env.BROWSER);
}

import { brandColours } from "./brand.js";
/**
 * Update 95: photo size inside PDFs. Photos are kept at full quality in Booma and on the customer link; only the copy
 * printed into the PDF is made smaller, to about `scale` times the size it prints at, as a JPEG at `quality`.
 */
export const PDF_PHOTO_QUALITY = {
  standard: { scale: 2, quality: 0.72 }, // about 190 dpi on paper – sharp in print, a fraction of the size
  high: { scale: 3, quality: 0.86 }      // about 290 dpi – for builders, solicitors or close-up evidence
};

/** Runs inside the PDF browser: redraws each photo at its printed size. Never throws; returns what it did. */
export async function shrinkPhotosInPage(page, { scale, quality }) {
  try {
    return await page.evaluate(async (scale, quality) => {
      const out = { photos: 0, skipped: 0 };
      const cache = new Map();
      const load = (src) => {
        if (!cache.has(src)) cache.set(src, new Promise((res) => {
          const im = new Image();
          if (!src.startsWith("data:")) im.crossOrigin = "anonymous";
          im.onload = () => res(im); im.onerror = () => res(null); im.src = src;
        }));
        return cache.get(src);
      };
      const shrink = async (src, boxW, boxH) => {
        const im = await load(src);
        if (!im || !im.naturalWidth || !boxW || !boxH) return null;
        const nw = im.naturalWidth, nh = im.naturalHeight;
        const f = Math.min(1, Math.max(boxW / nw, boxH / nh) * scale); // "cover" crops keep their shape
        const w = Math.max(1, Math.round(nw * f)), h = Math.max(1, Math.round(nh * f));
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); // marked-up PNGs: white, not black, behind any see-through parts
        g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
        g.drawImage(im, 0, 0, w, h);
        let data; try { data = c.toDataURL("image/jpeg", quality); } catch (e) { return null; }
        if (src.startsWith("data:") && data.length >= src.length) return null; // already small: leave it
        return data;
      };
      for (const img of Array.from(document.querySelectorAll("img"))) {
        if (img.matches(".logo, .signature, [data-pdf-keep]")) continue;
        const r = img.getBoundingClientRect();
        const src = img.currentSrc || img.src;
        const data = src ? await shrink(src, r.width, r.height) : null;
        if (!data) { out.skipped++; continue; }
        await new Promise((res) => { img.onload = res; img.onerror = res; img.src = data; });
        out.photos++;
      }
      for (const el of Array.from(document.querySelectorAll("[style*='background-image']"))) {
        const m = /url\((['"]?)(.*?)\1\)/.exec(el.style.backgroundImage || "");
        if (!m) continue;
        const r = el.getBoundingClientRect();
        const data = await shrink(m[2], r.width, r.height);
        if (!data) { out.skipped++; continue; }
        el.style.backgroundImage = 'url("' + data + '")';
        await load(data);
        out.photos++;
      }
      return out;
    }, scale, quality);
  } catch (err) {
    console.error("PDF photo shrink skipped:", String(err?.message || err));
    return null;
  }
}

export async function htmlToPdf(env, html, { footerTemplate, margin, photos } = {}) {
  // Dynamic import keeps the rest of the Worker usable (and testable) without the package.
  const { default: puppeteer } = await import("@cloudflare/puppeteer");
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.setContent(brandColours(html), { waitUntil: "load" }); // update 65: the business's own colour
    if (photos) await shrinkPhotosInPage(page, photos); // update 95: smaller PDFs
    return await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: Boolean(footerTemplate),
      headerTemplate: "<span></span>",
      footerTemplate: footerTemplate || "<span></span>",
      margin: margin || { top: "16mm", bottom: "18mm", left: "14mm", right: "14mm" }
    });
  } finally {
    await browser.close();
  }
}

/** ArrayBuffer -> base64 without blowing the call stack on large images. */
export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
