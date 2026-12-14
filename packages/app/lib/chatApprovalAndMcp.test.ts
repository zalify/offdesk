import { describe, expect, it } from "vitest";
import type { AgentRunRequest } from "@offdesk/shared";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";
import {
  buildMcpConnectPrompt,
  detectMcpDisconnectError,
  resolveApprovalPromptPreview,
} from "./chatApprovalAndMcp";

function makeRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    id: "req-1",
    kind: "approval",
    options: [],
    source: "screen",
    created_at_ms: 1_000,
    ...overrides,
  };
}

function makeMsg(
  overrides: Partial<TerminalTranscriptMessage>,
): TerminalTranscriptMessage {
  return {
    id: "m1",
    role: "tool",
    text: "",
    at_ms: 1_000,
    ...overrides,
  };
}

describe("resolveApprovalPromptPreview", () => {
  it("prefers explicit request.prompt when provided", () => {
    const preview = resolveApprovalPromptPreview(
      makeRequest({ prompt: "rm -rf /tmp/foo" }),
      [],
      true,
    );
    expect(preview.command).toBe("rm -rf /tmp/foo");
    expect(preview.isFolderTrust).toBe(false);
  });

  it("extracts the latest tool call from the current turn when prompt is null", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "导出 PDF" }),
      makeMsg({
        id: "t1",
        role: "tool",
        tool_name: "exec_command",
        text: "exec_command: node tmp/pdfs/odk/print.cjs",
      }),
    ];
    const preview = resolveApprovalPromptPreview(
      makeRequest(),
      messages,
      true,
    );
    expect(preview.command).toBe("exec_command: node tmp/pdfs/odk/print.cjs");
    expect(preview.detail).toContain("确认");
  });

  it("does not leak tool calls from earlier turns before the latest user message", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "t0", role: "tool", tool_name: "Bash", text: "ls -la" }),
      makeMsg({ id: "u1", role: "user", text: "next step" }),
    ];
    const preview = resolveApprovalPromptPreview(
      makeRequest(),
      messages,
      false,
    );
    expect(preview.command).toContain("waiting for your approval");
  });

  it("formats folder_trust approvals distinctly", () => {
    const preview = resolveApprovalPromptPreview(
      makeRequest({ source: "folder_trust" }),
      [],
      true,
    );
    expect(preview.isFolderTrust).toBe(true);
    expect(preview.command).toBe("Yes, I trust this folder");
  });
});

describe("detectMcpDisconnectError", () => {
  it("detects English MCP disconnect errors and extracts server name", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "check tasks" }),
      makeMsg({
        id: "t1",
        role: "tool",
        tool_name: "mcp__offdesk__list_tasks",
        text: "Error: MCP server 'offdesk' is not connected (transport closed)",
      }),
    ];
    const diag = detectMcpDisconnectError(messages);
    expect(diag).not.toBeNull();
    expect(diag?.serverName).toBe("offdesk");
    expect(diag?.errorSummary).toContain("not connected");
  });

  it("detects Chinese MCP disconnect errors in agent replies", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "同步任务" }),
      makeMsg({
        id: "a1",
        role: "agent",
        text: "当前 MCP 工具未连接，无法拉取云端任务列表。",
      }),
    ];
    const diag = detectMcpDisconnectError(messages);
    expect(diag).not.toBeNull();
    expect(diag?.errorSummary).toContain("MCP 工具未连接");
  });

  it("ignores MCP errors from previous turns once a newer user message exists", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({
        id: "a0",
        role: "agent",
        text: "MCP server 'offdesk' is disconnected",
      }),
      makeMsg({ id: "u1", role: "user", text: "thanks, try again" }),
      makeMsg({ id: "a1", role: "agent", text: "All good now!" }),
    ];
    expect(detectMcpDisconnectError(messages)).toBeNull();
  });

  it("does not false-positive on hypothetical or explanatory agent prose about MCP", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "为什么卡住了？" }),
      makeMsg({
        id: "a1",
        role: "agent",
        text: "不是 MCP 未连接，而是 Codex 正在等待确认。如果以后遇到 MCP 未连接报错，聊天流里也会直接展示错误信息。",
      }),
    ];
    expect(detectMcpDisconnectError(messages)).toBeNull();
  });
});

describe("buildMcpConnectPrompt", () => {
  it("returns /mcp for Claude sessions", () => {
    expect(buildMcpConnectPrompt("claude", "offdesk", true)).toBe("/mcp");
  });

  it("returns codex mcp check prompt for Codex sessions", () => {
    const prompt = buildMcpConnectPrompt("codex", "offdesk", true);
    expect(prompt).toContain("codex mcp list");
    expect(prompt).toContain("offdesk");
  });
});
