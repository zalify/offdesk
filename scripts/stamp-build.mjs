// Stamp a build id into the exported web bundle so every deploy busts caches
// end-to-end and the running frontend can identify itself.
//
// Usage: node scripts/stamp-build.mjs <dist-dir> [build-id]
//
// What it does:
// 1. index.html: append ?v=<id> to every /assets/ (or legacy /_expo/static/)
//    script src and stylesheet href, and inject window.__OFFDESK_BUILD__ = "<id>".
// 2. If a legacy /_expo/static/js/web/ directory exists, stamp nested chunk refs too.
import fs from "node:fs";
import path from "node:path";

const distDir = process.argv[2];
// Desktop releases need the same cache invalidation as the standalone Hub.
const buildId =
  process.argv[3] === "--desktop"
    ? `desktop-v${JSON.parse(fs.readFileSync(new URL("../packages/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8")).version}`
    : process.argv[3] || String(Math.floor(Date.now() / 1000));
if (!distDir) {
  console.error("usage: node scripts/stamp-build.mjs <dist-dir> [build-id]");
  process.exit(1);
}

const v = encodeURIComponent(buildId);

// 1. index.html
const indexPath = path.join(distDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");
let stampedScripts = 0;
const stampedHtml = html
  .replace(
    /(<script\b[^>]*\bsrc=["'])(\/(?:assets|_expo\/static)\/[^"'?]+)(?:\?[^"']*)?(["'])/g,
    (_m, prefix, url, quote) => {
      stampedScripts++;
      return `${prefix}${url}?v=${v}${quote}`;
    },
  )
  .replace(
    /(<link\b[^>]*\bhref=["'])(\/(?:assets|_expo\/static)\/[^"'?]+)(?:\?[^"']*)?(["'])/g,
    (_m, prefix, url, quote) => `${prefix}${url}?v=${v}${quote}`,
  );
if (stampedScripts === 0) {
  throw new Error(
    "No /assets/ or /_expo/static/ script src attributes found in index.html",
  );
}
const withBuildGlobal = stampedHtml.replace(
  /<script/,
  `<script>window.__OFFDESK_BUILD__=${JSON.stringify(buildId)};</script><script`,
);
if (withBuildGlobal === stampedHtml) {
  throw new Error("No <script> tag found in index.html to anchor build global");
}
fs.writeFileSync(indexPath, withBuildGlobal);

// 2. Optional legacy nested chunk references if present
let stampedRefs = 0;
const legacyJsDir = path.join(distDir, "_expo", "static", "js", "web");
if (fs.existsSync(legacyJsDir)) {
  for (const name of fs.readdirSync(legacyJsDir)) {
    if (!name.endsWith(".js")) continue;
    const p = path.join(legacyJsDir, name);
    const src = fs.readFileSync(p, "utf8");
    const out = src.replace(
      /(\/_expo\/static\/js\/web\/[A-Za-z0-9_.-]+\.js)(?!\?)/g,
      (_m, url) => {
        stampedRefs++;
        return `${url}?v=${v}`;
      },
    );
    if (out !== src) fs.writeFileSync(p, out);
  }
}
console.log(
  `stamped build ${buildId}: index.html (${stampedScripts} entry scripts) + ${stampedRefs} nested refs`,
);
