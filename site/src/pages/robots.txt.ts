import type { APIRoute } from "astro";

// Search engines get the marketing pages and the download pages, not the API or the web
// app's signed-in pages (web/src/app.tsx, src/api-paths.ts). Disallow matches by prefix.
const disallow = [
  // The API and its files
  "/api/", "/v1/", "/operator/", "/auth/", "/.well-known/", "/app/", "/download/desktop/", "/download/android/",
  "/download/mac", "/download/windows", "/download/linux",
  // Web app pages behind sign-in, and the sign-in flow itself
  "/sign-in", "/sign-up", "/login", "/forgot-password", "/reset-password", "/invite/", "/oauth/", "/connect",
  "/tasks", "/docs", "/p/", "/needs-you", "/computers", "/account", "/invites", "/settings/",
  "/setup", "/hub", "/devices", "/activity", "/help", "/access",
];

export const GET: APIRoute = ({ site }) =>
  new Response(
    ["User-agent: *", "Allow: /", ...disallow.map((path) => `Disallow: ${path}`), "", `Sitemap: ${new URL("/sitemap.xml", site).href}`, ""].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
