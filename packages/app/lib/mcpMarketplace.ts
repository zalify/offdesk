// The MCP catalog: hosted MCP servers from the official MCP Registry, picked in
// scripts/mcp-marketplace/curated.json, plus Zalify's own servers (builtin), written to
// mcpMarketplace.json by scripts/mcp-marketplace/sync.mjs (docs/mcp-marketplace.md).
// Shipped with the app, icons included, so it works offline and on any Hub.

import catalogJson from "./mcpMarketplace.json";
import type { McpAgentServers, McpServerSpec } from "./mcpServersApi";

export type McpCatalogCategory =
  | "dev"
  | "productivity"
  | "observability"
  | "docs"
  | "cloud"
  | "design"
  | "media"
  | "marketing"
  | "commerce"
  | "web";

/**
 * How a server lets the agent in: `oauth` signs in in the browser after adding,
 * `key` needs a header (an API key) when adding, `none` works as is.
 */
export type McpCatalogAuth = "oauth" | "key" | "none" | "unknown";

export interface McpCatalogHeader {
  name: string;
  description?: string;
  required: boolean;
  secret: boolean;
  /** A format such as `Bearer {token}`, never a value. */
  format?: string;
}

export interface McpCatalogEntry {
  /** The name it is added under (`github`). */
  key: string;
  /** Empty for Zalify's own servers, which aren't in the registry. */
  registryName: string;
  /** Made by Zalify (Zalify, Mogiu): shown first, under its own heading. */
  builtin?: boolean;
  version?: string;
  title: string;
  description: string;
  descriptionZh?: string;
  category: McpCatalogCategory;
  tags: string[];
  url: string;
  transport: "http" | "sse";
  auth: McpCatalogAuth;
  headers: McpCatalogHeader[];
  websiteUrl?: string;
}

export interface McpCatalog {
  source: string;
  sourceUrl: string;
  license: string;
  syncedAt: string;
  servers: McpCatalogEntry[];
}

export const MCP_CATALOG = catalogJson as McpCatalog;

export const MCP_CATALOG_CATEGORIES: readonly McpCatalogCategory[] = [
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
];

const CATEGORY_LABEL: Record<McpCatalogCategory, { zh: string; en: string }> = {
  dev: { zh: "开发", en: "Development" },
  productivity: { zh: "协作办公", en: "Productivity" },
  observability: { zh: "监控分析", en: "Monitoring" },
  docs: { zh: "文档知识", en: "Docs" },
  cloud: { zh: "云服务", en: "Cloud" },
  design: { zh: "设计", en: "Design" },
  media: { zh: "音视频", en: "Media" },
  marketing: { zh: "营销", en: "Marketing" },
  commerce: { zh: "支付金融", en: "Payments" },
  web: { zh: "搜索抓取", en: "Web" },
};

// Icons sit next to the code (scripts/mcp-marketplace/sync.mjs fetches them), so Vite
// fingerprints them and the app never asks a third party for a logo.
const ICON_URLS = import.meta.glob<string>("../assets/mcp-icons/*.{png,svg}", {
  eager: true,
  query: "?url",
  import: "default",
});
const ICON_BY_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(ICON_URLS).map(([file, url]) => [
    file.replace(/^.*\//, "").replace(/\.(png|svg)$/, ""),
    url,
  ]),
);

/** The entry's logo, bundled with the app; undefined if it has none. */
export function mcpCatalogIcon(key: string): string | undefined {
  return ICON_BY_KEY[key];
}

/** Zalify's own servers, first on the catalog page. */
export const MCP_CATALOG_BUILTIN: readonly McpCatalogEntry[] = MCP_CATALOG.servers.filter(
  (e) => e.builtin,
);

/** How many entries each category holds. */
export function mcpCatalogCounts(
  entries: readonly McpCatalogEntry[] = MCP_CATALOG.servers,
): Record<McpCatalogCategory, number> {
  const counts = Object.fromEntries(MCP_CATALOG_CATEGORIES.map((c) => [c, 0])) as Record<
    McpCatalogCategory,
    number
  >;
  for (const e of entries) counts[e.category] += 1;
  return counts;
}

export function mcpCatalogCategoryLabel(category: McpCatalogCategory, isZh: boolean): string {
  return CATEGORY_LABEL[category][isZh ? "zh" : "en"];
}

function haystack(entry: McpCatalogEntry): string {
  const category = CATEGORY_LABEL[entry.category];
  let host = "";
  try {
    host = new URL(entry.url).host;
  } catch {
    /* kept empty */
  }
  return [
    entry.key,
    entry.title,
    entry.description,
    entry.descriptionZh ?? "",
    ...entry.tags,
    category.zh,
    category.en,
    host,
  ]
    .join("\n")
    .toLowerCase();
}

/**
 * Entries matching every word of `query` (name, description in either language,
 * tags, category, host), names that start with the query first. An empty query
 * keeps the catalog's order.
 */
export function searchMcpCatalog(
  query: string,
  category: McpCatalogCategory | null = null,
  entries: readonly McpCatalogEntry[] = MCP_CATALOG.servers,
): McpCatalogEntry[] {
  const inCategory = category ? entries.filter((e) => e.category === category) : [...entries];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return inCategory;
  const q = words.join(" ");
  const rank = (e: McpCatalogEntry) => {
    const title = e.title.toLowerCase();
    if (e.key === q || title === q) return 0;
    if (e.key.startsWith(q) || title.startsWith(q)) return 1;
    if (e.key.includes(q) || title.includes(q)) return 2;
    return 3;
  };
  return inCategory
    .filter((e) => {
      const text = haystack(e);
      return words.every((w) => text.includes(w));
    })
    .map((e, i) => ({ e, i, r: rank(e) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.e);
}

function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

/** The agents that already have this server: same address, or its name. */
export function mcpCatalogAddedTo(
  entry: McpCatalogEntry,
  agents: readonly McpAgentServers[],
): McpAgentServers["agent"][] {
  return agents
    .filter((a) =>
      a.servers.some(
        (s) =>
          s.name.toLowerCase() === entry.key.toLowerCase() ||
          (s.transport !== "stdio" && s.url !== undefined && sameUrl(s.url, entry.url)),
      ),
    )
    .map((a) => a.agent);
}

/** Needs a key typed in before it can be added: open the form instead of adding. */
export function mcpCatalogNeedsKey(entry: McpCatalogEntry): boolean {
  return entry.auth === "key" || entry.headers.some((h) => h.required);
}

/** What adding it in one tap sends: the address, no headers. */
export function mcpCatalogSpec(entry: McpCatalogEntry): McpServerSpec {
  return { transport: entry.transport, url: entry.url, headers: {} };
}

/** The headers box's starting text for a server that needs a key: `Authorization: Bearer `. */
export function mcpCatalogHeaderTemplate(entry: McpCatalogEntry): string {
  return entry.headers
    .filter((h) => h.required)
    .map((h) => {
      const prefix = h.format?.replace(/\{[^}]*\}.*$/, "") ?? "";
      return `${h.name}: ${prefix || (h.name.toLowerCase() === "authorization" ? "Bearer " : "")}`;
    })
    .join("\n");
}
