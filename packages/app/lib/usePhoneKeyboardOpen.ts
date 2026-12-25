import { useEffect, useState } from "react";
import { isTauriMobile } from "./platform";

/** Fields that bring up the soft keyboard when focused. */
const EDITABLE_SELECTOR =
  'textarea,[contenteditable="true"],input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="range"]):not([type="color"])';

/** How much the visual viewport must shrink before it counts as a keyboard. */
export const KEYBOARD_MIN_INSET = 120;

export interface KeyboardSignals {
  /** The last `offdesk:keyboard-visibility` the iOS app sent, or null before any. */
  native: boolean | null;
  editableFocused: boolean;
  /** `window.innerHeight`: iOS keeps it when the keyboard opens. */
  layoutHeight: number;
  /** `visualViewport.height`: shrinks by the keyboard. */
  viewportHeight: number;
}

/**
 * Whether the soft keyboard is up. The iOS app reports it natively; mobile
 * Safari has no event, so there a focused field plus a visual viewport that
 * shrank by a keyboard's height stands in for it.
 */
export function softKeyboardOpen(s: KeyboardSignals): boolean {
  if (s.native !== null) return s.native;
  return s.editableFocused && s.layoutHeight - s.viewportHeight > KEYBOARD_MIN_INSET;
}

function editableFocused(): boolean {
  const active = typeof document === "undefined" ? null : document.activeElement;
  return active instanceof HTMLElement && active.matches(EDITABLE_SELECTOR);
}

/**
 * Tracks the soft keyboard on iOS, so the phone shell can drop the bottom
 * dock and let the composer sit right on the keyboard (OFF-196).
 */
export function usePhoneKeyboardOpen(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      setOpen(false);
      return;
    }
    let native: boolean | null = null;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setOpen(
        softKeyboardOpen({
          native,
          editableFocused: editableFocused(),
          layoutHeight: window.innerHeight,
          viewportHeight: window.visualViewport?.height ?? window.innerHeight,
        }),
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const onNative = (event: Event) => {
      const visible: unknown = (event as CustomEvent).detail;
      if (typeof visible !== "boolean") return;
      native = visible;
      // Apply at once: the keyboard animation starts with this event.
      if (frame) cancelAnimationFrame(frame);
      measure();
    };
    const vv = window.visualViewport;
    window.addEventListener("offdesk:keyboard-visibility", onNative);
    vv?.addEventListener("resize", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    measure();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("offdesk:keyboard-visibility", onNative);
      vv?.removeEventListener("resize", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
    };
  }, [enabled]);
  return enabled && open;
}

/**
 * Android's app pads its content for the system bars and the keyboard itself, so
 * `env(safe-area-inset-*)` on top would pad twice.
 */
export function nativePadsSafeArea(): boolean {
  return (
    isTauriMobile() && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)
  );
}
