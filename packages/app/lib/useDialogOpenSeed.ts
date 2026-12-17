import { useEffect, useRef } from "react";

/**
 * Pure transition helper: returns true ONLY when a dialog opens (`false -> true`)
 * or when an already-open dialog switches to a different entity ID (`prevKey !== nextKey`).
 *
 * Returns false on background polling re-renders where `open` remains `true` and
 * the target entity ID has not changed — preventing unsaved form edits (e.g. avatar,
 * name, notes, selection) from being wiped out mid-edit.
 */
export function shouldSeedDialogState(
  prevOpen: boolean,
  nextOpen: boolean,
  prevKey: string | null,
  nextKey: string | null,
): boolean {
  if (!nextOpen) return false;
  if (!prevOpen) return true;
  return prevKey !== nextKey;
}

/**
 * Runs `onSeed` ONLY on `open: false -> true` transitions or when `entityKey` changes
 * while open. Reads the latest `onSeed` via a ref so caller props/objects that change
 * identity on every Hub/Cloud poll never re-trigger form resets.
 */
export function useDialogOpenSeed(
  open: boolean,
  entityKey: string | null,
  onSeed: () => void | (() => void),
): void {
  const prevOpenRef = useRef(false);
  const prevKeyRef = useRef<string | null>(null);
  const onSeedRef = useRef(onSeed);
  onSeedRef.current = onSeed;

  useEffect(() => {
    const shouldSeed = shouldSeedDialogState(
      prevOpenRef.current,
      open,
      prevKeyRef.current,
      entityKey,
    );
    prevOpenRef.current = open;
    prevKeyRef.current = open ? entityKey : null;
    if (!shouldSeed) return;
    return onSeedRef.current();
  }, [open, entityKey]);
}
