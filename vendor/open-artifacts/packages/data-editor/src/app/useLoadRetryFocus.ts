import { useEffect, useRef } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { tabbableElements } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { CONTENT_LOADED_MESSAGE, dropLoadRetry, FOCUS_LANDED_ATTRIBUTE, pickLandingFocus, takeLoadRetry } from './load-retry.ts';

/** Focus fell to the page body with the Retry button: puts it on the content, or on the content's container. */
function landFocusInContent(): void {
  const active = document.activeElement;
  if ((active !== null && active !== document.body) || !document.hasFocus()) return;
  const container = document.querySelector<HTMLElement>('[data-dash-content]');
  if (container === null) return;
  const target = pickLandingFocus(tabbableElements(container));
  if (target !== null) {
    target.focus({ preventScroll: true });
    return;
  }
  container.setAttribute(FOCUS_LANDED_ATTRIBUTE, '');
  container.addEventListener('blur', () => container.removeAttribute(FOCUS_LANDED_ATTRIBUTE), { once: true });
  container.focus({ preventScroll: true });
}

function focusInContent(): boolean {
  return document.activeElement?.closest('[data-dash-content]') != null;
}

/**
 * Once a load that failed is in again: announces it when Retry was pressed or the focus is in the content, and moves
 * focus into the content when Retry had it.
 */
export function useLoadRetryFocus(): void {
  const status = useDocument((state) => state.status);
  const last = useRef(status);
  const failed = useRef(false);
  useEffect(() => {
    const before = last.current;
    last.current = status;
    if (status === before) return;
    if (status !== 'ready') {
      if (status !== 'connecting') failed.current = true;
      if (before === 'connecting') dropLoadRetry();
      return;
    }
    const recovered = failed.current;
    failed.current = false;
    const retry = takeLoadRetry();
    if (retry === null && !(recovered && focusInContent())) return;
    // A frame later, so the page has drawn what loaded.
    const frame = requestAnimationFrame(() => {
      if (retry?.hadFocus === true) landFocusInContent();
      announce(CONTENT_LOADED_MESSAGE);
    });
    return () => cancelAnimationFrame(frame);
  }, [status]);
}
