// Shared client state for terminal Bots: the Bot list (one fetch, light polling, refresh
// on adopt/archive) and the requests that open the adopt/edit/archive dialogs and the
// ledger. A tiny external store so the tab bar, the sessions sidebar, the status line
// and the dialog host stay decoupled.

import { useEffect, useSyncExternalStore } from "react";

import type { BotCreateContext } from "@/components/BotCreateDialog.web";
import { loadCachedBots, peekCachedBots, saveCachedBots } from "./localFirstCache";
import { listTerminalBots, type BotSleepState, type TerminalBot } from "./terminalBotsApi";
import { readLedgerDocked, writeLedgerDocked } from "./teamHome";

export const BOTS_POLL_MS = 45_000;
const POLL_MS = BOTS_POLL_MS;

export type BotDialogRequest =
  | { kind: "adopt"; terminalId: string; defaultName: string; defaultSpaceId?: string | null }
  | { kind: "import"; defaultSpaceId?: string | null }
  | { kind: "create"; isManager: boolean }
  | { kind: "edit"; bot: TerminalBot }
  | { kind: "switch_runtime"; bot: TerminalBot }
  | { kind: "archive"; bot: TerminalBot }
  | { kind: "dossier"; bot: TerminalBot; tab?: DossierTabId };

export type DossierTabId = "soul" | "rules" | "memory" | "journal" | "routines" | "team";

export interface LedgerRequest {
  botId?: string | null;
  /** Open this item's detail (id). */
  itemId?: string | null;
  /** Bumped so repeated requests re-apply. */
  nonce: number;
}

interface BotsState {
  bots: TerminalBot[];
  loaded: boolean;
  dialog: BotDialogRequest | null;
  ledger: LedgerRequest | null;
  teamListOpen: boolean;
}

let state: BotsState = { bots: [], loaded: false, dialog: null, ledger: null, teamListOpen: false };
const listeners = new Set<() => void>();
let nonce = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;
let hasNetworkBots = false;
let visibilityBound = false;

function set(next: Partial<BotsState>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function handleVisibilityChange(): void {
  if (typeof document !== "undefined" && document.visibilityState === "visible") {
    void refreshBots();
  }
}

function bindVisibilityListener(): void {
  if (visibilityBound || typeof document === "undefined") return;
  document.addEventListener("visibilitychange", handleVisibilityChange);
  visibilityBound = true;
}

function unbindVisibilityListener(): void {
  if (!visibilityBound || typeof document === "undefined") return;
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  visibilityBound = false;
}

/**
 * Hydrate `state.bots` immediately from `localFirstCache` on startup so sidebar
 * Agents render in < 5 ms before the first network response returns. Never
 * overwrites fresher network state.
 */
export async function hydrateBotsFromCache(): Promise<void> {
  if (hasNetworkBots) return;
  const peeked = peekCachedBots();
  if (peeked && peeked.length > 0 && !hasNetworkBots && state.bots.length === 0) {
    set({ bots: peeked.filter((b) => !b.archived_at), loaded: true });
    return;
  }
  const cached = await loadCachedBots();
  if (!hasNetworkBots && cached && cached.length > 0 && state.bots.length === 0) {
    set({ bots: cached.filter((b) => !b.archived_at), loaded: true });
  }
}

// Kick off local-first hydration immediately at module startup in browser runtimes.
if (typeof window !== "undefined") {
  void hydrateBotsFromCache();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      unbindVisibilityListener();
    }
  };
}

