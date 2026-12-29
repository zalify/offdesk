import type { BotEventEntry, BotSessionInfo } from "./api";

export type BotSyncEvent =
  | { type: "agent_session_created"; session: BotSessionInfo }
  | { type: "agent_session_updated"; session: BotSessionInfo }
  | { type: "agent_session_destroyed"; session_id: string }
  | {
      type: "agent_session_event";
      session_id: string;
      seq: number;
      event: Record<string, unknown>;
      /**
       * Set on events the Hub sends again after a lost connection: they happened at some
       * point after this time, not when they arrived.
       */
      missed_since_ms?: number;
    }
  | {
      type: "agent_session_rewound";
      session_id: string;
      cut_before_seq: number;
      last_event_seq: number;
      files_restored?: boolean;
      portable?: boolean;
    };

export function isBotSyncEvent(event: unknown): event is BotSyncEvent {
  if (!event || typeof event !== "object") return false;
  const t = (event as { type?: unknown }).type;
  return (
    t === "agent_session_created" ||
    t === "agent_session_updated" ||
    t === "agent_session_destroyed" ||
    t === "agent_session_event" ||
    t === "agent_session_rewound"
  );
}

type Listener = (event: BotSyncEvent) => void;
const listeners = new Set<Listener>();

export function emitBotSyncEvent(event: BotSyncEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeBotSyncEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Merge a live WS event into a Bot's ordered event list without duplicating seqs. */
export function mergeBotEventEntry(
  prev: readonly BotEventEntry[],
  incoming: BotEventEntry,
): BotEventEntry[] {
  if (prev.length === 0) return [incoming];
  const last = prev[prev.length - 1];
  if (incoming.seq > last.seq) {
    return [...prev, incoming];
  }
  if (prev.some((e) => e.seq === incoming.seq)) {
    return prev as BotEventEntry[];
  }
  const next = [...prev, incoming];
  next.sort((a, b) => a.seq - b.seq);
  return next;
}
