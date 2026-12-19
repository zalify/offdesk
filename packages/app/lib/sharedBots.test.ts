import { describe, expect, it } from "vitest";
import { formatShareUsage, parseHosts, parseMcpServers } from "./botSharesApi";
import { matchCloudWebRoute } from "./cloudWebRouter";
import { createSharedBotsApi, waitingRequest, type SharedConversation } from "./sharedBotsCloudApi";

describe("shared Bots: the person's share form", () => {
  it("reads hosts from any separator, once each, lower case", () => {
    expect(parseHosts("Shop.myshopify.com, cdn.shopify.com\ncdn.shopify.com ")).toEqual([
      "shop.myshopify.com",
      "cdn.shopify.com",
    ]);
    expect(parseHosts("  ")).toEqual([]);
  });

  it("takes MCP servers bare or wrapped in mcpServers, and refuses the rest", () => {
    expect(parseMcpServers("")).toEqual({});
    const server = { type: "http", url: "https://x/mcp", headers: { Authorization: "Bearer {{vault:SHOP}}" } };
    expect(parseMcpServers(JSON.stringify({ shop: server }))).toEqual({ shop: server });
    expect(parseMcpServers(JSON.stringify({ mcpServers: { shop: server } }))).toEqual({ shop: server });
    expect(parseMcpServers("{nope")).toEqual({ error: "not_json" });
    expect(parseMcpServers("[]")).toEqual({ error: "not_object" });
    expect(parseMcpServers(JSON.stringify({ "bad name": server }))).toEqual({ error: "bad_name" });
  });

  it("shows usage against the limit", () => {
    const usage = { share_id: "s", conversations: 2, input_tokens: 1, output_tokens: 1, est_usd: 1.234, monthly_usd: 20, since_ms: 0 };
    expect(formatShareUsage(usage, 20)).toBe("$1.23 / $20");
    expect(formatShareUsage(null, null)).toBe("$0.00");
  });
});

describe("shared Bots: the member's side", () => {
  it("routes /bots/:id to the shared Bot", () => {
    expect(matchCloudWebRoute("/bots/share-1", "")).toEqual({ kind: "shared-bot", id: "share-1" });
  });

  it("waits on the member only for an unanswered request of a live conversation", () => {
    const base: SharedConversation = {
      id: "r", shareId: "s", status: "waiting", label: null, startedAt: "", updatedAt: "", endedAt: null,
      request: { id: "q1", kind: "approval" },
    };
    expect(waitingRequest(base)?.id).toBe("q1");
    expect(waitingRequest({ ...base, request: { id: "q1", answer_sent_at_ms: 5 } })).toBeNull();
    expect(waitingRequest({ ...base, endedAt: "2026-12-19T00:00:00Z" })).toBeNull();
  });

  it("sends a file in parts and picks up from where Cloud got to after a failed part", async () => {
    const calls: string[] = [];
    let failOnce = true;
    const fetcher = async (url: string, init?: RequestInit) => {
      const path = url.replace("https://cloud.test", "");
      calls.push(`${init?.method} ${path}`);
      const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (path.endsWith("/uploads") && init?.method === "POST") return ok({ uploadId: "u1", partBytes: 4, parts: 3 }, 201);
      if (path.endsWith("/parts/1") && failOnce) {
        failOnce = false;
        return ok({ error: "network" }, 502);
      }
      if (path.includes("/parts/")) return ok({ received: 0 });
      if (init?.method === "GET") return ok({ nextPart: 2 }); // part 1 had arrived after all
      if (path.endsWith("/end")) return ok({ path: "/Users/me/Offdesk/shared/v/dad/uploads/a.mov", size: 10 }, 201);
      return ok({}, 404);
    };
    const api = createSharedBotsApi("https://cloud.test", fetcher);
    const progress: number[] = [];
    const file = Object.assign(new Blob(["0123456789"]), { name: "a.mov" });
    const saved = await api.upload("run-1", file, (p) => progress.push(p.sent));
    expect(saved.path).toContain("/uploads/a.mov");
    expect(calls.filter((c) => c.startsWith("PUT"))).toEqual([
      "PUT /api/shared-runs/run-1/uploads/u1/parts/0",
      "PUT /api/shared-runs/run-1/uploads/u1/parts/1",
      "PUT /api/shared-runs/run-1/uploads/u1/parts/2",
    ]);
    expect(progress).toEqual([4, 10]);
  });
});
