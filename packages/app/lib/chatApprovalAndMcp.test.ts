import { describe, expect, it } from "vitest";
import type { AgentRunRequest } from "@offdesk/shared";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";
import {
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
        id: "a1",
        role: "agent",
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

  it("detects sign-in failures, a moved server and being told to type /mcp", () => {
    const turn = (text: string) => [
      makeMsg({ id: "u1", role: "user", text: "把方案存到 Offdesk" }),
      makeMsg({ id: "t1", role: "tool", tool_name: "mcp__offdesk__create_doc", text: "create_doc: 方案" }),
      makeMsg({ id: "a1", role: "agent", text }),
    ];
    const moved = detectMcpDisconnectError(
      turn(
        "Error: Protected resource https://app.offdesk.so/api/mcp does not match expected https://offdesk.so/api/mcp (or origin)",
      ),
    );
    expect(moved?.serverName).toBe("offdesk");
    expect(
      detectMcpDisconnectError(turn("MCP server 'offdesk' needs authentication")),
    ).not.toBeNull();
    expect(
      detectMcpDisconnectError(turn("Offdesk MCP 写入失败：授权地址对不上，需要重新授权。")),
    ).not.toBeNull();
    expect(
      detectMcpDisconnectError(turn("请在终端里输入 /mcp 重新登录 offdesk。")),
    ).not.toBeNull();
  });

  it("ignores the agent's own tool calls that mention MCP errors", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "继续" }),
      makeMsg({
        id: "t1",
        role: "tool",
        tool_name: "Bash",
        text: 'Bash: offdesk cloud comment OFF-183 "PR 已开：对话里 MCP 授权失败的卡片按钮改为跳转 MCP 服务页"',
      }),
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
