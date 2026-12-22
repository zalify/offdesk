import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const ASSET_PREFIX = "_site";

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const cspCheck = {
  name: "offdesk-csp-check",
  hooks: {
    "astro:build:done": ({ dir, logger }) => {
      const root = fileURLToPath(dir);
      let htmlCount = 0;
      for (const path of walk(root)) {
        const file = relative(root, path).split("\\").join("/");
        if (!file.endsWith(".html")) continue;
        htmlCount += 1;
        const html = readFileSync(path, "utf8");
        const withoutLd = html.replace(/<script[^>]*type="application\/ld\+json"[^>]*>/gi, "");
        if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(withoutLd)) {
          throw new Error(`${file} has an inline script, which strict CSP (script-src 'self') blocks`);
        }
      }
      logger.info(`csp-check: verified ${htmlCount} HTML pages (zero inline scripts)`);
    },
  },
};

export default defineConfig({
  site: "https://offdesk.so",
  output: "static",
  trailingSlash: "never",
  compressHTML: true,
  build: {
    format: "file",
    assets: `${ASSET_PREFIX}/_astro`,
  },
  devToolbar: { enabled: false },
  integrations: [cspCheck],
  vite: {
    plugins: [tailwindcss()],
    // Scripts must be files: the strict CSP (script-src 'self') blocks inline ones
    build: { assetsInlineLimit: 0 },
    resolve: {
      alias: {
        "@": new URL("./src", import.meta.url).pathname,
      },
    },
  },
});
