import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

const LONG_PRESS_MS = 480;
const MOVE_TOLERANCE_PX = 8;

/**
 * Long press (or right click) on rows of a list. `bind(target, onTap)` gives a row its
 * handlers; the tap that ends a long press is swallowed, so it doesn't also open the row.
 */
export function useLongPress<T>(onLongPress: (target: T) => void) {
  const timerRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const firedRef = useRef(false);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    originRef.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  const bind = (target: T, onTap: () => void) => ({
    onPointerDown: (e: PointerEvent) => {
      clear();
      firedRef.current = false;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      originRef.current = { x: e.clientX, y: e.clientY, at: performance.now() };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        firedRef.current = true;
        onLongPress(target);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      const origin = originRef.current;
      if (!origin) return;
      if (
        Math.abs(e.clientX - origin.x) > MOVE_TOLERANCE_PX ||
        Math.abs(e.clientY - origin.y) > MOVE_TOLERANCE_PX
      ) {
        clear();
      }
    },
    onPointerUp: () => {
      // On a busy page the finger's lift can be handled before the timer that is already due
      const due =
        timerRef.current !== null &&
        originRef.current !== null &&
        performance.now() - originRef.current.at >= LONG_PRESS_MS;
      clear();
      if (due) {
        firedRef.current = true;
        onLongPress(target);
      }
    },
    onPointerCancel: clear,
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      clear();
      // Android sends this for the long press that has just been handled
      if (!firedRef.current) onLongPress(target);
    },
    onClick: () => {
      if (firedRef.current) {
        firedRef.current = false;
        return;
      }
      onTap();
    },
  });

  return bind;
}
