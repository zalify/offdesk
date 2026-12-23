/**
 * Unified IME composition guard for Enter-to-submit inputs/textareas on web &
 * macOS WKWebView (Tauri).
 *
 * macOS WKWebView / Safari fires `compositionend` *before* the `keydown` event
 * for the Enter key that confirmed an IME candidate (e.g. confirming an English
 * word like "mogiu" or a Chinese phrase in Pinyin), so `e.nativeEvent.isComposing`
 * is already `false` when `onKeyDown` runs.
 *
 * That synchronous trailing `keydown` fires within ~0-15ms of `compositionend`.
 * Keeping the post-composition guard tight (35ms instead of 120ms) prevents
 * fast Chinese typists who press Space/digit to commit a word and then Enter
 * 50-110ms later from getting a stray newline instead of sending.
 *
 * We also clear `documentComposing` on blur / focusout / tab-hidden so an
 * interrupted composition (clicking another Agent, switching apps) can never
 * leave Enter permanently stuck in composing mode.
 */

export const WKWEBVIEW_POST_COMPOSITION_GUARD_MS = 35;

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
  document.addEventListener(
    "focusout",
    () => {
      documentComposing = false;
    },
    true,
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      documentComposing = false;
    }
  });
  if (typeof window !== "undefined") {
    window.addEventListener("blur", () => {
      documentComposing = false;
    });
  }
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

/** Clear active composing state (e.g. on input blur or thread switch). */
export function clearImeCompositionState(): void {
  documentComposing = false;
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
 * Returns `true` while the OS IME is actively composing (callers should return
 * WITHOUT calling `preventDefault()` so the IME itself handles the key).
 */
export function isActiveImeComposingEvent(event: ImeKeyEventLike): boolean {
  ensureGlobalCompositionListeners();
  const native = event.nativeEvent;
  if (event.isComposing || native?.isComposing) return true;
  if (event.keyCode === 229 || native?.keyCode === 229) return true;
  if (event.key === "Process") return true;
  if (documentComposing) return true;
  return false;
}

/**
 * Returns `true` for the synchronous trailing Enter `keydown` macOS WKWebView
 * fires immediately (< 35ms) after `compositionend`. In multi-line textareas,
 * callers should `preventDefault()` and return so it neither submits nor inserts
 * a stray newline.
 */
export function isPostCompositionTrailingEnter(
  event: ImeKeyEventLike,
  now = Date.now(),
): boolean {
  ensureGlobalCompositionListeners();
  if (event.key && event.key !== "Enter") return false;
  return (
    lastCompositionEndAt > 0 &&
    now - lastCompositionEndAt < WKWEBVIEW_POST_COMPOSITION_GUARD_MS
  );
}

/**
 * Returns `true` when a `keydown` event is part of an active IME composition or
 * the trailing Enter fired by macOS WKWebView right after `compositionend`.
 */
export function isImeComposingEvent(
  event: ImeKeyEventLike,
  now = Date.now(),
): boolean {
  return (
    isActiveImeComposingEvent(event) ||
    isPostCompositionTrailingEnter(event, now)
  );
}
