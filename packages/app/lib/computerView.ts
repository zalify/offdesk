import { useQuery } from "@tanstack/react-query";
import type {
  AgentBrowserInfo,
  BrowserStateSnapshot,
  LocalAgentTaskRecord,
  ResourceStats,
  TerminalInfo,
} from "@offdesk/shared";
import { getSettings, updateSettings } from "./api";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";
import type { TerminalBot } from "./terminalBotsApi";

/** Sections of the 电脑 (Computer) page; the nav id stays "files". */
export type ComputerSection = "files" | "terminals" | "browser" | "mcp" | "status";

export const COMPUTER_SECTIONS: readonly ComputerSection[] = [
  "files",
  "terminals",
  "browser",
  "mcp",
  "status",
];

export const COMPUTER_SECTION_SETTING_PREFIX = "computer.section.";

export function isComputerSection(value: unknown): value is ComputerSection {
  return (
    typeof value === "string" &&
    (COMPUTER_SECTIONS as readonly string[]).includes(value)
  );
}

/** Last section per machine, from the Hub's per-user settings. */
export function parseComputerSectionSettings(
  settings: Record<string, string> | null | undefined,
): Record<string, ComputerSection> {
  const out: Record<string, ComputerSection> = {};
  for (const [key, value] of Object.entries(settings ?? {})) {
    if (!key.startsWith(COMPUTER_SECTION_SETTING_PREFIX)) continue;
    const machineId = key.slice(COMPUTER_SECTION_SETTING_PREFIX.length);
    if (machineId && isComputerSection(value)) out[machineId] = value;
  }
  return out;
}

export function useComputerSections(
  hubConnected: boolean,
): Record<string, ComputerSection> {
  const { data } = useQuery<Record<string, ComputerSection>>({
    queryKey: odkQueryKeys.computerSections(),
    enabled: hubConnected,
    staleTime: 60_000,
    queryFn: async () => parseComputerSectionSettings((await getSettings()).settings),
  });
  return data ?? EMPTY_SECTIONS;
}

const EMPTY_SECTIONS: Record<string, ComputerSection> = {};

/** Remember the section for this machine in the Hub (same on every device). */
export async function saveComputerSection(
  machineId: string,
  section: ComputerSection,
): Promise<void> {
  setSharedQueryData<Record<string, ComputerSection>>(
    odkQueryKeys.computerSections(),
    (prev) => ({ ...prev, [machineId]: section }),
    EMPTY_SECTIONS,
  );
  await updateSettings({ [`${COMPUTER_SECTION_SETTING_PREFIX}${machineId}`]: section });
}

