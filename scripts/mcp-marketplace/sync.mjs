#!/usr/bin/env node
// Rebuilds the app's MCP catalog (packages/app/lib/mcpMarketplace.json) from the
// official MCP Registry, for the servers scripts/mcp-marketplace/curated.json picks.
//
//   node scripts/mcp-marketplace/sync.mjs            fetch, check, probe, write
//   node scripts/mcp-marketplace/sync.mjs --check    the same, but only report (exit 1 on a problem)
//   node scripts/mcp-marketplace/sync.mjs --no-probe skip calling the servers
//
// Registry data is CC0 (registry terms of service §10). See docs/mcp-marketplace.md.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CURATED = path.join(ROOT, "scripts/mcp-marketplace/curated.json");
const OUT = path.join(ROOT, "packages/app/lib/mcpMarketplace.json");
const REGISTRY = "https://registry.modelcontextprotocol.io";
const USER_AGENT = "offdesk-mcp-catalog-sync";

const args = new Set(process.argv.slice(2));
const checkOnly = args.has("--check");
const probe = !args.has("--no-probe");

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

function pickRemote(remotes) {
  const list = Array.isArray(remotes) ? remotes : [];
  return (
    list.find((r) => r.type === "streamable-http") ?? list.find((r) => r.type === "sse") ?? null
  );
}

async function main() {
  const curated = JSON.parse(await readFile(CURATED, "utf8")).servers;
  const problems = [];
  const dropped = [];
  const keys = new Set();
  const registryNames = new Set();
  const urls = new Set();
  const servers = [];

  for (const pick of curated) {
    const label = `${pick.key} (${pick.registry})`;
    if (!KEY_RE.test(pick.key)) problems.push(`${label}: bad key`);
    if (keys.has(pick.key)) problems.push(`${label}: duplicate key`);
    if (registryNames.has(pick.registry)) problems.push(`${label}: listed twice`);
    if (!CATEGORIES.has(pick.category)) problems.push(`${label}: unknown category ${pick.category}`);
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
  console.log(`wrote ${path.relative(ROOT, OUT)}`);
}

await main();
