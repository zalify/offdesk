import * as React from 'react';
import { hasBottomSafeArea, subscribeBottomInsets } from '../shell/bottom-insets.ts';

/**
 * Keeps the footer's inset for the bottom safe area while a bar covers it, until the safe area goes away or it is
 * held again.
 */
export function holdCoveredFooterInset(
  setCovered: ((isCovered: boolean) => void) | null,
  hasSafeArea: () => boolean | null = hasBottomSafeArea,
  subscribe: (onChange: () => void) => () => void = subscribeBottomInsets,
): void {
  clearHeldFooterInset();
  if (setCovered === null || hasSafeArea() !== true) return;
  setCovered(true);
  let unsubscribe = subscribe(() => {
    if (hasSafeArea() === false) clearHeldFooterInset();
  });
  clearHeldFooterInset = () => {
    clearHeldFooterInset = () => {};
    unsubscribe();
    setCovered(false);
  };
}
let clearHeldFooterInset = (): void => {};
