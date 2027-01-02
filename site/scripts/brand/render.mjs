// Rasterise the banner, the share cards, the avatar and the DMG background
// from the HTML beside this file, with Chrome. Run from the repo root after
// site/scripts/brand.mjs:
//
//   node site/scripts/brand/render.mjs [page-filter]
//
// The pages load Geist and Geist Mono from Google Fonts, so this needs the
// network; the SVGs come from docs/media.
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { readFileSync, existsSync, copyFileSync } from "node:fs";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const media = join(root, "docs/media");
const shots = join(root, "site/public/_site/shots");
const types = { ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp" };

const server = createServer((req, res) => {
  const name = req.url.slice(1).split("?")[0];
  const file = [join(here, name), join(media, name), join(shots, name)].find((f) => existsSync(f));
  if (!file) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(0);
const port = server.address().port;

const only = process.argv[2] ?? "";
const browser = await chromium.launch({ channel: "chrome" });
for (const [file, sel, w, h, dpr, out] of [
  ["banner.html", ".banner", 1600, 900, 2, "docs/media/hero-banner.png"],
  ["og.html", ".og", 1200, 630, 1, "docs/media/og-1200x630.png"],
  ["site-og.html", ".og", 1200, 630, 1, "site/public/_site/og.png"],
  ["site-og.html?lang=zh", ".og", 1200, 630, 1, "site/public/_site/og-zh.png"],
  ["avatar.html", ".a", 400, 400, 1, "docs/media/avatar-400.png"],
  ["dmg.html", ".d", 600, 400, 1, "packages/desktop/src-tauri/dmg/background.png"],
]) {
  if (!file.includes(only)) continue;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  await page.goto(`http://127.0.0.1:${port}/${file}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
  await page.locator(sel).screenshot({ path: join(root, out) });
  console.log("wrote " + out);
  await page.close();
}
await browser.close();
server.close();
if ("og.html".includes(only)) {
  copyFileSync(join(media, "og-1200x630.png"), join(root, "site/public/brand/og-square.png"));
  console.log("copied the share card to site/public/brand/og-square.png");
}
