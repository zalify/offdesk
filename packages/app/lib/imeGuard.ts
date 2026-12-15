/**
 * Unified IME composition guard for Enter-to-submit inputs/textareas on web &
 * macOS WKWebView (Tauri).
 *
 * macOS WKWebView / Safari fires `compositionend` *before* the `keydown` event
 * for the Enter key that confirmed an IME candidate (e.g. confirming an English
 * word like "mogiu" or a Chinese phrase in Pinyin), so `e.nativeEvent.isComposing`
 * is already `false` when `onKeyDown` runs.
 *
 * By tracking `compositionstart` / `compositionend` globally in the capture
 * phase on `document` and applying a short post-compositionend window (120ms),
 * every input in the app gets reliable protection with a single check:
 *
 *   if (isImeComposingEvent(e)) return;
 */

const WKWEBVIEW_POST_COMPOSITION_GUARD_MS = 120;

let listenerAttached = false;
let documentComposing = false;
let lastCompositionEndAt = 0;

function ensureGlobalCompositionListeners(): void {
  if (listenerAttached || typeof document === "undefined") return;
  listenerAttached = true;
  document.addEventListener(
    "compositionstart",
    () => {
      documentComposing = true;
    },
    true,
  );
  document.addEventListener(
    "compositionend",
    () => {
      documentComposing = false;
      lastCompositionEndAt = Date.now();
    },
    true,
  );
}

/** Optional explicit hook-in for components that also wire onCompositionStart/End. */
export function markImeCompositionStart(): void {
  documentComposing = true;
}

/** Optional explicit hook-in for components that also wire onCompositionEnd. */
export function markImeCompositionEnd(now = Date.now()): void {
  documentComposing = false;
  lastCompositionEndAt = now;
}

/** Reset internal state (for unit tests only). */
export function resetImeGuardForTests(): void {
  documentComposing = false;
  lastCompositionEndAt = 0;
}

export interface ImeKeyEventLike {
  key?: string;
  keyCode?: number;
  isComposing?: boolean;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

/**
 * Returns `true` when a `keydown` event is part of an active IME composition or
 * the trailing Enter fired by macOS WKWebView right after `compositionend`.
 */
export function isImeComposingEvent(
  event: ImeKeyEventLike,
  now = Date.now(),
): boolean {
  ensureGlobalCompositionListeners();
  const native = event.nativeEvent;
  if (event.isComposing || native?.isComposing) return true;
  if (event.keyCode === 229 || native?.keyCode === 229) return true;
  if (event.key === "Process") return true;
  if (documentComposing) return true;
  if (
    lastCompositionEndAt > 0 &&
    now - lastCompositionEndAt < WKWEBVIEW_POST_COMPOSITION_GUARD_MS
  ) {
    return true;
  }
  return false;
}
