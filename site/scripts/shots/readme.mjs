// Puts the screenshots in a MacBook and in iPhones for the READMEs, which can't style an image.
//
//   node site/scripts/shots/capture.mjs     (when the app changed)
//   node site/scripts/shots/readme.mjs
//
// Needs Google Chrome and cwebp. Writes docs/media/readme-<desktop|phones>-<lang>.webp, see-through
// around the devices, so they stand on GitHub's light and dark page alike.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "offdesk-readme-"));
const shot = (name, lang) => `data:image/webp;base64,${fs.readFileSync(path.join(root, `site/public/_site/shots/${name}-${lang}.webp`)).toString("base64")}`;

// The homepage's own iPhone: its markup and its styles
const between = (file, from, to) => {
  const text = fs.readFileSync(path.join(root, "site/src", file), "utf8");
  const start = text.indexOf(from), end = text.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`${file} no longer has ${start < 0 ? from : to}`);
  return text.slice(start, end);
};
const phoneCss = between("styles/global.css", ".iphone-col {", ".eyebrow {");
const phoneHtml = between("components/IphoneFrame.astro", '<div class="iphone-frame">', "{label &&");
const phone = (name, lang) => `<div class="iphone-col">${phoneHtml.replace(/<img[\s\S]*?\/>/, `<img src="${shot(name, lang)}">`)}</div>`;

const base = `*{box-sizing:border-box;margin:0}body{font-family:Inter,-apple-system,sans-serif;background:transparent}img{display:block;width:100%}
#pic{display:inline-block}`;
const phonesPage = (lang) => `<style>${base}${phoneCss}#pic{display:inline-flex;gap:26px;padding:8px 26px 56px}#pic>:is(:first-child,:last-child){margin-top:36px}</style>
<div id="pic">${["messages-small", "tasks-small", "phone-eng", "phone-outputs"].map((name) => phone(name, lang)).join("")}</div>`;
const desktopPage = (lang) => `<style>${base}
#pic{padding:8px 24px 44px}.lid{width:1180px;margin:0 auto;padding:22px 16px 18px;border-radius:30px 30px 0 0;position:relative;background:#0b0b0d;box-shadow:0 0 0 2px #3b3c41,0 0 0 3.5px #8e9096}
.lid::before{content:"";position:absolute;top:8px;left:50%;width:7px;height:7px;margin-left:-3.5px;border-radius:50%;background:#1d2740;box-shadow:0 0 0 1.5px #1a1a1e}.lid img{border-radius:5px}
.deck{position:relative;width:1380px;height:24px;border-radius:3px 3px 22px 22px;background:linear-gradient(#e3e4e8,#c3c5cb 45%,#8b8d94);box-shadow:0 26px 36px -18px rgba(24,24,27,.42)}
.deck::before{content:"";position:absolute;left:50%;top:0;width:190px;height:11px;margin-left:-95px;border-radius:0 0 11px 11px;background:linear-gradient(90deg,#9a9ca3,#c9cbd0 12%,#c9cbd0 88%,#9a9ca3)}</style>
<div id="pic"><div class="lid"><img src="${shot("results", lang)}"></div><div class="deck"></div></div>`;

const browser = await chromium.launch({ channel: "chrome" });
await Promise.all(["zh", "en"].flatMap((lang) => [["desktop", desktopPage(lang)], ["phones", phonesPage(lang)]].map(async ([name, html]) => {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
  await page.setContent(`<!doctype html><meta charset="utf-8">${html}`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  const png = path.join(tmp, `${name}-${lang}.png`);
  await page.locator("#pic").screenshot({ path: png, omitBackground: true });
  execFileSync("cwebp", ["-quiet", "-q", "86", "-alpha_q", "90", png, "-o", path.join(root, `docs/media/readme-${name}-${lang}.webp`)]);
  console.log("ok", name, lang);
})));
await browser.close();
