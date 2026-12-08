// Terminals the owner pinned to the desktop title bar. A per-device preference kept in
// localStorage; each entry carries enough (machine, last title) to be drawn while its machine
// is not loaded.

import { useSyncExternalStore } from "react";
import type { TerminalInfo } from "@offdesk/shared";

import { displayTerminalTitle } from "./displayTerminalTitle";

export const PINNED_TERMINALS_KEY = "offdesk:pinned-terminals";
export const MAX_PINNED_TERMINALS = 8;

export interface PinnedTerminal {
  id: string;
  machineId: string;
  title: string;
}

const EMPTY: PinnedTerminal[] = [];

/** Read a stored list; anything unusable is dropped rather than thrown. */
export function parsePinnedTerminals(raw: string | null | undefined): PinnedTerminal[] {
  if (!raw) return EMPTY;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (!Array.isArray(value)) return EMPTY;
  const seen = new Set<string>();
  const pins: PinnedTerminal[] = [];
  for (const item of value as Array<Partial<PinnedTerminal> | null>) {
    if (!item || typeof item.id !== "string" || !item.id) continue;
    if (typeof item.machineId !== "string" || seen.has(item.id)) continue;
    seen.add(item.id);
    pins.push({ id: item.id, machineId: item.machineId, title: typeof item.title === "string" ? item.title : "shell" });
    if (pins.length === MAX_PINNED_TERMINALS) break;
  }
  return pins;
}

/** Append in pin order. A full strip stays as it is: nothing is evicted. */
export function addPin(pins: PinnedTerminal[], entry: PinnedTerminal): PinnedTerminal[] {
  if (pins.length >= MAX_PINNED_TERMINALS || pins.some((p) => p.id === entry.id)) return pins;
  return [...pins, entry];
}

export function removePins(pins: PinnedTerminal[], ids: readonly string[]): PinnedTerminal[] {
  const next = pins.filter((p) => !ids.includes(p.id));
  return next.length === pins.length ? pins : next;
}

/**
 * Pins a bootstrap snapshot proves closed (the destroy event was missed, e.g. the app was not
 * running). Only a machine that lists a live terminal has reported what it runs, so a pin on an
 * offline, still-reconnecting, removed or empty machine is kept.
 */
export function closedPinIds(pins: PinnedTerminal[], terminals: TerminalInfo[]): string[] {
  const listed = new Set(terminals.map((t) => t.id));
  const reporting = new Set(terminals.filter((t) => t.reachable).map((t) => t.machine_id));
  return pins.filter((p) => reporting.has(p.machineId) && !listed.has(p.id)).map((p) => p.id);
}

/** Keep each pin's last known title (and machine) current from live terminals. */
export function refreshPins(pins: PinnedTerminal[], terminals: TerminalInfo[]): PinnedTerminal[] {
  let changed = false;
  const next = pins.map((pin) => {
    const terminal = terminals.find((t) => t.id === pin.id);
    if (!terminal?.reachable) return pin;
    const title = displayTerminalTitle(terminal);
    if (title === pin.title && terminal.machine_id === pin.machineId) return pin;
    changed = true;
    return { id: pin.id, machineId: terminal.machine_id, title };
  });
  return changed ? next : pins;
}

// ---- store ----

// Set when storage refuses a write: the choice then lasts this page only.
let unsaved: string | null = null;
let cachedRaw: string | null = null;
let cached: PinnedTerminal[] = EMPTY;
const listeners = new Set<() => void>();

function readRaw(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return window.localStorage.getItem(PINNED_TERMINALS_KEY);
  } catch {
    return null;
  }
}

/** The current list; the same array until the stored value changes. */
export function readPinnedTerminals(): PinnedTerminal[] {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parsePinnedTerminals(raw);
  }
  return cached;
}

function update(change: (pins: PinnedTerminal[]) => PinnedTerminal[]): void {
  const current = readPinnedTerminals();
  const next = change(current);
  if (next === current) return;
  const raw = JSON.stringify(next);
  try {
    window.localStorage.setItem(PINNED_TERMINALS_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
  }
  for (const listener of listeners) listener();
}

export function pinTerminal(terminal: TerminalInfo): void {
  update((pins) =>
    addPin(pins, { id: terminal.id, machineId: terminal.machine_id, title: displayTerminalTitle(terminal) }),
  );
}

export function unpinTerminals(ids: readonly string[]): void {
  update((pins) => removePins(pins, ids));
}

export function refreshPinnedTerminals(terminals: TerminalInfo[]): void {
  update((pins) => refreshPins(pins, terminals));
}

export function subscribePinnedTerminals(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== PINNED_TERMINALS_KEY) return;
    unsaved = null;
    listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export function usePinnedTerminals(): PinnedTerminal[] {
  return useSyncExternalStore(subscribePinnedTerminals, readPinnedTerminals, () => EMPTY);
}

/** The one pin / unpin action, shared by the menus and the pane header button. */
export function pinAction(pins: PinnedTerminal[], terminal: TerminalInfo) {
  const pinned = pins.some((p) => p.id === terminal.id);
  return {
    pinned,
    label: pinned ? "取消固定" : "固定到标题栏",
    disabled: !pinned && pins.length >= MAX_PINNED_TERMINALS,
    onClick: () => (pinned ? unpinTerminals([terminal.id]) : pinTerminal(terminal)),
  };
}
