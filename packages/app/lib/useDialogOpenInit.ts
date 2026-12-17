import { useEffect, useRef } from "react";

/**
 * Pure transition rule for edge-triggered dialog/form initialization:
 * - Fires when `open` transitions `false -> true`.
 * - Fires while `open === true` ONLY when `entityKey` changes to a different primitive ID.
 * - NEVER fires on background WebSocket / polling / query updates that recreate object props
 *   while the user is editing the same open dialog.
 */
export function shouldRunDialogInit(
  wasOpen: boolean,
  open: boolean,
  prevEntityKey: string | null,
  entityKey: string | null,
): boolean {
  if (!open) return false;
  if (!wasOpen) return true;
  return entityKey !== prevEntityKey;
}

/**
 * Edge-triggered dialog form initializer.
 *
 * Always use this instead of `useEffect(() => { setField(entity.x); }, [open, entity])`:
 * live Hub WebSocket snapshots and query refetches frequently allocate fresh object
 * references for `agent`, `thread`, `lists`, etc. Depending on those objects inside a
 * form-seeding `useEffect` wipes the user's in-progress edits mid-interaction.
 */
export function useDialogOpenInit(
  open: boolean,
  entityKey: string | null,
  onInit: () => void | (() => void),
): void {
  const wasOpenRef = useRef(false);
  const lastEntityKeyRef = useRef<string | null>(null);
  const onInitRef = useRef(onInit);
  onInitRef.current = onInit;

  useEffect(() => {
    const shouldRun = shouldRunDialogInit(
      wasOpenRef.current,
      open,
      lastEntityKeyRef.current,
      entityKey,
    );
    wasOpenRef.current = open;
    lastEntityKeyRef.current = open ? entityKey : null;
    if (!shouldRun) return;
    return onInitRef.current();
  }, [open, entityKey]);
}