/** Fetch the active Bots now (all Spaces). Errors keep the previous list. */
export function refreshBots(): Promise<void> {
  if (inflight) return inflight;
  inflight = listTerminalBots({ kind: "all" })
    .then((bots) => {
      const active = (bots ?? []).filter((b) => !b.archived_at);
      hasNetworkBots = true;
      set({ bots: active, loaded: true });
      void saveCachedBots(active);
    })
    .catch(() => {
      // Older hubs without /api/terminal-bots, or a transient error: keep what we have.
      if (!state.loaded) set({ loaded: true });
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Apply a live `bot_sleep_state_changed` WS event immediately, then refresh authoritative state. */
export function applyBotSleepStateChanged(event: {
  bot_id: string;
  sleep_state: BotSleepState;
  hibernated_at?: number | null;
}): void {
  const idx = state.bots.findIndex((b) => b.id === event.bot_id);
  if (idx !== -1) {
    const prev = state.bots[idx];
    const hibernatedAt =
      event.hibernated_at !== undefined
        ? event.hibernated_at
        : event.sleep_state === "hibernated"
          ? prev.hibernated_at ?? Date.now()
          : null;
    const nextBot: TerminalBot = {
      ...prev,
      sleep_state: event.sleep_state,
      hibernated_at: hibernatedAt,
      ...(event.sleep_state === "active"
        ? { reachable: true }
        : event.sleep_state === "hibernated"
          ? { reachable: false }
          : null),
    };
    const nextBots = state.bots.slice();
    nextBots[idx] = nextBot;
    set({ bots: nextBots });
  }
  void refreshBots();
}

/** Current Bot list snapshot (for non-React readers and tests). */
export function getTerminalBotsSnapshot(): TerminalBot[] {
  return state.bots;
}

/** Subscribe to the Bot list; the first subscriber starts the 45s visibility-aware poll. */
export function useTerminalBots(): { bots: TerminalBot[]; loaded: boolean } {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => {
    void hydrateBotsFromCache();
    void refreshBots();
    bindVisibilityListener();
    if (!timer) {
      timer = setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          return;
        }
        void refreshBots();
      }, POLL_MS);
    }
  }, []);
  return { bots: snapshot.bots, loaded: snapshot.loaded };
}

/** Bot by terminal id. */
export function botForTerminal(bots: TerminalBot[], terminalId: string): TerminalBot | null {
  return bots.find((b) => b.terminal_id === terminalId) ?? null;
}

export function useBotDialogRequest(): BotDialogRequest | null {
  return useSyncExternalStore(subscribe, () => state.dialog, () => state.dialog);
}

export function openBotDialog(request: BotDialogRequest): void {
  set({ dialog: request });
}

export function closeBotDialog(): void {
  set({ dialog: null });
}

export function useLedgerRequest(): LedgerRequest | null {
  return useSyncExternalStore(subscribe, () => state.ledger, () => state.ledger);
}

export function openLedger(opts: { botId?: string | null; itemId?: string | null } = {}): void {
  nonce += 1;
  set({ ledger: { botId: opts.botId ?? null, itemId: opts.itemId ?? null, nonce } });
}

export function closeLedger(): void {
  set({ ledger: null });
}

// Reveal request for the sidebar Team section (status-line 「Bots」): the section expands and
// scrolls into view. consumeTeamReveal makes it one-shot, so a remounted sidebar doesn't replay it.
let teamRevealNonce = 0;
let teamRevealConsumed = 0;
const revealListeners = new Set<() => void>();

export function requestTeamReveal(): void {
  teamRevealNonce += 1;
  for (const l of revealListeners) l();
}

export function consumeTeamReveal(): boolean {
  if (teamRevealNonce === teamRevealConsumed) return false;
  teamRevealConsumed = teamRevealNonce;
  return true;
}

export function subscribeTeamReveal(listener: () => void): () => void {
  revealListeners.add(listener);
  return () => {
    revealListeners.delete(listener);
  };
}

// Whether the ledger is docked as a right-hand column (persisted); undocked it is the overlay.
let ledgerDocked = readLedgerDocked();
const dockListeners = new Set<() => void>();

export function useLedgerDocked(): boolean {
  return useSyncExternalStore(
    (l) => {
      dockListeners.add(l);
      return () => dockListeners.delete(l);
    },
    () => ledgerDocked,
    () => false,
  );
}

export function setLedgerDocked(next: boolean): void {
  if (ledgerDocked === next) return;
  ledgerDocked = next;
  writeLedgerDocked(next);
  for (const l of dockListeners) l();
}

export function useTeamListOpen(): boolean {
  return useSyncExternalStore(subscribe, () => state.teamListOpen, () => state.teamListOpen);
}

export function openTeamList(): void {
  set({ teamListOpen: true });
}

export function closeTeamList(): void {
  set({ teamListOpen: false });
}

export function toggleTeamList(): void {
  set({ teamListOpen: !state.teamListOpen });
}

// What the dispatcher card needs from the workbench (machines, control lease, device id). The
// workbench's BotDialogHost publishes it, so the sidebar and the phone Team home don't need it
// threaded through their props.
let dispatchContext: BotCreateContext | null = null;
const dispatchListeners = new Set<() => void>();

export function setDispatchContext(next: BotCreateContext | null): void {
  dispatchContext = next;
  for (const l of dispatchListeners) l();
}

export function useDispatchContext(): BotCreateContext | null {
  return useSyncExternalStore(
    (l) => {
      dispatchListeners.add(l);
      return () => dispatchListeners.delete(l);
    },
    () => dispatchContext,
    () => null,
  );
}
