#!/usr/bin/env node
// Rebuilds the app's MCP catalog (packages/app/lib/mcpMarketplace.json) from the
// official MCP Registry, for the servers scripts/mcp-marketplace/curated.json picks.
//
//   node scripts/mcp-marketplace/sync.mjs            fetch, check, probe, write
//   node scripts/mcp-marketplace/sync.mjs --check    the same, but only report (exit 1 on a problem)
//   node scripts/mcp-marketplace/sync.mjs --no-probe skip calling the servers
//   node scripts/mcp-marketplace/sync.mjs --refresh-icons  download every icon again
//
// Icons go to packages/app/assets/mcp-icons/<key>.(png|svg): the registry's own icon
// when it lists one, otherwise the brand site's favicon. Only missing ones are fetched.
//
// Registry data is CC0 (registry terms of service §10). See docs/mcp-marketplace.md.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CURATED = path.join(ROOT, "scripts/mcp-marketplace/curated.json");
const OUT = path.join(ROOT, "packages/app/lib/mcpMarketplace.json");
const ICONS = path.join(ROOT, "packages/app/assets/mcp-icons");
const REGISTRY = "https://registry.modelcontextprotocol.io";
const USER_AGENT = "offdesk-mcp-catalog-sync";

const args = new Set(process.argv.slice(2));
const checkOnly = args.has("--check");
const probe = !args.has("--no-probe");
const refreshIcons = args.has("--refresh-icons");

/** The same rule the app's add dialog uses for a server's name. */
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CATEGORIES = new Set([
  "dev",
  "productivity",
  "observability",
  "docs",
  "cloud",
  "design",
  "media",
  "marketing",
  "commerce",
  "web",
]);

async function registryEntry(name) {
  const url = `${REGISTRY}/v0.1/servers/${encodeURIComponent(name)}/versions/latest`;
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`registry ${res.status} for ${name}`);
  return res.json();
}

/** Why an address can't go in the catalog, or null. */
export function urlProblem(raw, host) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "not a URL";
  }
  if (url.protocol !== "https:") return "not https";
  if (url.username || url.password) return "has credentials";
  if (/[{}]/.test(raw)) return "has template variables";
  if (url.hostname !== host) return `host ${url.hostname} is not ${host}`;
  return null;
}

/**
 * Calls the server's `initialize`. Up: any answer from an MCP endpoint (2xx, or the
 * 4xx a server gives a client without a session or a sign-in). Down: no answer,
 * 404/410, or a 5xx.
 */
async function probeServer(url, transport) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res =
      transport === "sse"
        ? await fetch(url, {
            headers: { accept: "text/event-stream", "user-agent": USER_AGENT },
            signal: ctrl.signal,
          })
        : await fetch(url, {
            method: "POST",
            headers: {
              accept: "application/json, text/event-stream",
              "content-type": "application/json",
              "user-agent": USER_AGENT,
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                clientInfo: { name: USER_AGENT, version: "1" },
              },
            }),
            signal: ctrl.signal,
          });
    await res.body?.cancel().catch(() => undefined);
    const wwwAuth = res.headers.get("www-authenticate") ?? "";
    const up = res.status < 500 && res.status !== 404 && res.status !== 410;
    return { up, status: res.status, signIn: res.status === 401 && /bearer/i.test(wwwAuth) };
  } catch (err) {
    return { up: false, status: 0, error: err?.cause?.code ?? err?.name ?? String(err) };
  } finally {
    clearTimeout(timer);
  }
}

const MAX_ICON_BYTES = 64 * 1024;

async function existingIcon(key) {
  const files = await readdir(ICONS).catch(() => []);
  return files.find((f) => f === `${key}.png` || f === `${key}.svg`) ?? null;
}

