/** Starting a conversation from the 新对话 page: what is suggested, and what the choices are. */
import type { InstalledAgent, LocalAgentTaskRecord } from "@offdesk/shared";
import { deriveThreadTitleFromText } from "./threadTitleAndRecap";

/** A tool that a conversation without an Agent runs in. */
export type NewChatTool = "claude" | "codex" | "antigravity";

const TOOLS: readonly { id: NewChatTool; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
];

function toolOf(kind: string | null | undefined): NewChatTool | null {
  const raw = (kind ?? "").toLowerCase();
  if (raw.includes("claude")) return "claude";
  if (raw.includes("codex")) return "codex";
  if (raw.includes("antigravity") || raw === "agy") return "antigravity";
  return null;
}

/** The tools on that computer; all of them while it hasn't said which. */
export function newChatTools(
  installed: readonly Pick<InstalledAgent, "agent">[] | null | undefined,
): { id: NewChatTool; label: string }[] {
  const has = TOOLS.filter((tool) => installed?.some((item) => item.agent === tool.id));
  return has.length > 0 ? has : [...TOOLS];
}

type StartedChat = Pick<LocalAgentTaskRecord, "id" | "agentKind" | "machineId" | "cwd" | "createdAt">;

const newestFirst = (chats: readonly StartedChat[]) =>
  [...chats].sort((a, b) => b.createdAt - a.createdAt);

/** The tool of the last conversation started without an Agent. */
export function lastNewChatTool(
  chats: readonly StartedChat[],
  /** The conversations of Agents: they run in the Agent's tool. */
  agentChatIds: ReadonlySet<string>,
): NewChatTool | null {
  for (const chat of newestFirst(chats)) {
    const tool = agentChatIds.has(chat.id) ? null : toolOf(chat.agentKind);
    if (tool) return tool;
  }
  return null;
}

/** The folders used on that computer, the last one first. */
export function newChatFolders(
  chats: readonly StartedChat[],
  machineId: string,
  limit = 6,
): string[] {
  const out: string[] = [];
  for (const chat of newestFirst(chats)) {
    const cwd = chat.cwd?.trim().replace(/(.)\/+$/, "$1");
    if (!cwd || chat.machineId !== machineId || out.includes(cwd)) continue;
    out.push(cwd);
    if (out.length >= limit) break;
  }
  return out;
}

/** `/Users/sam/work/shop` → `shop`. */
export function folderName(cwd: string, isZh: boolean): string {
  const name = cwd.split("/").filter(Boolean).pop();
  return !name || name === "~" ? (isZh ? "主目录" : "Home") : name;
}

/** What the conversation is called until it gets a name: how the first message starts. */
export function newChatTitle(text: string): string | undefined {
  const line = text.trim().split("\n", 1)[0].trim();
  return deriveThreadTitleFromText(text) ?? (line.slice(0, 48) || undefined);
}
