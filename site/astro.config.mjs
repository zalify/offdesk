import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

// Astro static site with interactive Coss UI (@base-ui/react) islands.
// Builds a plain static directory to site/dist for Cloudflare Workers static assets.
export default defineConfig({
  site: "https://offdesk.dev",
  compressHTML: true,
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        "@": new URL("./src", import.meta.url).pathname,
      },
    },
  },
});
