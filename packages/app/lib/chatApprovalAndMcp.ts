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
  // Sign-in trouble: an expired or refused token, a server that moved
  /\bmcp\b[^\n]{0,80}\b(?:needs? (?:re-?)?auth\w*|re-?authenticat\w*|auth\w* (?:failed|expired|required)|token (?:expired|invalid)|invalid_token|protected resource)/i,
  /\bprotected resource\b[^\n]{0,160}\bdoes not match\b/i,
  /mcp[^\n]{0,40}(?:重新授权|授权失败|授权过期|授权地址|需要授权|需授权|登录过期|认证失败)/i,
  /(?:重新授权|授权失败|授权过期|授权地址[^\n]{0,8}(?:不匹配|对不上))[^\n]{0,40}mcp/i,
  // Told to type /mcp: only read in a turn whose MCP call failed (see below)
  /(?:运行|输入|执行|\brun\b|\btype\b)\s*[`'"]?\/mcp\b/i,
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
 * Inspect the latest turn (or sendError) for MCP disconnection / auth failures so
 * the chat pane can show an error card with a way to fix it.
 *
 * Only real failures count, never words: a send that failed with an MCP error, or
 * a reply that reports an error in a turn that actually called an MCP server's tool
 * (`mcp__<server>__…`). An agent that only talks about MCP (explains a startup
 * failure, tells you to type `/mcp`, writes "MCP" in a comment or a commit message)
 * makes no card: there is no MCP call in that turn to have failed.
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

  // Only the latest turn (after the most recent user message). Tool messages are the
  // calls the agent made (their arguments), never results: an error there is text the
  // agent wrote (a commit message, a comment). The turn's `mcp__<server>__…` call is
  // what makes a reported error an MCP failure, and says which server it was.
  const turnServers: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || msg.role === "user") break;
    const server = msg.role === "tool" && msg.tool_name ? mcpToolServer(msg.tool_name) : null;
    if (server) turnServers.push(server);
  }
  const latestServer = turnServers[0];
  if (!latestServer) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.role === "user") break;
    if (msg.role !== "agent") continue;
    const text = msg.text?.trim();
    if (!text) continue;
    const matched = findMatchingMcpErrorLine(text, true);
    if (matched) {
      // The server the error names, when the turn called it; else the latest one called
      const named = extractMcpServerName(matched);
      const called = named
        ? turnServers.find((server) => normalizeMcpName(server) === normalizeMcpName(named))
        : undefined;
      return {
        serverName: called ?? latestServer,
        errorSummary: matched,
        sourceMessageId: msg.id,
      };
    }
  }

  return null;
}

/** The server of an MCP tool call (`mcp__offdesk__create_task` → `offdesk`). */
export function mcpToolServer(toolName: string): string | null {
  return toolName.match(/^mcp__([a-z0-9_-]+?)__/i)?.[1] ?? null;
}

/** A card's identity in its conversation: the reply it came from, or the failed send. */
export function mcpDiagnosticKey(diag: McpDisconnectDiagnostic): string {
  return diag.sourceMessageId ? `msg:${diag.sourceMessageId}` : `send:${diag.errorSummary}`;
}

/** Claude Code's form of a server name in its tool names: `claude.ai Gmail` → `claude_ai_Gmail`. */
function normalizeMcpName(name: string): string {
  return name.replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
}

export interface McpHealthEntry {
  name: string;
  enabled: boolean;
  health?: "connected" | "needs_auth" | "failed" | "unknown";
}

/**
 * Whether a computer's checked MCP servers show the card's problem as fixed: the
 * named server (each agent's entry of it) is connected, or, with no name, every
 * enabled server is. A server the check doesn't list is not known to be fixed.
 */
export function isMcpDiagnosticResolved(
  serverName: string | null,
  servers: readonly McpHealthEntry[],
): boolean {
  if (serverName) {
    const want = normalizeMcpName(serverName);
    const named = servers.filter((s) => normalizeMcpName(s.name) === want);
    return named.length > 0 && named.every((s) => s.health === "connected");
  }
  const enabled = servers.filter((s) => s.enabled);
  return enabled.length > 0 && enabled.every((s) => s.health === "connected");
}
