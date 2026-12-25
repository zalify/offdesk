import { create } from "zustand";
import { unwrapHubWsFrame } from "./hubEventRouter";
import type {
  ConsultProgressEvent,
  ConsultProgressPhase,
} from "./consultApi";

const VALID_PHASES = new Set<ConsultProgressPhase>([
  "started",
  "completed",
  "skipped",
  "failed",
]);

function asOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNonNegativeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

export function parseConsultProgressEvent(
  raw: unknown,
): ConsultProgressEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "consult_progress") return null;
  if (typeof obj.request_id !== "string" || obj.request_id.trim().length === 0) {
    return null;
  }
  if (
    typeof obj.phase !== "string" ||
    !VALID_PHASES.has(obj.phase as ConsultProgressPhase)
  ) {
    return null;
  }

  return {
    type: "consult_progress",
    request_id: obj.request_id,
    terminal_id: asOptionalString(obj.terminal_id),
    bot_id: asOptionalString(obj.bot_id),
    phase: obj.phase as ConsultProgressPhase,
    reason: asOptionalString(obj.reason),
    engine: asOptionalString(obj.engine),
    model: asOptionalString(obj.model),
    effort: asOptionalString(obj.effort),
    duration_ms: asNonNegativeNumber(obj.duration_ms),
    recommendation: asOptionalString(obj.recommendation),
    blind_spots_count: Math.floor(asNonNegativeNumber(obj.blind_spots_count)),
    skip_reason: asOptionalString(obj.skip_reason),
    error: asOptionalString(obj.error),
  };
}

export interface ConsultProgressState {
  byTerminalId: Record<string, ConsultProgressEvent>;
  byBotId: Record<string, ConsultProgressEvent>;
  dismissedRequestIds: Record<string, true>;
  latest: ConsultProgressEvent | null;
  ingest: (event: ConsultProgressEvent) => void;
  dismiss: (requestId: string) => void;
  clearForThread: (
    terminalId?: string | null,
    botId?: string | null,
  ) => void;
  reset: () => void;
}

export const useConsultProgressStore = create<ConsultProgressState>((set) => ({
  byTerminalId: {},
  byBotId: {},
  dismissedRequestIds: {},
  latest: null,

  ingest: (event) =>
    set((state) => {
      const nextByTerminal = event.terminal_id
        ? { ...state.byTerminalId, [event.terminal_id]: event }
        : state.byTerminalId;
      const nextByBot = event.bot_id
        ? { ...state.byBotId, [event.bot_id]: event }
        : state.byBotId;
      let nextDismissed = state.dismissedRequestIds;
      if (event.phase === "started" && nextDismissed[event.request_id]) {
        const copy = { ...nextDismissed };
        delete copy[event.request_id];
        nextDismissed = copy;
      }
      return {
        byTerminalId: nextByTerminal,
        byBotId: nextByBot,
        dismissedRequestIds: nextDismissed,
        latest: event,
      };
    }),

  dismiss: (requestId) => {
    if (!requestId) return;
    set((state) => ({
      dismissedRequestIds: {
        ...state.dismissedRequestIds,
        [requestId]: true,
      },
    }));
  },

  clearForThread: (terminalId, botId) =>
    set((state) => {
      let changed = false;
      let nextByTerminal = state.byTerminalId;
      let nextByBot = state.byBotId;
      if (terminalId && terminalId in nextByTerminal) {
        nextByTerminal = { ...nextByTerminal };
        delete nextByTerminal[terminalId];
        changed = true;
      }
      if (botId && botId in nextByBot) {
        nextByBot = { ...nextByBot };
        delete nextByBot[botId];
        changed = true;
      }
      if (!changed) return state;
      return {
        byTerminalId: nextByTerminal,
        byBotId: nextByBot,
      };
    }),

  reset: () =>
    set({
      byTerminalId: {},
      byBotId: {},
      dismissedRequestIds: {},
      latest: null,
    }),
}));

export function ingestConsultProgress(event: ConsultProgressEvent): void {
  useConsultProgressStore.getState().ingest(event);
}

export function dismissConsultProgress(requestId: string): void {
  useConsultProgressStore.getState().dismiss(requestId);
}

export function resetConsultProgressStore(): void {
  useConsultProgressStore.getState().reset();
}

/**
 * Inspects a raw `/ws/events` frame (direct or `{ seq, event }` envelope) and
 * ingests valid `consult_progress` events into the client store.
 * Returns `true` when the frame was a valid `consult_progress` event.
 */
export function dispatchConsultProgressFrame(
  raw: Record<string, unknown>,
): boolean {
  const unwrapped = unwrapHubWsFrame(raw);
  if (unwrapped.eventType !== "consult_progress") return false;
  const parsed = parseConsultProgressEvent(unwrapped.payload);
  if (!parsed) return false;
  ingestConsultProgress(parsed);
  return true;
}

/**
 * Selects the active, non-dismissed `ConsultProgressEvent` for a chat thread.
 * Prefers exact `terminalId` match; falls back to `botId` only when the
 * bot-level event has no conflicting `terminal_id`.
 */
export function selectConsultProgressForThread(
  state: Pick<
    ConsultProgressState,
    "byTerminalId" | "byBotId" | "dismissedRequestIds"
  >,
  terminalId?: string | null,
  botId?: string | null,
): ConsultProgressEvent | null {
  let candidate: ConsultProgressEvent | null = null;
  if (terminalId && state.byTerminalId[terminalId]) {
    candidate = state.byTerminalId[terminalId];
  } else if (botId && state.byBotId[botId]) {
    const botEvent = state.byBotId[botId];
    if (
      !terminalId ||
      !botEvent.terminal_id ||
      botEvent.terminal_id === terminalId
    ) {
      candidate = botEvent;
    }
  }
  if (!candidate) return null;
  if (state.dismissedRequestIds[candidate.request_id]) return null;
  return candidate;
}

export function useConsultProgress(
  terminalId?: string | null,
  botId?: string | null,
): ConsultProgressEvent | null {
  return useConsultProgressStore((state) =>
    selectConsultProgressForThread(state, terminalId, botId),
  );
}
