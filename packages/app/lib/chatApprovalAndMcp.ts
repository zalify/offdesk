import type { AgentRunRequest } from "@offdesk/shared";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

export interface ApprovalPromptPreview {
  command: string;
  detail?: string;
  isFolderTrust: boolean;
}

export interface McpDisconnectDiagnostic {
  serverName: string | null;
  errorSummary: string;
  sourceMessageId?: string;
}

function cleanToolText(toolName: string | undefined, text: string): string {
  const trimmed = text.trim();
  if (
    toolName &&
    trimmed.toLowerCase().startsWith(`${toolName.toLowerCase()}:`)
  ) {
    return trimmed.slice(toolName.length + 1).trim();
  }
  return trimmed;
}

/**
 * Resolve the command/prompt text and neutral context note for an interactive
 * approval card (`PrecisionConfirmCard`). Prefers the Hub-provided request
 * prompt, falls back to the most recent tool invocation in the transcript, and
 * finally to a clear localized message.
 */
export function resolveApprovalPromptPreview(
  request: AgentRunRequest,
  transcriptMessages: readonly TerminalTranscriptMessage[],
  isZh: boolean,
): ApprovalPromptPreview {
  const isFolderTrust = request.source === "folder_trust";
  const explicitPrompt = request.prompt?.trim();
  if (explicitPrompt) {
    return {
      command: explicitPrompt,
      detail: isFolderTrust
        ? isZh
          ? "代理需要你确认信任此工作目录后才能继续执行。"
          : "The agent needs you to trust this workspace folder before continuing."
        : undefined,
      isFolderTrust,
    };
  }

  if (isFolderTrust) {
    return {
      command: isZh
        ? "Yes, I trust this folder"
        : "Yes, I trust this folder",
      detail: isZh
        ? "代理正在终端中等待你确认信任当前工作目录。"
        : "The agent is waiting in the terminal for folder trust confirmation.",
      isFolderTrust: true,
    };
  }

  // Look back from the tail of the transcript (before any newer user turn) for
  // the tool call that triggered this terminal confirmation prompt.
  for (let i = transcriptMessages.length - 1; i >= 0; i--) {
    const msg = transcriptMessages[i];
    if (!msg) continue;
    if (msg.role === "user") break;
    if (msg.role === "tool") {
      const arg = cleanToolText(msg.tool_name, msg.text);
      const formatted = msg.tool_name
        ? arg
          ? `${msg.tool_name}: ${arg}`
          : msg.tool_name
        : arg;
      if (formatted) {
        return {
          command: formatted,
          detail: isZh
            ? "代理正在终端中等待你确认是否允许执行此操作。"
            : "The agent is waiting in the terminal for your approval to run this action.",
          isFolderTrust: false,
        };
      }
    }
  }

  return {
    command: isZh
      ? "终端正在等待你确认是否继续执行操作"
      : "Terminal is waiting for your approval to proceed",
    detail: isZh
      ? "你可以直接点击下方按钮确认或拒绝，也可以打开终端查看完整提示。"
      : "Approve or decline below, or open the terminal to inspect the full prompt.",
    isFolderTrust: false,
  };
}

const MCP_ERROR_PATTERNS: readonly RegExp[] = [
  /\bmcp\b[^\n]{0,80}\b(?:not connected|disconnected|unavailable|unreachable|offline|closed|failed|timed?\s*out|unauthorized|unauthenticated|401|403|not found|not configured|not installed|refused)\b/i,
  /\b(?:not connected|disconnected|failed to connect|connection closed|transport closed|server not found|unknown server|unauthorized|authentication required)\b[^\n]{0,80}\bmcp\b/i,
  /mcp\s*(?:服务|服务器|工具|客户端)?[^\n]{0,24}(?:未连接|断开|连接失败|不可用|未配置|未授权|超时|失败)/i,
  /(?:未连接|断开|无法连接)[^\n]{0,24}mcp/i,
];

const MCP_SERVER_NAME_PATTERNS: readonly RegExp[] = [
  /mcp\s+server\s+[`'"]([a-z0-9._-]+)[`'"]/i,
  /server\s+[`'"]([a-z0-9._-]+)[`'"]\s+(?:is\s+)?(?:not connected|disconnected|failed|unavailable|not found)/i,
  /\bmcp__([a-z0-9_-]+)__/i,
  /[`'"]([a-z0-9._-]*mcp[a-z0-9._-]*)[`'"]/i,
];

function extractMcpServerName(text: string): string | null {
  for (const re of MCP_SERVER_NAME_PATTERNS) {
    const match = text.match(re);
    if (match?.[1]) return match[1];
  }
  return null;
}

const MCP_NON_ERROR_PROSE_PATTERN =
  /(?:如果|假如|若|不是|并非|当[^\n]{0,16}时|新增|修复|支持|检测|测试|展示[^\n]{0,16}报错|\bif\b|\bwhen\b|\bnot an? mcp\b|\bisn't\b[^\n]{0,16}\bmcp\b)/i;

function findMatchingMcpErrorLine(
  text: string,
  ignoreExplanatoryProse: boolean,
): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (!MCP_ERROR_PATTERNS.some((re) => re.test(line))) continue;
    if (ignoreExplanatoryProse && MCP_NON_ERROR_PROSE_PATTERN.test(line)) {
      continue;
    }
    return line.length > 220 ? `${line.slice(0, 217)}…` : line;
  }
  return null;
}

/**
 * Inspect the latest non-user turn (or sendError) for MCP disconnection / auth
 * failure errors so the chat pane can surface a clear error banner and a
 * one-click reconnect action.
 */
export function detectMcpDisconnectError(
  messages: readonly TerminalTranscriptMessage[],
  sendError?: string | null,
): McpDisconnectDiagnostic | null {
  if (sendError) {
    const matched = findMatchingMcpErrorLine(sendError, false);
    if (matched) {
      return {
        serverName: extractMcpServerName(sendError),
        errorSummary: matched,
      };
    }
  }

  // Only inspect messages from the latest turn (after the most recent user message)
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.role === "user") break;
    const text = msg.text?.trim();
    if (!text) continue;
    const matched = findMatchingMcpErrorLine(text, msg.role === "agent");
    if (matched) {
      return {
        serverName: extractMcpServerName(matched) ?? extractMcpServerName(text),
        errorSummary: matched,
        sourceMessageId: msg.id,
      };
    }
  }

  return null;
}

/**
 * Build the reconnect / setup command or prompt to send when the user clicks
 * "Connect MCP" on an MCP disconnection diagnostic card.
 */
export function buildMcpConnectPrompt(
  agentKind: string | undefined,
  serverName: string | null,
  isZh: boolean,
): string {
  const kind = (agentKind ?? "").toLowerCase();
  if (kind.includes("claude")) {
    return "/mcp";
  }
  const target = serverName ? ` (${serverName})` : "";
  if (kind.includes("codex")) {
    return isZh
      ? `请检查当前 MCP 工具${target}的连接状态（运行 \`codex mcp list\`），如果未连接 offdesk MCP 请先连接或给出登录指引，然后继续之前的任务。`
      : `Please check the MCP server${target} connection status (\`codex mcp list\`), reconnect or guide me through authenticating it, and then continue the previous task.`;
  }
  return isZh
    ? `请检查 MCP 工具${target}的连接状态并尝试重新连接，然后继续之前的任务。`
    : `Please check the MCP tool${target} connection status, reconnect it, and continue the previous task.`;
}
