// The MCP catalog: hosted MCP servers from the official MCP Registry, picked in
// scripts/mcp-marketplace/curated.json and written to mcpMarketplace.json by
// scripts/mcp-marketplace/sync.mjs (docs/mcp-marketplace.md). Shipped with the app,
// so search works offline and on any Hub.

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
  registryName: string;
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
  commerce: { zh: "支付营销", en: "Business" },
  web: { zh: "搜索抓取", en: "Web" },
};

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
