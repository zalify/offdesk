// Checks the built site in dist/ for canonical, metadata, share images, sitemap, robots.txt, and zero inline scripts.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const origin = "https://offdesk.so";
const expectedFiles = [
  "index.html",
  "zh.html",
  "features.html",
  "zh/features.html",
  "download/mac.html",
  "zh/download/mac.html",
  "privacy.html",
  "terms.html",
  "sitemap.xml",
  "robots.txt",
  "install",
  // Every Offdesk email shows it from this address (offdesk-cloud, src/email-templates.ts)
  "logo/offdesk-lockup.png",
];

const problems = [];
const fail = (where, what) => problems.push(`${where}: ${what}`);

for (const file of expectedFiles) {
  const full = join(dist, file);
  if (!existsSync(full)) {
    fail(file, "missing from dist/");
    continue;
  }
  if (file.endsWith(".html")) {
    const doc = readFileSync(full, "utf8");
    if (!/<title>[^<]+<\/title>/.test(doc)) fail(file, "missing <title>");
    if (!/rel="canonical"\s+href="https:\/\/offdesk\.so/.test(doc)) fail(file, "missing offdesk.so canonical");
    const og = doc.match(/property="og:image"\s+content="https:\/\/offdesk\.so\/([^"]+)"/)?.[1];
    if (!og) fail(file, "missing og:image");
    else if (!existsSync(join(dist, og))) fail(file, `og:image ${og} is missing from dist/`);
    if (!/name="description"\s+content="[^"]+"/.test(doc)) fail(file, "missing description");
    const withoutLd = doc.replace(/<script[^>]*type="application\/ld\+json"[^>]*>/gi, "");
    if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(withoutLd)) fail(file, "contains inline <script>");
  }
}

const sitemap = existsSync(join(dist, "sitemap.xml")) ? readFileSync(join(dist, "sitemap.xml"), "utf8") : "";
if (!sitemap.includes(`${origin}/`)) fail("sitemap.xml", "missing root URL");
const robots = existsSync(join(dist, "robots.txt")) ? readFileSync(join(dist, "robots.txt"), "utf8") : "";
if (!robots.includes(`Sitemap: ${origin}/sitemap.xml`)) fail("robots.txt", "missing Sitemap line");

if (problems.length) {
  console.error(`${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`ok: verified ${expectedFiles.length} built files for ${origin}`);