/** Reads the live Hub snapshot kept in the shared query cache by the live bridge. */
export function useHubSnapshotCache(): BrowserStateSnapshot | null {
  const { data } = useQuery<BrowserStateSnapshot | null>(
    {
      queryKey: odkQueryKeys.hubBootstrap(),
      queryFn: () =>
        odkQueryClient.getQueryData<BrowserStateSnapshot | null>(
          odkQueryKeys.hubBootstrap(),
        ) ?? null,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  return data ?? null;
}

export function useHubBotsCache(): readonly TerminalBot[] {
  const { data } = useQuery<TerminalBot[]>(
    {
      queryKey: odkQueryKeys.hubBots(),
      queryFn: () =>
        odkQueryClient.getQueryData<TerminalBot[]>(odkQueryKeys.hubBots()) ?? [],
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  return data ?? EMPTY_BOTS;
}

const EMPTY_BOTS: readonly TerminalBot[] = [];

export interface ComputerTerminalRow {
  terminal: TerminalInfo;
  /** Display name: the agent's name, the conversation title, or the terminal title. */
  name: string;
  /** Second line: the working directory. */
  cwd: string;
  /** The terminal is waiting on a person (a confirmation or folder-trust prompt). */
  waiting: boolean;
  /** Id to open in chat: agents and conversations have one; background terminals don't. */
  threadId: string | null;
}

export interface ComputerTerminalGroups {
  agents: ComputerTerminalRow[];
  chats: ComputerTerminalRow[];
  background: ComputerTerminalRow[];
  total: number;
  waiting: number;
}

function shortenHome(path: string): string {
  return path.replace(/^\/(Users|home)\/[^/]+/, "~");
}

/**
 * Splits one machine's terminals into agents (a bot lives in it), conversations
 * (a chat thread is attached) and background terminals (neither).
 */
export function groupComputerTerminals({
  machineId,
  terminals,
  bots,
  threads,
}: {
  machineId: string;
  terminals: readonly TerminalInfo[];
  bots: readonly TerminalBot[];
  threads: readonly LocalAgentTaskRecord[];
}): ComputerTerminalGroups {
  const botByTerminal = new Map(bots.map((bot) => [bot.terminal_id, bot]));
  const threadById = new Map(threads.map((thread) => [thread.id, thread]));
  const groups: ComputerTerminalGroups = {
    agents: [],
    chats: [],
    background: [],
    total: 0,
    waiting: 0,
  };
  const mine = terminals
    .filter((t) => t.machine_id === machineId)
    .slice()
    .sort((a, b) => (b.last_activity_ms ?? 0) - (a.last_activity_ms ?? 0));
  for (const terminal of mine) {
    const bot = botByTerminal.get(terminal.id);
    const thread = threadById.get(terminal.id);
    const waiting = Boolean(terminal.attention);
    const title = terminal.custom_title?.trim() || terminal.title?.trim() || terminal.id.slice(0, 8);
    const row: ComputerTerminalRow = {
      terminal,
      name: bot?.name?.trim() || thread?.title?.trim() || title,
      cwd: shortenHome(terminal.cwd || ""),
      waiting,
      threadId: bot || thread ? terminal.id : null,
    };
    if (bot) groups.agents.push(row);
    else if (thread) groups.chats.push(row);
    else groups.background.push(row);
    groups.total += 1;
    if (waiting) groups.waiting += 1;
  }
  return groups;
}

export function machineBrowsers(
  browsers: readonly AgentBrowserInfo[] | null | undefined,
  machineId: string,
): AgentBrowserInfo[] {
  return (browsers ?? []).filter(
    (browser) => !browser.machine_id || browser.machine_id === machineId,
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB";
  const gb = bytes / 1024 ** 3;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

export interface ComputerResourceSummary {
  cpuPercent: number;
  memoryUsed: number;
  memoryTotal: number;
  memoryPercent: number;
  diskUsed: number | null;
  diskTotal: number | null;
  diskPercent: number | null;
}

/** CPU, memory and the main disk (the largest one) as display numbers. */
export function summarizeResources(stats: ResourceStats): ComputerResourceSummary {
  const memoryPercent =
    stats.memory_total > 0 ? (stats.memory_used / stats.memory_total) * 100 : 0;
  const disk = [...(stats.disks ?? [])].sort(
    (a, b) => (b.total_bytes ?? 0) - (a.total_bytes ?? 0),
  )[0];
  const diskTotal = disk && disk.total_bytes > 0 ? disk.total_bytes : null;
  const diskUsed = diskTotal !== null ? disk!.used_bytes : null;
  return {
    cpuPercent: Math.round(stats.cpu_percent),
    memoryUsed: stats.memory_used,
    memoryTotal: stats.memory_total,
    memoryPercent: Math.round(memoryPercent),
    diskUsed,
    diskTotal,
    diskPercent:
      diskUsed !== null && diskTotal ? Math.round((diskUsed / diskTotal) * 100) : null,
  };
}

/** Open terminal tabs inside 电脑 -> 终端 for one machine. */
export interface ComputerTerminalTabState {
  openIds: string[];
  activeId: string | null;
}

export const EMPTY_COMPUTER_TERMINAL_TABS: ComputerTerminalTabState = {
  openIds: [],
  activeId: null,
};

export function normalizeTerminalLaunchCwd(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : "~";
}

export function openComputerTerminalTab(
  state: ComputerTerminalTabState,
  terminalId: string,
): ComputerTerminalTabState {
  const openIds = state.openIds.includes(terminalId)
    ? state.openIds
    : [...state.openIds, terminalId];
  return { openIds, activeId: terminalId };
}

export function closeComputerTerminalTab(
  state: ComputerTerminalTabState,
  terminalId: string,
): ComputerTerminalTabState {
  const idx = state.openIds.indexOf(terminalId);
  if (idx === -1) {
    return state.activeId === terminalId ? { ...state, activeId: null } : state;
  }
  const nextOpen = state.openIds.filter((id) => id !== terminalId);
  if (state.activeId !== terminalId) {
    return { openIds: nextOpen, activeId: state.activeId };
  }
  const nextActive = nextOpen[idx] ?? nextOpen[idx - 1] ?? null;
  return { openIds: nextOpen, activeId: nextActive };
}

export function reconcileComputerTerminalTabs(
  state: ComputerTerminalTabState,
  validTerminalIds: ReadonlySet<string>,
): ComputerTerminalTabState {
  const nextOpen = state.openIds.filter((id) => validTerminalIds.has(id));
  const activeStillValid =
    state.activeId !== null && validTerminalIds.has(state.activeId);
  if (nextOpen.length === state.openIds.length && (state.activeId === null || activeStillValid)) {
    return state;
  }
  const nextActive = activeStillValid
    ? state.activeId
    : state.activeId !== null
      ? (nextOpen[nextOpen.length - 1] ?? null)
      : null;
  return { openIds: nextOpen, activeId: nextActive };
}

/** Optimistically insert a newly created terminal into the shared Hub snapshot cache. */
export function insertTerminalIntoHubSnapshotCache(terminal: TerminalInfo): void {
  setSharedQueryData<BrowserStateSnapshot | null>(
    odkQueryKeys.hubBootstrap(),
    (prev) =>
      prev
        ? {
            ...prev,
            terminals: [
              terminal,
              ...(prev.terminals ?? []).filter((t) => t.id !== terminal.id),
            ],
          }
        : prev,
    null,
  );
}
