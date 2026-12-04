export type TerminalViewMode = "terminal" | "chat";

const STORAGE_KEY = "offdesk.terminalViewMode.v1";
const MAX_PERSISTED_TERMINALS = 64;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage restrictions
  }
  return null;
}

function readMap(storage: StorageLike | null): Record<string, TerminalViewMode> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, TerminalViewMode> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v === "chat" || v === "terminal") {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadTerminalViewMode(
  terminalId: string,
  storage: StorageLike | null = defaultStorage(),
): TerminalViewMode {
  return readMap(storage)[terminalId] ?? "terminal";
}

export function saveTerminalViewMode(
  terminalId: string,
  mode: TerminalViewMode,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  const map = readMap(storage);
  if (mode === "terminal") {
    delete map[terminalId];
  } else {
    map[terminalId] = mode;
  }
  const entries = Object.entries(map);
  const trimmed =
    entries.length > MAX_PERSISTED_TERMINALS
      ? Object.fromEntries(entries.slice(-MAX_PERSISTED_TERMINALS))
      : map;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota errors
  }
}

export const VIEW_MODE_REQUEST_EVENT = "offdesk:terminal-view-mode";

/** Save a terminal's view mode and tell any already-mounted pane for it to switch now. */
export function requestTerminalViewMode(terminalId: string, mode: TerminalViewMode): void {
  saveTerminalViewMode(terminalId, mode);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(VIEW_MODE_REQUEST_EVENT, { detail: { terminalId, mode } }),
  );
}

export function toggleTerminalViewMode(mode: TerminalViewMode): TerminalViewMode {
  return mode === "chat" ? "terminal" : "chat";
}

export interface ShortcutKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Matches Cmd+Shift+J (macOS) or Ctrl+Shift+J (Linux/Windows). */
export function isChatToggleShortcut(event: ShortcutKeyEvent): boolean {
  if (!event.shiftKey || event.altKey) return false;
  if (!event.metaKey && !event.ctrlKey) return false;
  return event.key.toLowerCase() === "j";
}
