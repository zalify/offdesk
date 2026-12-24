import type { LocalAgentTaskRecord } from "@offdesk/shared";

export type CommandGridMode = "single" | "stack";

export const COMMAND_GRID_STORAGE_KEY = "odk.commandGrid.v2";
const LEGACY_COMMAND_GRID_STORAGE_KEY = "odk.commandGrid.v1";
export const COMMAND_GRID_DRAG_MIME = "text/x-offdesk-thread-id";
export const MAX_STACKED_PANES = 6;

export interface PersistedCommandGridState {
  mode: CommandGridMode;
  slotIds: string[];
  focusedSlot: number;
}

export const DEFAULT_COMMAND_GRID_STATE: PersistedCommandGridState = {
  mode: "single",
  slotIds: [],
  focusedSlot: 0,
};

export function isCommandGridMode(value: unknown): value is CommandGridMode {
  return value === "single" || value === "stack";
}

function normalizeStackIds(raw: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_STACKED_PANES) break;
  }
  return out;
}

/**
 * Reconciles open stacked panes against existing valid threads, dropping deleted
 * threads and ensuring uniqueness.
 */
export function reconcileStackSlots(params: {
  slotIds: readonly (string | null | undefined)[];
  validThreadIds: ReadonlySet<string>;
  activeThreadId?: string | null;
}): string[] {
  const out = normalizeStackIds(params.slotIds).filter((id) =>
    params.validThreadIds.has(id),
  );
  if (
    out.length === 0 &&
    params.activeThreadId &&
    params.validThreadIds.has(params.activeThreadId)
  ) {
    return [params.activeThreadId];
  }
  return out;
}

/**
 * Enters Stacked Panes mode with at least 2 full-height conversations whenever
 * possible: preserves existing valid stack panes (if >= 2), otherwise opens
 * `[activeThreadId, bestCompanion]` choosing from Pin Bar → active/in-progress → recent.
 */
export function enterStackMode(params: {
  currentSlotIds: readonly (string | null | undefined)[];
  activeThreadId: string | null;
  pinnedThreadIds: readonly string[];
  threads: readonly Pick<LocalAgentTaskRecord, "id" | "status">[];
}): { slotIds: string[]; focusedSlot: number } {
  const validIds = new Set(params.threads.map((t) => t.id));
  const out = reconcileStackSlots({
    slotIds: params.currentSlotIds,
    validThreadIds: validIds,
    activeThreadId: params.activeThreadId,
  });

  if (
    params.activeThreadId &&
    validIds.has(params.activeThreadId) &&
    !out.includes(params.activeThreadId)
  ) {
    out.unshift(params.activeThreadId);
    if (out.length > MAX_STACKED_PANES) {
      out.pop();
    }
  }

  // Ensure at least 2 panes side-by-side when entering stack mode
  if (out.length < 2) {
    const used = new Set(out);
    const pickNext = (): string | null => {
      for (const pid of params.pinnedThreadIds) {
        if (validIds.has(pid) && !used.has(pid)) return pid;
      }
      for (const t of params.threads) {
        if (
          (t.status === "in-progress" || t.status === "in-review") &&
          !used.has(t.id)
        ) {
          return t.id;
        }
      }
      for (const t of params.threads) {
        if (!used.has(t.id)) return t.id;
      }
      return null;
    };
    while (out.length < 2) {
      const next = pickNext();
      if (!next) break;
      used.add(next);
      out.push(next);
    }
  }

  const activeIdx = params.activeThreadId
    ? out.indexOf(params.activeThreadId)
    : -1;
  return {
    slotIds: out,
    focusedSlot: activeIdx >= 0 ? activeIdx : 0,
  };
}

/**
 * Opens `threadId` in the horizontal stack:
 * - If already open, focuses its existing column (no duplicate panes).
 * - Otherwise inserts it right after `afterIndex` (or appends to the right)
 *   so clicking `@agent` inside pane 0 slides the target pane open beside pane 0.
 * - Caps stack length at `MAX_STACKED_PANES`, evicting the oldest pane first.
 */
