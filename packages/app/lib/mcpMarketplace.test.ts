import { describe, expect, it } from "vitest";
import {
  MCP_CATALOG,
  MCP_CATALOG_BUILTIN,
  MCP_CATALOG_CATEGORIES,
  mcpCatalogAddedTo,
  mcpCatalogCounts,
  mcpCatalogIcon,
  mcpCatalogHeaderTemplate,
  mcpCatalogNeedsKey,
  mcpCatalogSpec,
  searchMcpCatalog,
  type McpCatalogEntry,
} from "./mcpMarketplace";
import { MCP_SERVER_NAME_RE, type McpAgentServers } from "./mcpServersApi";

const entry = (key: string): McpCatalogEntry => {
  const found = MCP_CATALOG.servers.find((s) => s.key === key);
  if (!found) throw new Error(`no ${key} in the catalog`);
  return found;
};

describe("the shipped catalog", () => {
  it("comes from the official registry, CC0", () => {
    expect(MCP_CATALOG.sourceUrl).toBe("https://registry.modelcontextprotocol.io");
    expect(MCP_CATALOG.license).toBe("CC0-1.0");
    expect(MCP_CATALOG.servers.length).toBeGreaterThanOrEqual(30);
  });

  it("has a name, description, https address and category on every entry", () => {
    for (const s of MCP_CATALOG.servers) {
      expect(s.key).toMatch(MCP_SERVER_NAME_RE);
      expect(s.title.trim()).not.toBe("");
      expect(s.description.trim()).not.toBe("");
      expect(s.descriptionZh?.trim()).toBeTruthy();
      expect(s.tags.length).toBeGreaterThan(0);
      expect(MCP_CATALOG_CATEGORIES).toContain(s.category);
      const url = new URL(s.url);
      expect(url.protocol).toBe("https:");
      expect(url.username + url.password).toBe("");
      expect(s.url).not.toMatch(/[{}]/);
    }
  });

  it("has no duplicate names or addresses", () => {
    const keys = MCP_CATALOG.servers.map((s) => s.key.toLowerCase());
    const urls = MCP_CATALOG.servers.map((s) => s.url.replace(/\/+$/, "").toLowerCase());
    const registry = MCP_CATALOG.servers.filter((s) => !s.builtin).map((s) => s.registryName);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(urls).size).toBe(urls.length);
    expect(new Set(registry).size).toBe(registry.length);
  });
});

describe("icons and Zalify's own servers", () => {
  it("ships an icon for every entry", () => {
    const missing = MCP_CATALOG.servers.filter((s) => !mcpCatalogIcon(s.key)).map((s) => s.key);
    expect(missing).toEqual([]);
  });

  it("builds in Zalify and Mogiu, signed in with OAuth", () => {
    expect(MCP_CATALOG_BUILTIN.map((s) => s.key)).toEqual(["zalify", "mogiu"]);
    expect(entry("zalify").url).toBe("https://app.zalify.com/api/mcp");
    expect(entry("mogiu").url).toBe("https://api.mogiu.com/api/v1/business/mcp");
    for (const s of MCP_CATALOG_BUILTIN) {
      expect(s.auth).toBe("oauth");
      expect(s.registryName).toBe("");
    }
  });

  it("finds them by what they do", () => {
    expect(searchMcpCatalog("达人")[0]?.key).toBe("mogiu");
    expect(searchMcpCatalog("广告").map((s) => s.key)).toContain("zalify");
    expect(searchMcpCatalog("", "marketing").map((s) => s.key)).toEqual(
      expect.arrayContaining(["zalify", "mogiu", "ahrefs"]),
    );
  });

  it("counts every entry once", () => {
    const counts = mcpCatalogCounts();
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(MCP_CATALOG.servers.length);
    expect(MCP_CATALOG_CATEGORIES.every((c) => counts[c] > 0)).toBe(true);
  });
});

describe("searchMcpCatalog", () => {
  it("finds by name first", () => {
    expect(searchMcpCatalog("git")[0]?.key).toBe("github");
    expect(searchMcpCatalog("Notion")[0]?.key).toBe("notion");
  });

  it("finds by description, tag, Chinese summary and category", () => {
    expect(searchMcpCatalog("postgres").map((s) => s.key)).toEqual(
      expect.arrayContaining(["supabase", "neon"]),
    );
    expect(searchMcpCatalog("payments").map((s) => s.key)).toContain("stripe");
    expect(searchMcpCatalog("支付").map((s) => s.key)).toContain("paypal");
    expect(searchMcpCatalog("数据库").map((s) => s.key)).toContain("supabase");
    expect(searchMcpCatalog("设计").map((s) => s.key)).toContain("figma");
  });

  it("needs every word to match, and filters by category", () => {
    expect(searchMcpCatalog("database postgres").every((s) => s.category === "cloud")).toBe(true);
    expect(searchMcpCatalog("", "docs").map((s) => s.key)).toContain("context7");
    expect(searchMcpCatalog("github", "docs")).toEqual([]);
    expect(searchMcpCatalog("zzzz-nothing")).toEqual([]);
  });

  it("keeps the catalog order without a query", () => {
    expect(searchMcpCatalog("  ")).toEqual(MCP_CATALOG.servers);
  });
});

describe("mcpCatalogAddedTo", () => {
  const agents = (servers: McpAgentServers["servers"]): McpAgentServers[] => [
    { agent: "claude", installed: true, servers },
    { agent: "codex", installed: true, servers: [] },
  ];

  it("matches the same address, ignoring a trailing slash and case", () => {
    const linear = entry("linear");
    expect(
      mcpCatalogAddedTo(
        linear,
        agents([{ name: "my-linear", transport: "http", url: "https://MCP.linear.app/mcp/", enabled: true }]),
      ),
    ).toEqual(["claude"]);
  });

  it("matches the same name, and nothing else", () => {
    const sentry = entry("sentry");
    expect(
      mcpCatalogAddedTo(sentry, agents([{ name: "Sentry", transport: "stdio", command: "npx", enabled: true }])),
    ).toEqual(["claude"]);
    expect(
      mcpCatalogAddedTo(sentry, agents([{ name: "other", transport: "http", url: "https://example.com/mcp", enabled: true }])),
    ).toEqual([]);
  });
});

describe("adding from the catalog", () => {
  it("adds an OAuth server with its address only", () => {
    const notion = entry("notion");
    expect(mcpCatalogNeedsKey(notion)).toBe(false);
    expect(mcpCatalogSpec(notion)).toEqual({
      transport: "http",
      url: "https://mcp.notion.com/mcp",
      headers: {},
    });
  });

  it("asks for the key of a server that needs one", () => {
    const keyed: McpCatalogEntry = {
      ...entry("notion"),
      auth: "key",
      headers: [
        { name: "Authorization", required: true, secret: true },
        { name: "X-Api-Key", required: true, secret: true, format: "Token {key}" },
        { name: "X-Optional", required: false, secret: false },
      ],
    };
    expect(mcpCatalogNeedsKey(keyed)).toBe(true);
    expect(mcpCatalogHeaderTemplate(keyed)).toBe("Authorization: Bearer \nX-Api-Key: Token ");
  });
});
