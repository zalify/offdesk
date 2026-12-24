import type { LocalAgentTaskRecord } from "@offdesk/shared";

export type CommandGridMode = "single" | "cols-2" | "cols-3" | "grid-2x2";

export const COMMAND_GRID_STORAGE_KEY = "odk.commandGrid.v1";
export const COMMAND_GRID_DRAG_MIME = "text/x-offdesk-thread-id";

export interface PersistedCommandGridState {
  mode: CommandGridMode;
  slotIds: (string | null)[];
  focusedSlot: number;
}

export const DEFAULT_COMMAND_GRID_STATE: PersistedCommandGridState = {
  mode: "single",
  slotIds: [],
  focusedSlot: 0,
};

export function isCommandGridMode(value: unknown): value is CommandGridMode {
  return (
    value === "single" ||
    value === "cols-2" ||
    value === "cols-3" ||
    value === "grid-2x2"
  );
}

export function slotCountForMode(mode: CommandGridMode): number {
  switch (mode) {
    case "single":
      return 1;
    case "cols-2":
      return 2;
    case "cols-3":
      return 3;
    case "grid-2x2":
      return 4;
  }
}

export function normalizeSlotIds(
  slotIds: readonly (string | null | undefined)[],
  count: number,
): (string | null)[] {
  const seen = new Set<string>();
  const out: (string | null)[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = slotIds[i];
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || seen.has(trimmed)) {
      out.push(null);
    } else {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Reconciles existing slot assignments against the current thread list without
 * refilling slots the user intentionally cleared (only drops deleted threads
 * and enforces uniqueness / slot count).
 */
export function reconcileGridSlots(params: {
  mode: CommandGridMode;
  slotIds: readonly (string | null | undefined)[];
  validThreadIds: ReadonlySet<string>;
}): (string | null)[] {
  const count = slotCountForMode(params.mode);
  const seen = new Set<string>();
  const out: (string | null)[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = params.slotIds[i];
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (
      !trimmed ||
      seen.has(trimmed) ||
      !params.validThreadIds.has(trimmed)
    ) {
      out.push(null);
    } else {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Expands or switches the command grid to `nextMode`, preserving valid existing
 * slots and smartly auto-filling empty slots from:
 * 1. `activeThreadId` (if not already present)
 * 2. `pinnedThreadIds` (in Pin Bar order)
 * 3. `threads` (preferring distinct working/recent threads)
 */
export function expandGridSlots(params: {
  nextMode: CommandGridMode;
  currentSlotIds: readonly (string | null | undefined)[];
  activeThreadId: string | null;
  pinnedThreadIds: readonly string[];
  threads: readonly Pick<LocalAgentTaskRecord, "id" | "status">[];
}): (string | null)[] {
  const count = slotCountForMode(params.nextMode);
  const validIds = new Set(params.threads.map((t) => t.id));
  const out = reconcileGridSlots({
    mode: params.nextMode,
    slotIds: params.currentSlotIds,
    validThreadIds: validIds,
  });

  if (params.nextMode === "single") {
    const preferred =
      params.activeThreadId && validIds.has(params.activeThreadId)
        ? params.activeThreadId
        : (out[0] ?? params.threads[0]?.id ?? null);
    return [preferred];
  }

  const used = new Set<string>();
  for (const id of out) {
    if (id) used.add(id);
  }

  const candidates: string[] = [];
  const pushCandidate = (id: string | null | undefined) => {
    if (!id || !validIds.has(id) || used.has(id)) return;
    used.add(id);
    candidates.push(id);
  };

  pushCandidate(params.activeThreadId);
  for (const pid of params.pinnedThreadIds) {
    pushCandidate(pid);
  }
  // Prefer active/in-progress threads before idle threads when auto-populating
  for (const t of params.threads) {
    if (t.status === "in-progress" || t.status === "in-review") {
      pushCandidate(t.id);
    }
  }
  for (const t of params.threads) {
    pushCandidate(t.id);
  }

  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    if (out[i] === null && cursor < candidates.length) {
      out[i] = candidates[cursor];
      cursor += 1;
    }
  }

  return out;
}

/**
 * When a user selects a thread from the Sidebar or Pin Bar while in Grid mode:
 * - If that thread is already visible in a slot, focus that slot without clobbering others.
 * - Else if there is an empty slot, assign it to the first empty slot and focus it.
 * - Else replace the currently focused slot with that thread.
 */
export function focusOrAssignGridSlot(params: {
  mode: CommandGridMode;
  slotIds: readonly (string | null | undefined)[];
  focusedSlot: number;
  threadId: string;
}): { slotIds: (string | null)[]; focusedSlot: number } {
  const count = slotCountForMode(params.mode);
  const next = normalizeSlotIds(params.slotIds, count);
  const existingIdx = next.indexOf(params.threadId);
  if (existingIdx >= 0) {
    return { slotIds: next, focusedSlot: existingIdx };
  }
  const emptyIdx = next.indexOf(null);
  if (emptyIdx >= 0) {
    next[emptyIdx] = params.threadId;
    return { slotIds: next, focusedSlot: emptyIdx };
  }
  const clampedFocus =
    params.focusedSlot >= 0 && params.focusedSlot < count
      ? params.focusedSlot
      : 0;
  next[clampedFocus] = params.threadId;
  return { slotIds: next, focusedSlot: clampedFocus };
}

/**
 * Assigns `threadId` directly into `index`. If `threadId` is already open in
 * another slot, swaps the two slots so duplicates never occur.
 */
export function assignGridSlotAt(params: {
  mode: CommandGridMode;
  slotIds: readonly (string | null | undefined)[];
  index: number;
  threadId: string | null;
}): (string | null)[] {
  const count = slotCountForMode(params.mode);
  const next = normalizeSlotIds(params.slotIds, count);
  if (params.index < 0 || params.index >= count) return next;
  if (!params.threadId) {
    next[params.index] = null;
    return next;
  }
  const existingIdx = next.indexOf(params.threadId);
  if (existingIdx === params.index) return next;
  if (existingIdx >= 0) {
    const displaced = next[params.index];
    next[params.index] = params.threadId;
    next[existingIdx] = displaced;
    return next;
  }
  next[params.index] = params.threadId;
  return next;
}

export function swapGridSlots(params: {
  mode: CommandGridMode;
  slotIds: readonly (string | null | undefined)[];
  fromIndex: number;
  toIndex: number;
}): (string | null)[] {
  const count = slotCountForMode(params.mode);
  const next = normalizeSlotIds(params.slotIds, count);
  if (
    params.fromIndex < 0 ||
    params.fromIndex >= count ||
    params.toIndex < 0 ||
    params.toIndex >= count ||
    params.fromIndex === params.toIndex
  ) {
    return next;
  }
  const tmp = next[params.fromIndex];
  next[params.fromIndex] = next[params.toIndex];
  next[params.toIndex] = tmp;
  return next;
}

export function readPersistedCommandGrid(
  storage?: Pick<Storage, "getItem"> | null,
): PersistedCommandGridState {
  const store =
    storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!store) return DEFAULT_COMMAND_GRID_STATE;
  try {
    const raw = store.getItem(COMMAND_GRID_STORAGE_KEY);
    if (!raw) return DEFAULT_COMMAND_GRID_STATE;
    const parsed = JSON.parse(raw) as Partial<PersistedCommandGridState>;
    const mode = isCommandGridMode(parsed?.mode) ? parsed.mode : "single";
    const count = slotCountForMode(mode);
    const slotIds = Array.isArray(parsed?.slotIds)
      ? normalizeSlotIds(parsed.slotIds, count)
      : [];
    const focusedSlot =
      typeof parsed?.focusedSlot === "number" &&
      Number.isInteger(parsed.focusedSlot) &&
      parsed.focusedSlot >= 0 &&
      parsed.focusedSlot < count
        ? parsed.focusedSlot
        : 0;
    return { mode, slotIds, focusedSlot };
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
