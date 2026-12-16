import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";

const appDir = fileURLToPath(new URL(".", import.meta.url));
const sharedSrc = fileURLToPath(new URL("../shared/src", import.meta.url));

export default defineConfig({
  root: appDir,
  publicDir: "public",
  plugins: [tailwindcss()],
  resolve: {
    alias: {
      "@": appDir,
      "@offdesk/shared": sharedSrc,
    },
  },
  server: {
    port: 8081,
    strictPort: true,
    watch: {
      ignored: ["**/packages/desktop/src-tauri/target/**"],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
