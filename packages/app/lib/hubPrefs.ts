// A person's preferences (composer model, theme, fonts, key bindings, sidebar
// view...) live in the Hub's settings (SQLite, `/api/settings`), so every
// device paired to the Hub shows the same ones. Nothing here is kept in the
// browser's storage, except a first-paint copy of the few that must apply
// before the Hub answers (theme, language, fonts): the Hub's value replaces
// it as soon as it arrives.
//
// Modules read and write through `hubPrefsStorage`, a Storage-shaped adapter
// that takes the keys they always used. Each key is the Hub setting
// `pref.<key>`. Older versions kept these keys in localStorage: the first time
// a device reaches the Hub, a value the Hub doesn't have yet is handed to it,
// and the local copy is removed.
//
// After the Hub's values arrive, every key that changed is announced with a
// `storage` event, the same one a write in another tab fires, so a module
// already listening for those picks the change up.

export interface HubPrefsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const HUB_PREF_PREFIX = "pref.";

/** Keys (and key prefixes, ending in "." or ":") that are preferences. */
export const HUB_PREF_KEYS: readonly string[] = [
  "odk:composer-engine-prefs:v1",
  "odk:agent-avatars:v1",
  "odk:task-ai-settings:v1",
  "offdesk:locale",
  "offdesk:theme",
  "offdesk:theme-system",
  "offdesk:accent",
  "offdesk:terminal-font-family",
  "offdesk:terminal-font-size",
  "offdesk:ui-font-size",
  "offdesk:keybar-layout:v1",
  "offdesk:prefix-bindings",
  "offdesk:sidebar-thread-view",
  "offdesk:sidebar-thread-sort",
  "offdesk:sidebar-hover-switch",
  "offdesk:bot-group-collapsed",
  "offdesk:bot-group-order",
  "odk:im-inbox-custom-folders:v1",
  "odk:im-inbox-collapsed:v1",
  "offdesk:drafts-tag-collapsed",
  "offdesk:terminal-always-dark",
  "offdesk.terminalViewMode.v1",
  "offdesk.files.pinned.",
  "offdesk.files.view.",
];

/**
 * Kept in localStorage as well, only so the next launch paints with them
 * before the Hub answers (index.html's head script reads the theme ones).
 */
export const FIRST_PAINT_KEYS: ReadonlySet<string> = new Set([
  "offdesk:locale",
  "offdesk:theme",
  "offdesk:theme-system",
  "offdesk:accent",
  "offdesk:terminal-font-family",
  "offdesk:terminal-font-size",
  "offdesk:ui-font-size",
]);

export function isHubPrefKey(key: string): boolean {
  return HUB_PREF_KEYS.some((k) =>
    k.endsWith(".") || k.endsWith(":") ? key.startsWith(k) && key.length > k.length : key === k,
  );
}

/**
 * How to combine the Hub's value with one an older version kept in this browser, for keys
 * where dropping the browser's would lose the user's own work. Returns the merged value.
 */
type LegacyMerger = (hub: string, device: string) => string;
const legacyMergers = new Map<string, LegacyMerger>();

export function setHubPrefLegacyMerger(key: string, merge: LegacyMerger): void {
  legacyMergers.set(key, merge);
}

type SettingsWriter = (patch: Record<string, string>) => Promise<unknown>;

const values = new Map<string, string>();
/** Written here and not yet acknowledged by the Hub: hydration keeps these. */
const unsent = new Map<string, string | null>();
let writer: SettingsWriter | null = null;
let hydrated = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(key: string) => void>();

function local(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readLocal(key: string): string | null {
  try {
    return local()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    const store = local();
    if (!store) return;
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    // Full or blocked storage: only the first paint is affected
  }
}

function announce(key: string): void {
  for (const fn of listeners) {
    try {
      fn(key);
    } catch {
      // A listener's error is its own
    }
  }
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  } catch {
    // No StorageEvent (tests without a DOM): direct listeners already heard
  }
}

function scheduleFlush(): void {
  if (!writer || unsent.size === 0 || flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushHubPrefs();
  }, 150);
}

