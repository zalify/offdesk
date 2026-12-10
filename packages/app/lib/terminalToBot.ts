// Pure helpers for converting existing terminals into Bots (Terminal-to-Bot MVP):
// candidate filtering/sorting, Space & agent detection, manager conflict lookup,
// split-pane tab target resolution, and auto-SOUL bootstrap prompt formatting.

import type { AgentRunInfo, MachineInfo, TerminalInfo, WorkspaceGroupInfo } from "@offdesk/shared";

import { displayTerminalTitle } from "./displayTerminalTitle";
import type { TerminalBot } from "./terminalBotsApi";

export interface ImportTerminalCandidate {
  terminal: TerminalInfo;
  title: string;
  machineName: string;
  machineOnline: boolean;
  spaceId: string | null;
  agentLabel: string | null;
  /** Online machine and live PTY: safe to adopt right away. */
  selectable: boolean;
}

const AGENT_LABELS: Readonly<Record<string, string>> = {
  claude: "Claude",
  antigravity: "Agy",
  codex: "Codex",
};

/** Resolve which Space a terminal belongs to via its workspace_group_id (null = Default Space). */
export function resolveTerminalSpaceId(
  terminal: Pick<TerminalInfo, "workspace_group_id">,
  workspaceGroups: readonly Pick<WorkspaceGroupInfo, "id" | "space_id">[],
): string | null {
  if (!terminal.workspace_group_id) return null;
  const group = workspaceGroups.find((g) => g.id === terminal.workspace_group_id);
  return group?.space_id ?? null;
}

/**
 * Best-effort agent badge for a plain terminal: prefers a live/recent AgentRun on this terminal,
 * then falls back to title heuristics for manually started `claude` / `agy` / `codex` sessions.
 */
export function detectTerminalAgentLabel(
  terminal: Pick<TerminalInfo, "id" | "title" | "custom_title" | "opened_by">,
  agentRuns: readonly Pick<AgentRunInfo, "terminal_id" | "agent" | "status">[] = [],
): string | null {
  const run = agentRuns.find(
    (r) => r.terminal_id === terminal.id && r.status !== "done" && r.status !== "gone",
  ) ?? agentRuns.find((r) => r.terminal_id === terminal.id);
  if (run) {
    return AGENT_LABELS[run.agent] ?? run.agent;
  }
  const title = (terminal.title ?? "").toLowerCase();
  if (/\bclaude\b/.test(title)) return "Claude";
  if (/\b(agy|antigravity)\b/.test(title)) return "Agy";
  if (/\bcodex\b/.test(title)) return "Codex";
  return null;
}

/**
 * Non-Bot terminals eligible to be imported as a Bot, sorted:
 * 1. selectable (machine online & reachable) first
 * 2. active Space first
 * 3. terminals with a detected agent before bare shells
 * 4. most recent activity first, then title
 */
export function eligibleTerminalsForImport(opts: {
  terminals: readonly TerminalInfo[];
  bots: readonly TerminalBot[];
  machines: readonly Pick<MachineInfo, "id" | "name">[];
  machineOnline: Readonly<Record<string, boolean>>;
  workspaceGroups: readonly Pick<WorkspaceGroupInfo, "id" | "space_id">[];
  agentRuns?: readonly Pick<AgentRunInfo, "terminal_id" | "agent" | "status">[];
  activeSpaceId: string | null;
}): ImportTerminalCandidate[] {
  const botTerminalIds = new Set(
    opts.bots.filter((b) => !b.archived_at).map((b) => b.terminal_id),
  );
  const machineNames = new Map(opts.machines.map((m) => [m.id, m.name]));
  const runs = opts.agentRuns ?? [];

  const candidates: ImportTerminalCandidate[] = [];
  for (const terminal of opts.terminals) {
    if (botTerminalIds.has(terminal.id)) continue;
    const online = Boolean(opts.machineOnline[terminal.machine_id]);
    const spaceId = resolveTerminalSpaceId(terminal, opts.workspaceGroups);
    const agentLabel = detectTerminalAgentLabel(terminal, runs);
    candidates.push({
      terminal,
      title: displayTerminalTitle(terminal),
      machineName: machineNames.get(terminal.machine_id) ?? terminal.machine_id,
      machineOnline: online,
      spaceId,
      agentLabel,
      selectable: online && terminal.reachable,
    });
  }

  return candidates.sort((a, b) => {
    const selDiff = Number(b.selectable) - Number(a.selectable);
    if (selDiff !== 0) return selDiff;
    const spaceDiff = Number(b.spaceId === opts.activeSpaceId) - Number(a.spaceId === opts.activeSpaceId);
    if (spaceDiff !== 0) return spaceDiff;
    const agentDiff = Number(b.agentLabel !== null) - Number(a.agentLabel !== null);
    if (agentDiff !== 0) return agentDiff;
    const actDiff = (b.terminal.last_activity_ms ?? 0) - (a.terminal.last_activity_ms ?? 0);
    if (actDiff !== 0) return actDiff;
    return a.title.localeCompare(b.title, "zh");
  });
}

/** Find the current active manager Bot in a Space (excluding `excludeBotId` when editing). */
export function findExistingManager(
  bots: readonly TerminalBot[],
  spaceId: string | null,
  excludeBotId?: string,
): TerminalBot | null {
  return (
    bots.find(
      (b) =>
        !b.archived_at &&
        Boolean(b.is_manager) &&
        (b.space_id ?? null) === (spaceId ?? null) &&
        b.id !== excludeBotId,
    ) ?? null
  );
}

/**
 * Concise Chinese prompt queued after adopting an existing long-running terminal when the owner
 * opts in to automatic SOUL + memory onboarding (auto-applied by Hub PR #844).
 */
export function buildAutoSoulBootstrapPrompt(name: string, role?: string | null): string {
  const trimmedRole = role?.trim();
  const roleClause = trimmedRole ? `（角色：${trimmedRole}）` : "";
  return (
    `你已被设为 Bot「${name.trim()}」${roleClause}。` +
    `请先运行 offdesk dossier 查看当前档案，再结合我们这个会话里已经做过的工作，` +
    `用 offdesk soul propose 整理一份简洁的初始 SOUL，并用 offdesk memory add 沉淀 2-3 条关键上下文。`
  );
}

export type TabBarBotTarget =
  | { kind: "bot"; bot: TerminalBot }
  | { kind: "terminal"; terminal: TerminalInfo | null };

/**
 * Decide which pane a TabBar right-click menu acts on:
 * Always inspect the focused pane (`activeTerminalId` if inside this tab, else first pane) rather
 * than hiding 「设为 Bot…」 whenever any sibling pane in a split tab happens to be a Bot.
 */
export function resolveTabBarBotTarget(
  paneIds: readonly string[],
  activeTerminalId: string | null,
  terminalsById: ReadonlyMap<string, TerminalInfo>,
  bots: readonly TerminalBot[],
): TabBarBotTarget {
  const targetId = activeTerminalId && paneIds.includes(activeTerminalId) ? activeTerminalId : paneIds[0];
  if (!targetId) return { kind: "terminal", terminal: null };
  const bot = bots.find((b) => !b.archived_at && b.terminal_id === targetId) ?? null;
  if (bot) return { kind: "bot", bot };
  return { kind: "terminal", terminal: terminalsById.get(targetId) ?? null };
}
