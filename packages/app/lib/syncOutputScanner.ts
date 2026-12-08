// Decides when the terminal view should hold painting, from the raw PTY stream.
//
// Two independent holds:
// - sync: DEC mode 2026, ESC[?2026h ... ESC[?2026l.
// - replay: a TUI reprinting its whole conversation (agy, Claude Code). Starts at
//   ESC[3J and ends at the first later ESC[?25h or ESC[?2026l.

type Marker = "bsu" | "esu" | "clearHistory" | "showCursor";

const MARKERS: ReadonlyArray<{ kind: Marker; bytes: Uint8Array }> = (
  [
    ["bsu", "\x1b[?2026h"],
    ["esu", "\x1b[?2026l"],
    ["clearHistory", "\x1b[3J"],
    ["showCursor", "\x1b[?25h"],
  ] as const
).map(([kind, text]) => ({ kind, bytes: new TextEncoder().encode(text) }));

const ESC = 0x1b;

// True when buf[at..] agrees with the marker for as far as both go.
function agrees(buf: Uint8Array, at: number, marker: Uint8Array): boolean {
  const len = Math.min(marker.length, buf.length - at);
  for (let i = 0; i < len; i++) {
    if (buf[at + i] !== marker[i]) return false;
  }
  return true;
}

/**
 * Scans one chunk. `nextTail` is only an incomplete marker prefix, so a marker is
 * never seen twice. `replayBytes` is how much of this chunk the replay hold covers.
 */
export function scanOutputMarkers(
  tail: Uint8Array,
  chunk: Uint8Array,
  state: { inSync: boolean; inReplay: boolean },
): { inSync: boolean; inReplay: boolean; replayBytes: number; nextTail: Uint8Array } {
  let combined = chunk;
  if (tail.length > 0) {
    combined = new Uint8Array(tail.length + chunk.length);
    combined.set(tail, 0);
    combined.set(chunk, tail.length);
  }
  let { inSync, inReplay } = state;
  // Offset of the ESC[3J end when the replay began inside this chunk.
  let replayFrom = -1;
  let nextTail: Uint8Array = new Uint8Array(0);
  for (let i = combined.indexOf(ESC); i !== -1; i = combined.indexOf(ESC, i + 1)) {
    const marker = MARKERS.find((m) => agrees(combined, i, m.bytes));
    if (!marker) continue;
    if (i + marker.bytes.length > combined.length) {
      nextTail = combined.slice(i);
      break;
    }
    if (marker.kind === "bsu") {
      inSync = true;
    } else if (marker.kind === "esu") {
      inSync = false;
      inReplay = false;
    } else if (marker.kind === "showCursor") {
      inReplay = false;
    } else if (!inReplay) {
      inReplay = true;
      replayFrom = i + marker.bytes.length;
    }
  }
  let replayBytes = 0;
  if (inReplay) {
    // A hold that was already running keeps counting whole chunks.
    replayBytes = state.inReplay || replayFrom < 0 ? chunk.length : combined.length - replayFrom;
  }
  return { inSync, inReplay, replayBytes, nextTail };
}

// Fallbacks so a replay hold can neither freeze nor lag the screen.
/** Below this a hold is likely a plain `clear` (3J with no ?25h). */
export const REPLAY_SMALL_HOLD_BYTES = 4096;
export const REPLAY_SMALL_QUIET_MS = 60;
/** Quiet time for a real replay; rides out network gaps. */
export const REPLAY_QUIET_MS = 250;
/** Hard cap from the start of the hold. */
export const REPLAY_MAX_HOLD_MS = 1500;
/** Smaller chunks (spinners) do not postpone the quiet deadline. */
export const REPLAY_BULK_CHUNK_BYTES = 512;

export interface ReplayHold {
  startedAt: number;
  lastBulkAt: number;
  heldBytes: number;
}

/** Starts a hold (`hold` null) or accounts one more chunk to it. */
export function extendReplayHold(
  hold: ReplayHold | null,
  now: number,
  replayBytes: number,
  chunkLength: number,
): ReplayHold {
  if (!hold) return { startedAt: now, lastBulkAt: now, heldBytes: replayBytes };
  return {
    startedAt: hold.startedAt,
    lastBulkAt: chunkLength >= REPLAY_BULK_CHUNK_BYTES ? now : hold.lastBulkAt,
    heldBytes: hold.heldBytes + replayBytes,
  };
}

/** Milliseconds until the hold must end without an end marker. */
export function replayHoldDelay(hold: ReplayHold, now: number): number {
  const quiet = hold.heldBytes < REPLAY_SMALL_HOLD_BYTES ? REPLAY_SMALL_QUIET_MS : REPLAY_QUIET_MS;
  const deadline = Math.min(hold.lastBulkAt + quiet, hold.startedAt + REPLAY_MAX_HOLD_MS);
  return Math.max(0, deadline - now);
}