/** Send what was written here to the Hub now. */
export async function flushHubPrefs(): Promise<void> {
  if (!writer || unsent.size === 0) return;
  const batch = new Map(unsent);
  const patch: Record<string, string> = {};
  for (const [key, value] of batch) patch[HUB_PREF_PREFIX + key] = value ?? "";
  try {
    await writer(patch);
    for (const [key, value] of batch) {
      if (unsent.get(key) === value) unsent.delete(key);
    }
  } catch {
    // Kept: sent again with the next write or when the Hub is back
  }
}

function getValue(key: string): string | null {
  const value = values.get(key);
  if (value !== undefined) return value;
  // Before the Hub has answered: the first-paint copy
  if (!hydrated && FIRST_PAINT_KEYS.has(key)) return readLocal(key);
  return null;
}

function setValue(key: string, value: string | null): void {
  const before = getValue(key);
  if (value === null) values.delete(key);
  else values.set(key, value);
  if (FIRST_PAINT_KEYS.has(key)) writeLocal(key, value);
  unsent.set(key, value);
  scheduleFlush();
  if (before !== value) announce(key);
}

export const hubPrefsStorage: HubPrefsStorage = {
  getItem: (key) => getValue(key),
  setItem: (key, value) => setValue(key, value),
  removeItem: (key) => setValue(key, null),
};

export function subscribeHubPrefs(fn: (key: string) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Where writes go (the Hub's `/api/settings`); `null` while there is no Hub. */
export function setHubPrefsWriter(fn: SettingsWriter | null): void {
  writer = fn;
  if (!fn && flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  scheduleFlush();
}

/** Old values this browser kept itself, keyed as the modules key them. */
function takeLegacyLocalValues(): Map<string, string> {
  const out = new Map<string, string>();
  const store = local();
  if (!store) return out;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && isHubPrefKey(key)) keys.push(key);
    }
    for (const key of keys) {
      const value = store.getItem(key);
      if (value !== null && value !== "") out.set(key, value);
      // The first-paint copies stay; the rest now live only in the Hub
      if (!FIRST_PAINT_KEYS.has(key)) store.removeItem(key);
    }
  } catch {
    // Blocked storage: nothing to carry over
  }
  return out;
}

/**
 * Take the Hub's settings. A preference the Hub doesn't have yet but this
 * browser kept (older versions) is handed to the Hub; writes made here that
 * the Hub hasn't acknowledged win over what it sent.
 */
export function hydrateHubPrefs(settings: Record<string, string> | null | undefined): void {
  const fromHub = new Map<string, string>();
  for (const [settingKey, value] of Object.entries(settings ?? {})) {
    if (!settingKey.startsWith(HUB_PREF_PREFIX) || !value) continue;
    fromHub.set(settingKey.slice(HUB_PREF_PREFIX.length), value);
  }
  // Handed to the Hub below, and in use here meanwhile
  const carried = new Map<string, string>();
  for (const [key, value] of takeLegacyLocalValues()) {
    if (unsent.has(key)) continue;
    const hubValue = fromHub.get(key);
    if (hubValue === undefined) {
      carried.set(key, value);
      continue;
    }
    const merged = legacyMergers.get(key)?.(hubValue, value) ?? hubValue;
    if (merged !== hubValue) carried.set(key, merged);
  }

  const before = new Map<string, string | null>();
  const touched = new Set<string>([
    ...values.keys(),
    ...fromHub.keys(),
    ...carried.keys(),
    ...FIRST_PAINT_KEYS,
  ]);
  for (const key of touched) before.set(key, getValue(key));

  for (const key of [...values.keys()]) {
    if (!unsent.has(key) && !fromHub.has(key)) values.delete(key);
  }
  for (const [key, value] of fromHub) {
    if (!unsent.has(key)) values.set(key, value);
  }
  for (const [key, value] of carried) {
    values.set(key, value);
    unsent.set(key, value);
  }
  hydrated = true;

  for (const key of touched) {
    const after = getValue(key);
    if (FIRST_PAINT_KEYS.has(key)) writeLocal(key, after);
    if (before.get(key) !== after) announce(key);
  }
  scheduleFlush();
}

/** Whether the Hub's values have arrived in this page. */
export function hubPrefsHydrated(): boolean {
  return hydrated;
}

/** Tests only: forget every value (listeners stay: modules subscribe once). */
export function resetHubPrefsForTests(): void {
  values.clear();
  unsent.clear();
  writer = null;
  hydrated = false;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
}