export function openInStack(params: {
  slotIds: readonly (string | null | undefined)[];
  focusedSlot: number;
  threadId: string;
  afterIndex?: number;
}): { slotIds: string[]; focusedSlot: number } {
  const next = normalizeStackIds(params.slotIds);
  const existingIdx = next.indexOf(params.threadId);
  if (existingIdx >= 0) {
    return { slotIds: next, focusedSlot: existingIdx };
  }

  const insertAt =
    typeof params.afterIndex === "number" &&
    params.afterIndex >= 0 &&
    params.afterIndex < next.length
      ? params.afterIndex + 1
      : next.length;

  next.splice(insertAt, 0, params.threadId);
  let nextFocused = insertAt;

  if (next.length > MAX_STACKED_PANES) {
    // Evict the oldest pane that isn't the newly opened one
    const evictIdx = nextFocused === 0 ? next.length - 1 : 0;
    next.splice(evictIdx, 1);
    if (evictIdx < nextFocused) {
      nextFocused -= 1;
    }
  }

  return { slotIds: next, focusedSlot: nextFocused };
}

/**
 * Closes the pane at `index`. When 1 or fewer panes remain, signals
 * `shouldExitStack: true` so the workspace returns cleanly to single-pane focus.
 */
export function closeStackPane(params: {
  slotIds: readonly (string | null | undefined)[];
  focusedSlot: number;
  index: number;
}): {
  slotIds: string[];
  focusedSlot: number;
  remainingActiveId: string | null;
  shouldExitStack: boolean;
} {
  const next = normalizeStackIds(params.slotIds);
  if (params.index < 0 || params.index >= next.length) {
    const clamped = Math.min(Math.max(0, params.focusedSlot), Math.max(0, next.length - 1));
    return {
      slotIds: next,
      focusedSlot: clamped,
      remainingActiveId: next[clamped] ?? null,
      shouldExitStack: next.length <= 1,
    };
  }
  next.splice(params.index, 1);
  if (next.length === 0) {
    return {
      slotIds: [],
      focusedSlot: 0,
      remainingActiveId: null,
      shouldExitStack: true,
    };
  }
  let nextFocused = params.focusedSlot;
  if (params.index < nextFocused) {
    nextFocused -= 1;
  } else if (nextFocused >= next.length) {
    nextFocused = next.length - 1;
  }
  return {
    slotIds: next,
    focusedSlot: nextFocused,
    remainingActiveId: next[nextFocused] ?? null,
    shouldExitStack: next.length <= 1,
  };
}

export function reorderStackPanes(params: {
  slotIds: readonly (string | null | undefined)[];
  fromIndex: number;
  toIndex: number;
}): string[] {
  const next = normalizeStackIds(params.slotIds);
  if (
    params.fromIndex < 0 ||
    params.fromIndex >= next.length ||
    params.toIndex < 0 ||
    params.toIndex >= next.length ||
    params.fromIndex === params.toIndex
  ) {
    return next;
  }
  const [moved] = next.splice(params.fromIndex, 1);
  next.splice(params.toIndex, 0, moved);
  return next;
}

export function readPersistedCommandGrid(
  storage?: Pick<Storage, "getItem"> | null,
): PersistedCommandGridState {
  const store =
    storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!store) return DEFAULT_COMMAND_GRID_STATE;
  try {
    const raw =
      store.getItem(COMMAND_GRID_STORAGE_KEY) ??
      store.getItem(LEGACY_COMMAND_GRID_STORAGE_KEY);
    if (!raw) return DEFAULT_COMMAND_GRID_STATE;
    const parsed = JSON.parse(raw) as {
      mode?: unknown;
      slotIds?: unknown;
      focusedSlot?: unknown;
    };
    const mode: CommandGridMode =
      parsed?.mode === "stack" ||
      parsed?.mode === "cols-2" ||
      parsed?.mode === "cols-3" ||
      parsed?.mode === "grid-2x2"
        ? "stack"
        : "single";
    const slotIds = Array.isArray(parsed?.slotIds)
      ? normalizeStackIds(parsed.slotIds)
      : [];
    const focusedSlot =
      typeof parsed?.focusedSlot === "number" &&
      Number.isInteger(parsed.focusedSlot) &&
      parsed.focusedSlot >= 0 &&
      parsed.focusedSlot < slotIds.length
        ? parsed.focusedSlot
        : 0;
    return {
      mode: mode === "stack" && slotIds.length < 2 ? "single" : mode,
      slotIds,
      focusedSlot,
    };
  } catch {
    return DEFAULT_COMMAND_GRID_STATE;
  }
}

export function writePersistedCommandGrid(
  state: PersistedCommandGridState,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const store =
    storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(COMMAND_GRID_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or WebView restrictions
  }
}
