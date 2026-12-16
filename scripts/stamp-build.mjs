// Stamp a build id into the exported web bundle so the running frontend can
// identify itself (and legacy non-hashed bundles bust caches).
//
// Usage: node scripts/stamp-build.mjs <dist-dir> [build-id]
//
// What it does:
// 1. index.html: verify an entry script (/assets/ or legacy /_expo/static/)
//    exists and inject window.__OFFDESK_BUILD__ = "<id>".
//    NOTE: Vite's /assets/ chunks are already content-hashed and loaded as ES
//    modules. Never append ?v=<id> to /assets/ <script type="module"> URLs, or
//    dynamic chunks importing `./index-<hash>.js` (without the query string)
//    will instantiate a second copy of the entry module and mount React twice.
// 2. For legacy /_expo/static/ bundles only, append ?v=<id> to script/link URLs
//    and nested chunk references.
import fs from "node:fs";
import path from "node:path";

const distDir = process.argv[2];
// Desktop releases need the same build identifier as the standalone Hub.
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
let entryScripts = 0;
let legacyStampedScripts = 0;

// Count Vite content-hashed /assets/ entry scripts without rewriting their URLs.
html.replace(
  /<script\b[^>]*\bsrc=["'](\/assets\/[^"'?]+)(?:\?[^"']*)?["']/g,
  (m) => {
    entryScripts++;
    return m;
  },
);

// Only stamp ?v=<id> on legacy non-hashed /_expo/static/ URLs.
const stampedHtml = html
  .replace(
    /(<script\b[^>]*\bsrc=["'])(\/_expo\/static\/[^"'?]+)(?:\?[^"']*)?(["'])/g,
    (_m, prefix, url, quote) => {
      entryScripts++;
      legacyStampedScripts++;
      return `${prefix}${url}?v=${v}${quote}`;
    },
  )
  .replace(
    /(<link\b[^>]*\bhref=["'])(\/_expo\/static\/[^"'?]+)(?:\?[^"']*)?(["'])/g,
    (_m, prefix, url, quote) => `${prefix}${url}?v=${v}${quote}`,
  );
if (entryScripts === 0) {
  throw new Error(
    "No /assets/ or /_expo/static/ script src attributes found in index.html",
  );
}

const buildTag = `<script>window.__OFFDESK_BUILD__=${JSON.stringify(buildId)};</script>`;
const withoutOldBuildGlobal = stampedHtml.replace(
  /<script>window\.__OFFDESK_BUILD__=[^<]*;<\/script>/g,
  "",
);
const withBuildGlobal = withoutOldBuildGlobal.replace(
  /<script/,
  `${buildTag}<script`,
);
if (withBuildGlobal === withoutOldBuildGlobal) {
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
  `stamped build ${buildId}: index.html (${entryScripts} entry scripts, ${legacyStampedScripts} legacy-stamped) + ${stampedRefs} nested refs`,
);
