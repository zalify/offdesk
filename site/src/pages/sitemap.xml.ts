import type { APIRoute } from "astro";

// The marketing pages (every .astro page here)
const pages = Object.keys(import.meta.glob("./**/*.astro")).map((file) => {
  const name = file.slice(2, -".astro".length);
  return `/${name.replace(/(^|\/)index$/, "")}`;
});
const paths = pages.sort();

export const GET: APIRoute = ({ site }) => {
  const urls = paths.map((path) => `  <url><loc>${new URL(path, site).href}</loc></url>`).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { "Content-Type": "application/xml" },
  });
};
