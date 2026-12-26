import { describe, expect, it } from "vitest";
import type { AgentRunRequest } from "@offdesk/shared";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";
import {
  detectMcpDisconnectError,
  isMcpDiagnosticResolved,
  mcpDiagnosticKey,
  mcpToolServer,
  approvalQuestion,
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
  const ask = (preview: ReturnType<typeof resolveApprovalPromptPreview>) =>
    approvalQuestion(preview, true);

  it("prefers what the request says", () => {
    const shell = resolveApprovalPromptPreview(makeRequest({ prompt: "Bash: rm -rf /tmp/foo" }), []);
    expect(shell).toEqual({ command: "rm -rf /tmp/foo", isShell: true, isFolderTrust: false });
    expect(ask(shell)).toBe("要运行这条命令，可以吗？");
    const edit = resolveApprovalPromptPreview(makeRequest({ prompt: "Edit: src/app.ts" }), []);
    expect(edit).toMatchObject({ command: "Edit: src/app.ts", isShell: false });
    expect(ask(edit)).toBe("要做这一步，可以吗？");
  });

  it("takes this turn's last tool call when the request says nothing", () => {
    const preview = resolveApprovalPromptPreview(makeRequest(), [
      makeMsg({ id: "u1", role: "user", text: "导出 PDF" }),
      makeMsg({ id: "t1", tool_name: "exec_command", text: "exec_command: node print.cjs" }),
    ]);
    expect(preview).toMatchObject({ command: "node print.cjs", isShell: true });
  });

  it("does not take a tool call from before the person's last message", () => {
    const preview = resolveApprovalPromptPreview(makeRequest(), [
      makeMsg({ id: "t0", tool_name: "Bash", text: "ls -la" }),
      makeMsg({ id: "u1", role: "user", text: "next step" }),
    ]);
    expect(preview.command).toBe("");
    expect(ask(preview)).toBe("有一步操作等你允许");
  });

  it("asks about trusting a folder as that", () => {
    const preview = resolveApprovalPromptPreview(makeRequest({ source: "folder_trust" }), []);
    expect(preview).toEqual({ command: "", isShell: false, isFolderTrust: true });
    expect(ask(preview)).toBe("要不要信任这个文件夹？");
  });
});

describe("detectMcpDisconnectError", () => {
  it("detects English MCP disconnect errors and extracts server name", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "check tasks" }),
      makeMsg({ id: "t1", role: "tool", tool_name: "mcp__offdesk__list_tasks", text: "list_tasks" }),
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
      makeMsg({ id: "t1", role: "tool", tool_name: "mcp__offdesk__list_tasks", text: "list_tasks" }),
      makeMsg({
        id: "a1",
        role: "agent",
        text: "当前 MCP 工具未连接，无法拉取云端任务列表。",
      }),
    ];
    const diag = detectMcpDisconnectError(messages);
    expect(diag).not.toBeNull();
    expect(diag?.errorSummary).toContain("MCP 工具未连接");
    expect(diag?.serverName).toBe("offdesk");
    expect(diag?.sourceMessageId).toBe("a1");
  });

  it("reports a send that failed with an MCP error, without an MCP call", () => {
    const diag = detectMcpDisconnectError(
      [makeMsg({ id: "u1", role: "user", text: "hi" })],
      "MCP server 'offdesk' is not connected",
    );
    expect(diag?.serverName).toBe("offdesk");
    expect(diag?.sourceMessageId).toBeUndefined();
  });

  it("names the server the error names when the turn called it", () => {
    const diag = detectMcpDisconnectError([
      makeMsg({ id: "u1", role: "user", text: "go" }),
      makeMsg({ id: "t1", role: "tool", tool_name: "mcp__offdesk__list_tasks", text: "" }),
      makeMsg({ id: "t2", role: "tool", tool_name: "mcp__claude_ai_Gmail__search_threads", text: "" }),
      makeMsg({ id: "a1", role: "agent", text: "Error: MCP server 'offdesk' is not connected" }),
    ]);
    expect(diag?.serverName).toBe("offdesk");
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

  // OFF-186: the agent explaining an MCP problem, with no MCP call in the turn
  it("does not fire on a reply that only talks about an MCP startup failure", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "你能看到 offdesk 的任务吗？" }),
      makeMsg({ id: "t1", role: "tool", tool_name: "ToolSearch", text: "ToolSearch: offdesk" }),
      makeMsg({
        id: "a1",
        role: "agent",
        text:
          "The offdesk MCP server isn't available in this session: its startup connection failed, so its tools never loaded.\n" +
          "Typing `/mcp` here should reconnect it; then ask me again.",
      }),
    ];
    expect(detectMcpDisconnectError(messages)).toBeNull();
  });

  it("does not fire on a Bash command whose comment text mentions MCP", () => {
    const messages: TerminalTranscriptMessage[] = [
      makeMsg({ id: "u1", role: "user", text: "继续" }),
      makeMsg({
        id: "t1",
        role: "tool",
        tool_name: "Bash",
        text: 'Bash: offdesk cloud comment OFF-183 "PR #1187 已开：MCP 服务支持编辑地址和停用，MCP 连接失败时对话卡片跳到 MCP 服务修复"',
      }),
      makeMsg({ id: "a1", role: "agent", text: "已在 OFF-183 下评论 PR 链接。" }),
    ];
    expect(detectMcpDisconnectError(messages)).toBeNull();
  });
});

describe("mcpToolServer", () => {
  it("reads the server from an MCP tool name", () => {
    expect(mcpToolServer("mcp__offdesk__create_task")).toBe("offdesk");
    expect(mcpToolServer("mcp__claude_ai_Gmail__search_threads")).toBe("claude_ai_Gmail");
    expect(mcpToolServer("Bash")).toBeNull();
  });
});

describe("mcpDiagnosticKey", () => {
  it("keys a card by its reply, or by the failed send", () => {
    expect(mcpDiagnosticKey({ serverName: null, errorSummary: "x", sourceMessageId: "m9" })).toBe("msg:m9");
    expect(mcpDiagnosticKey({ serverName: null, errorSummary: "boom" })).toBe("send:boom");
  });
});

describe("isMcpDiagnosticResolved", () => {
  const servers = [
    { name: "offdesk", enabled: true, health: "connected" as const },
    { name: "zalify", enabled: true, health: "failed" as const },
    { name: "old", enabled: false, health: "failed" as const },
  ];
  it("looks at the named server only", () => {
    expect(isMcpDiagnosticResolved("offdesk", servers)).toBe(true);
    expect(isMcpDiagnosticResolved("zalify", servers)).toBe(false);
  });
  it("needs every agent's entry of the server connected", () => {
    expect(
      isMcpDiagnosticResolved("offdesk", [
        ...servers,
        { name: "offdesk", enabled: true, health: "needs_auth" },
      ]),
    ).toBe(false);
  });
  it("matches Claude Code's tool-name form of a server name", () => {
    expect(
      isMcpDiagnosticResolved("my_server", [{ name: "my.server", enabled: true, health: "connected" }]),
    ).toBe(true);
  });
  it("is not fixed when the check doesn't list the server", () => {
    expect(isMcpDiagnosticResolved("claude_ai_Gmail", servers)).toBe(false);
  });
  it("without a name, needs every enabled server connected", () => {
    expect(isMcpDiagnosticResolved(null, servers)).toBe(false);
    expect(isMcpDiagnosticResolved(null, servers.filter((s) => s.name !== "zalify"))).toBe(true);
    expect(isMcpDiagnosticResolved(null, [])).toBe(false);
  });
});