/** curated.json's `icon`, the registry's icon (an https PNG or SVG), else the brand site's. */
function iconSources(override, registryIcons, site) {
  const list = override ? [override] : [];
  for (const src of (Array.isArray(registryIcons) ? registryIcons : [])
    .filter((i) => typeof i?.src === "string" && i.src.startsWith("https://"))
    .sort((a, b) => (a.mimeType === "image/png" ? 0 : 1) - (b.mimeType === "image/png" ? 0 : 1))
    .map((i) => i.src)) list.push(src);
  if (site) {
    list.push(`https://${site}/apple-touch-icon.png`);
    list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=128`);
  }
  return list;
}

/** A PNG's width, from its IHDR chunk. */
function pngWidth(bytes) {
  return bytes.length >= 24 ? bytes.readUInt32BE(16) : 0;
}

/**
 * Fetches the first usable icon: an SVG, or a PNG at least `minWidth` wide (a small
 * favicon looks blurry on the catalog's tiles). A second pass takes 32 px ones.
 */
async function downloadIcon(sources) {
  return (await downloadIconAt(sources, 64)) ?? (await downloadIconAt(sources, 32));
}

async function downloadIconAt(sources, minWidth) {
  for (const src of sources) {
    try {
      const res = await fetch(src, { headers: { "user-agent": USER_AGENT }, redirect: "follow" });
      if (!res.ok) continue;
      const type = res.headers.get("content-type") ?? "";
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES) continue;
      if (type.includes("svg")) {
        const text = bytes.toString("utf8");
        if (!/<svg[\s>]/i.test(text) || /<script|javascript:|\son\w+\s*=|<foreignObject/i.test(text)) continue;
        return { ext: "svg", bytes };
      }
      const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      if (!png || pngWidth(bytes) < minWidth) continue;
      return { ext: "png", bytes };
    } catch {
      /* try the next source */
    }
  }
  return null;
}

/** Makes sure `<key>.png|svg` exists; returns a problem or null. */
async function ensureIcon(key, override, registryIcons, site) {
  const have = await existingIcon(key);
  if (have && !refreshIcons) return null;
  if (checkOnly) return have ? null : `${key}: no icon (run without --check)`;
  const icon = await downloadIcon(iconSources(override, registryIcons, site));
  if (!icon) return have ? null : `${key}: no icon found for ${site}`;
  await mkdir(ICONS, { recursive: true });
  if (have) await unlink(path.join(ICONS, have));
  const file = path.join(ICONS, `${key}.${icon.ext}`);
  await writeFile(file, icon.bytes);
  // Tiles show icons at 40 px: keep PNGs at 128 px or less (macOS sips; skipped elsewhere)
  if (icon.ext === "png" && pngWidth(icon.bytes) > 128) {
    await promisify(execFile)("sips", ["-Z", "128", file]).catch(() => undefined);
  }
  return null;
}

function pickRemote(remotes) {
  const list = Array.isArray(remotes) ? remotes : [];
  return (
    list.find((r) => r.type === "streamable-http") ?? list.find((r) => r.type === "sse") ?? null
  );
}

async function main() {
  const curatedFile = JSON.parse(await readFile(CURATED, "utf8"));
  const curated = curatedFile.servers;
  const builtinServers = curatedFile.builtin ?? [];
  const problems = [];
  const dropped = [];
  const keys = new Set();
  const registryNames = new Set();
  const urls = new Set();
  const servers = [];

  // Zalify's own servers: written in curated.json, checked and probed like the rest
  for (const own of builtinServers) {
    const label = `${own.key} (built in)`;
    if (!KEY_RE.test(own.key)) problems.push(`${label}: bad key`);
    if (keys.has(own.key)) problems.push(`${label}: duplicate key`);
    if (!CATEGORIES.has(own.category)) problems.push(`${label}: unknown category ${own.category}`);
    keys.add(own.key);
    const host = (() => {
      try {
        return new URL(own.url).hostname;
      } catch {
        return "";
      }
    })();
    const bad = urlProblem(own.url, host);
    if (bad) problems.push(`${label}: ${own.url} ${bad}`);
    if (urls.has(own.url)) problems.push(`${label}: duplicate URL ${own.url}`);
    urls.add(own.url);
    let auth = "unknown";
    if (probe) {
      const result = await probeServer(own.url, "http");
      if (!result.up) {
        problems.push(`${label}: ${own.url} is down (${result.error ?? result.status})`);
        continue;
      }
      auth = result.signIn ? "oauth" : result.status < 300 ? "none" : "unknown";
      console.log(`ok  ${own.key.padEnd(20)} ${String(result.status).padEnd(4)} ${own.url}`);
    }
    const iconProblem = await ensureIcon(own.key, own.icon, null, own.site);
    if (iconProblem) problems.push(iconProblem);
    servers.push({
      key: own.key,
      registryName: "",
      builtin: true,
      title: own.title,
      description: own.en,
      descriptionZh: own.zh,
      category: own.category,
      tags: own.tags,
      url: own.url,
      transport: "http",
      auth,
      headers: [],
      websiteUrl: `https://${own.site}`,
    });
  }

  for (const pick of curated) {
    const label = `${pick.key} (${pick.registry})`;
    if (!KEY_RE.test(pick.key)) problems.push(`${label}: bad key`);
    if (keys.has(pick.key)) problems.push(`${label}: duplicate key`);
    if (registryNames.has(pick.registry)) problems.push(`${label}: listed twice`);
    if (!CATEGORIES.has(pick.category)) problems.push(`${label}: unknown category ${pick.category}`);
    if (!pick.site) problems.push(`${label}: no site (the brand's domain, for its icon)`);
    keys.add(pick.key);
    registryNames.add(pick.registry);

    let entry;
    try {
      entry = await registryEntry(pick.registry);
    } catch (err) {
      dropped.push(`${label}: ${err.message}`);
      continue;
    }
    const server = entry.server ?? {};
    const status = entry._meta?.["io.modelcontextprotocol.registry/official"]?.status;
    if (status && status !== "active") {
      dropped.push(`${label}: registry status ${status}`);
      continue;
    }
    const remote = pickRemote(server.remotes);
    if (!remote) {
      dropped.push(`${label}: no remote address in the registry`);
      continue;
    }
    const bad = urlProblem(remote.url, pick.host);
    if (bad) {
      dropped.push(`${label}: ${remote.url} ${bad}`);
      continue;
    }
    if (urls.has(remote.url)) problems.push(`${label}: duplicate URL ${remote.url}`);
    urls.add(remote.url);

    const headers = (remote.headers ?? [])
      .filter((h) => h && typeof h.name === "string" && /^[A-Za-z0-9_-]+$/.test(h.name))
      .map((h) => ({
        name: h.name,
        ...(h.description ? { description: String(h.description) } : {}),
        required: Boolean(h.isRequired),
        secret: Boolean(h.isSecret),
        // A format like `Bearer {token}`, never a real value
        ...(typeof h.value === "string" && !h.isSecret ? { format: h.value } : {}),
      }));

    let auth = headers.some((h) => h.required) ? "key" : "unknown";
    if (probe) {
      const result = await probeServer(remote.url, remote.type === "sse" ? "sse" : "http");
      if (!result.up) {
        dropped.push(`${label}: ${remote.url} is down (${result.error ?? result.status})`);
        continue;
      }
      if (auth !== "key") auth = result.signIn ? "oauth" : result.status < 300 ? "none" : "unknown";
      console.log(`ok  ${pick.key.padEnd(20)} ${String(result.status).padEnd(4)} ${remote.url}`);
    }

    const iconProblem = await ensureIcon(pick.key, pick.icon, server.icons, pick.site);
    if (iconProblem) problems.push(iconProblem);

    servers.push({
      key: pick.key,
      registryName: server.name,
      version: server.version,
      title: pick.title || server.title || pick.key,
      description: pick.en || server.description || "",
      descriptionZh: pick.zh,
      category: pick.category,
      tags: pick.tags,
      url: remote.url,
      transport: remote.type === "sse" ? "sse" : "http",
      auth,
      headers,
      ...(server.websiteUrl ? { websiteUrl: server.websiteUrl } : {}),
    });
  }

  for (const line of dropped) console.warn(`DROP ${line}`);
  for (const line of problems) console.error(`ERR  ${line}`);
  console.log(`${servers.length} servers, ${dropped.length} dropped, ${problems.length} problems`);
  if (problems.length) process.exit(1);
  if (checkOnly) {
    process.exit(dropped.length ? 1 : 0);
  }

  const catalog = {
    source: "Official MCP Registry",
    sourceUrl: REGISTRY,
    license: "CC0-1.0",
    syncedAt: new Date().toISOString().slice(0, 10),
    servers,
  };
  await writeFile(OUT, `${JSON.stringify(catalog, null, 2)}\n`);
  // Icons of servers that left the catalog
  const kept = new Set(servers.map((s) => s.key));
  for (const file of await readdir(ICONS).catch(() => [])) {
    if (!kept.has(file.replace(/\.(png|svg)$/, ""))) await unlink(path.join(ICONS, file));
  }
  console.log(`wrote ${path.relative(ROOT, OUT)}`);
}

await main();
