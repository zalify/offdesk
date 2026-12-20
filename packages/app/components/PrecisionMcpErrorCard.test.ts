import { describe, expect, it } from "vitest";
import type { McpServersSnapshot } from "@/lib/mcpServersApi";
import { mcpAgentOf, mcpSnapshotResolves } from "./PrecisionMcpErrorCard.web";

const snapshot = (checked: boolean): McpServersSnapshot => ({
  checked,
  agents: [
    {
      agent: "claude",
      installed: true,
      servers: [{ name: "offdesk", transport: "http", enabled: true, health: "connected" }],
    },
    {
      agent: "codex",
      installed: true,
      servers: [{ name: "offdesk", transport: "http", enabled: true, health: "failed" }],
    },
  ],
});

describe("mcpAgentOf", () => {
  it("maps a conversation's agent to the MCP config it uses", () => {
    expect(mcpAgentOf("Claude Code")).toBe("claude");
    expect(mcpAgentOf("codex")).toBe("codex");
    expect(mcpAgentOf("gemini")).toBeNull();
    expect(mcpAgentOf(null)).toBeNull();
  });
});

describe("mcpSnapshotResolves", () => {
  it("is fixed only from a checked snapshot", () => {
    expect(mcpSnapshotResolves(snapshot(false), "offdesk", "claude")).toBe(false);
    expect(mcpSnapshotResolves(undefined, "offdesk", "claude")).toBe(false);
  });
  it("looks at the conversation's agent only", () => {
    expect(mcpSnapshotResolves(snapshot(true), "offdesk", "claude")).toBe(true);
    expect(mcpSnapshotResolves(snapshot(true), "offdesk", "codex")).toBe(false);
    expect(mcpSnapshotResolves(snapshot(true), "offdesk", null)).toBe(false);
  });
});
