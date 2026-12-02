export interface NativeResizeDims {
  cols: number;
  rows: number;
}

export interface NativeTerminalFitDecisionInput {
  target: NativeResizeDims;
  remotePty: NativeResizeDims;
  lastSent: NativeResizeDims | null;
  canResizeTerminal: boolean;
  skipIfUnchanged: boolean;
  immediate: boolean;
}

export type NativeTerminalFitDecision =
  | { send: false; syncLastSentToTarget: boolean }
  | { send: true; immediate: boolean };

/**
 * Pure resize decision for `TerminalView.native.tsx`.
 *
 * Authoritative size comparison is ALWAYS against `remotePty` (Hub-reported
 * PTY dimensions), never against the cached local container grid (`dimsRef`).
 * That guarantees:
 * - Same-size resizes are never forwarded to the PTY (no spurious SIGWINCH).
 * - Explicit manual fits (`skipIfUnchanged: false`, e.g. "[fit to this window]")
 *   and tab-switch refits (`skipIfUnchanged: true`) both fire whenever another
 *   device changed the remote PTY size, even if the desktop container itself
 *   never changed dimensions.
 */
export function decideNativeTerminalResize(
  input: NativeTerminalFitDecisionInput,
): NativeTerminalFitDecision {
  if (!input.canResizeTerminal) {
    return { send: false, syncLastSentToTarget: false };
  }
  if (
    input.remotePty.cols === input.target.cols &&
    input.remotePty.rows === input.target.rows
  ) {
    return { send: false, syncLastSentToTarget: true };
  }
  if (
    input.skipIfUnchanged &&
    input.lastSent &&
    input.lastSent.cols === input.target.cols &&
    input.lastSent.rows === input.target.rows
  ) {
    return { send: false, syncLastSentToTarget: false };
  }
  return {
    send: true,
    // Manual explicit fits (skipIfUnchanged === false) should respond without
    // waiting on the drag debounce timer.
    immediate: input.immediate || !input.skipIfUnchanged,
  };
}

export interface HoverAutoFitInput {
  pointerType: string;
  isVisible: boolean;
  canResizeTerminal: boolean;
  socketOpen: boolean;
  hasInitialFrame: boolean;
  target: NativeResizeDims;
  remotePty: NativeResizeDims;
  nowMs: number;
  lastAttempt: { cols: number; rows: number; atMs: number } | null;
  cooldownMs?: number;
}

/**
 * Pure guard for auto-fitting a mismatched desktop terminal pane when the user
 * moves the mouse onto it.
 *
 * Returns `true` ONLY when:
 * - pointer is non-touch (desktop mouse / pen)
 * - pane is visible, controllable (`canResizeTerminal`), connected, and has
 *   already received its initial snapshot frame (never races attach snapshot)
 * - remote PTY dimensions actually differ from the container's fitted grid
 * - the same target dimensions were not already attempted within `cooldownMs`
 */
export function shouldAutoFitOnPointerEnter(input: HoverAutoFitInput): boolean {
  if (input.pointerType === "touch") return false;
  if (!input.isVisible || !input.canResizeTerminal) return false;
  if (!input.socketOpen || !input.hasInitialFrame) return false;
  if (
    input.remotePty.cols === input.target.cols &&
    input.remotePty.rows === input.target.rows
  ) {
    return false;
  }
  const cooldownMs = input.cooldownMs ?? 1000;
  if (
    input.lastAttempt &&
    input.lastAttempt.cols === input.target.cols &&
    input.lastAttempt.rows === input.target.rows &&
    input.nowMs - input.lastAttempt.atMs < cooldownMs
  ) {
    return false;
  }
  return true;
}
