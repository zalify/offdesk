import type { BotSessionLink } from "./terminalBotsApi";

const STORAGE_KEY = "odk.agentSessions.v1";

type StoredMap = Record<string, BotSessionLink[]>;

function readStore(): StoredMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as StoredMap;
  } catch {
    return {};
  }
}

function writeStore(map: StoredMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota / private mode errors
  }
}

export function getLocalAgentSessions(botId: string): BotSessionLink[] {
  const map = readStore();
  return Array.isArray(map[botId]) ? map[botId] : [];
}

export function recordLocalAgentSession(
  botId: string,
  link: BotSessionLink,
): void {
  const map = readStore();
  const existing = Array.isArray(map[botId]) ? map[botId] : [];
  const next = [
    link,
    ...existing.filter((item) => item.terminal_id !== link.terminal_id),
  ];
  map[botId] = next;
  writeStore(map);
}

export function removeLocalAgentSession(terminalId: string): void {
  const map = readStore();
  let changed = false;
  for (const botId of Object.keys(map)) {
    const list = map[botId];
    if (!Array.isArray(list)) continue;
    const filtered = list.filter((item) => item.terminal_id !== terminalId);
    if (filtered.length !== list.length) {
      map[botId] = filtered;
      changed = true;
    }
  }
  if (changed) writeStore(map);
}

export function mergeAgentSessionLinks(
  botId: string,
  primaryTerminalId: string,
  hubSessions?: readonly BotSessionLink[],
): BotSessionLink[] {
  const byTerminal = new Map<string, BotSessionLink>();
  if (Array.isArray(hubSessions)) {
    // Hub authoritatively owns 1:N session membership (and excludes destroyed
    // terminals). Do not merge stale localStorage entries or resurrect a
    // destroyed primary terminal on top of the Hub's list.
    for (const link of hubSessions) {
      if (link.terminal_id) {
        byTerminal.set(link.terminal_id, link);
      }
    }
    return Array.from(byTerminal.values()).sort(
      (a, b) => (b.created_at || 0) - (a.created_at || 0),
    );
  }

  // Legacy Hub fallback (no `bot.sessions` field): use localStorage + primary terminal.
  for (const link of getLocalAgentSessions(botId)) {
    if (link.terminal_id && !byTerminal.has(link.terminal_id)) {
      byTerminal.set(link.terminal_id, link);
    }
  }
  if (primaryTerminalId && !byTerminal.has(primaryTerminalId)) {
    byTerminal.set(primaryTerminalId, {
      terminal_id: primaryTerminalId,
      task_ref: null,
      created_at: 0,
    });
  }
  return Array.from(byTerminal.values()).sort(
    (a, b) => (b.created_at || 0) - (a.created_at || 0),
  );
}
