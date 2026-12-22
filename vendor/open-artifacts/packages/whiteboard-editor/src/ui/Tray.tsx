/**
 * A tray above the tool bar (the pen's, the arrow's, the shapes'). Escape in
 * it puts the focus back on the tool bar button that opened it; a tool
 * picked from the keyboard in a menu can ask the next tray to take the focus.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { Card } from './chrome.tsx';

/** The tool bar button a tray belongs to (its `data-wb-opener`). */
export type TrayOpener = 'draw' | 'shapes';

/** Until when (ms, `performance.now()`) a tray that opens takes the focus. */
let focusTrayUntil = 0;
const FOCUS_TRAY_WITHIN_MS = 1000;

/** The tray that opens next, right after this, takes the focus (a tool picked from the keyboard). */
export function focusTrayOnOpen(): void {
  focusTrayUntil = performance.now() + FOCUS_TRAY_WITHIN_MS;
}

/** Whether a tray opening now is to take the focus (asked once). */
export function trayTakesFocus(): boolean {
  if (performance.now() > focusTrayUntil) return false;
  focusTrayUntil = 0;
  return true;
}

/** Puts the focus back on the tool bar button a tray belongs to; `false` when it is not there. */
export function focusTrayOpener(opener: TrayOpener): boolean {
  const button = document.querySelector<HTMLElement>(`.wb-fbar button[data-wb-opener="${opener}"], .wb-fbar [data-wb-opener="${opener}"] button`);
  if (button === null) return false;
  button.focus({ preventScroll: true });
  return true;
}

/** A tray above the bar. */
export function Tray({ label, opener, children }: { label: string; opener: TrayOpener; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (trayTakesFocus()) ref.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
  }, []);
  return (
    <Card
      ref={ref}
      role="toolbar"
      aria-label={label}
      className="wb-tray"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (focusTrayOpener(opener)) event.preventDefault();
      }}
    >
      {children}
    </Card>
  );
}
