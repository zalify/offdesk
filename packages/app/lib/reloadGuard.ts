import { useEffect } from "react";

type Listener = () => void;

const activeTokens = new Map<symbol, string>();
const listeners = new Set<Listener>();
let composing = false;
let domListenersInstalled = false;
let blurTimer: ReturnType<typeof setTimeout> | null = null;

const TEXT_INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * True when `el` is a terminal input helper textarea. Sitting inside a live
 * terminal must NOT block Web UI hot-reloads because terminal sessions live
 * on the Hub / pty-daemon and reconnect seamlessly with their control lease.
 */
export function isTerminalInputElement(el: Element | null): boolean {
  if (!el) return false;
  if (el.getAttribute("data-offdesk-terminal-input") === "true") return true;
  if (el.classList?.contains("xterm-helper-textarea")) return true;
  if (el.tagName === "TEXTAREA" && el.getAttribute("aria-label") === "Terminal input") {
    return true;
  }
  return false;
}

/**
 * True when `el` is a non-terminal editable field (form input, textarea,
 * select, or contenteditable) where a reload would disrupt typing.
 */
export function isEditableElement(el: Element | null): boolean {
  if (!el || isTerminalInputElement(el)) return false;
  const tag = el.tagName?.toUpperCase();
  if (tag === "TEXTAREA") {
    const ta = el as HTMLTextAreaElement;
    return !ta.disabled && !ta.readOnly;
  }
  if (tag === "SELECT") {
    const sel = el as HTMLSelectElement;
    return !sel.disabled;
  }
  if (tag === "INPUT") {
    const inp = el as HTMLInputElement;
    if (inp.disabled || inp.readOnly) return false;
    const type = (inp.getAttribute("type") ?? inp.type ?? "text").toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  const ce = el.getAttribute("contenteditable");
  if (ce === "" || ce === "true" || (el as HTMLElement).isContentEditable) {
    return true;
  }
  return false;
}

function handleFocusIn() {
  if (blurTimer !== null) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
  notify();
}

function handleFocusOut() {
  // Wait a tick so `document.activeElement` reflects the newly focused target
  // (or `document.body` if focus left the input).
  if (blurTimer !== null) clearTimeout(blurTimer);
  blurTimer = setTimeout(() => {
    blurTimer = null;
    notify();
  }, 0);
}

function handleCompositionStart() {
  composing = true;
  notify();
}

function handleCompositionEnd() {
  composing = false;
  notify();
}

function installDomListeners() {
  if (domListenersInstalled || typeof document === "undefined") return;
  domListenersInstalled = true;
  document.addEventListener("focusin", handleFocusIn, true);
  document.addEventListener("focusout", handleFocusOut, true);
  document.addEventListener("compositionstart", handleCompositionStart, true);
  document.addEventListener("compositionend", handleCompositionEnd, true);
}

function uninstallDomListeners() {
  if (!domListenersInstalled || typeof document === "undefined") return;
  domListenersInstalled = false;
  document.removeEventListener("focusin", handleFocusIn, true);
  document.removeEventListener("focusout", handleFocusOut, true);
  document.removeEventListener("compositionstart", handleCompositionStart, true);
  document.removeEventListener("compositionend", handleCompositionEnd, true);
  if (blurTimer !== null) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
}

/**
 * Register a reload blocker (e.g. unsaved Note/File/Todo edit or in-flight upload).
 * Returns an idempotent cleanup function.
 */
export function registerReloadBlocker(key: string): () => void {
  const token = Symbol(key);
  activeTokens.set(token, key);
  notify();
  return () => {
    if (activeTokens.delete(token)) {
      notify();
    }
  };
}

/**
 * React hook wrapper around `registerReloadBlocker`.
 */
export function useReloadBlocker(key: string, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return registerReloadBlocker(key);
  }, [key, active]);
}

/**
 * True when reloading the page would discard unsaved edits, abort an active
 * file transfer, or interrupt typing/IME composition in a non-terminal input.
 */
export function isReloadBlocked(): boolean {
  if (activeTokens.size > 0) return true;
  if (composing) return true;
  if (typeof document !== "undefined" && isEditableElement(document.activeElement)) {
    return true;
  }
  return false;
}

/** Diagnostic list of active reload blocker reasons (for tests/logging). */
export function getActiveReloadBlockers(): string[] {
  const reasons = new Set<string>(activeTokens.values());
  if (composing) reasons.add("ime");
  if (typeof document !== "undefined" && isEditableElement(document.activeElement)) {
    reasons.add("active-input");
  }
  return Array.from(reasons);
}

/**
 * Subscribe to changes in reload-blocked state (registered blockers, IME
 * composition, and non-terminal input focus transitions).
 */
export function subscribeReloadBlocked(listener: Listener): () => void {
  listeners.add(listener);
  installDomListeners();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      uninstallDomListeners();
    }
  };
}

/** Reset internal state between unit tests. */
export function resetReloadGuardForTests(): void {
  activeTokens.clear();
  listeners.clear();
  composing = false;
  uninstallDomListeners();
}
