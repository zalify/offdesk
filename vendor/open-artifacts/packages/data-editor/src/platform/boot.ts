/**
 * Boot: follows the colour scheme, connects the session, the Shell and the
 * agent's status, then starts live sync. When the store cannot be reached
 * the page still renders, empty and read-only, saying why.
 */

import { guardFileDrops, type FileDragEvent } from '@openartifactsai/editor-kit';
import { guardComposingKeys } from '@openartifactsai/ui/keys';
import { startSession, type Session } from '../services/session.ts';
import { startShell } from '../services/shell.ts';
import { useDocument } from '../state/document.ts';
import { LIVE_SYNC_UNAVAILABLE, startLiveDocument, stopLiveDocument } from '../sync/index.ts';
import { watchAgentActivity } from './agent-activity.ts';
import { followColorScheme } from './color-scheme.ts';
import { blockHeldKeyActivation } from './keys.ts';

/** Give the next dragover to the page underneath any open dropdown. */
function dismissDropMenu(event: FileDragEvent): void {
  if (!document.hasFocus() && (!document.activeElement || document.activeElement.matches('body, iframe'))) return;
  const menus = Array.from(document.querySelectorAll<HTMLElement>('[role="menu"]:not([data-ending-style])'));
  for (const menu of menus.reverse()) {
    if (!menu.offsetWidth) continue;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  }
}

/** Shows the page empty and read-only, with why. */
export function showUnavailable(reason: string): void {
  useDocument.setState({ status: 'unavailable', canWrite: false, readOnlyReason: reason, saveMessage: reason, save: 'saved', pending: 0 });
}

/**
 * Starts the page; resolves (never rejects) once live sync runs or the
 * fallback is shown. Returns a function that stops everything.
 */
export async function startDataPage(): Promise<() => void> {
  // First on the window, so an input method's Enter, Escape or Tab reaches no shortcut.
  const stops: (() => void)[] = [guardComposingKeys(window), guardFileDrops(window, dismissDropMenu), followColorScheme(), blockHeldKeyActivation(window)];
  const stopAll = (): void => {
    for (const stop of stops.reverse()) stop();
    stops.length = 0;
  };
  let connected: Session;
  try {
    connected = await startSession();
  } catch (error) {
    console.warn('data: live sync unavailable in this view', error);
    showUnavailable(error instanceof Error && error.message !== '' ? error.message : LIVE_SYNC_UNAVAILABLE);
    return stopAll;
  }
  stops.push(startShell());
  stops.push(watchAgentActivity(connected.agent));
  try {
    await startLiveDocument();
    stops.push(() => void stopLiveDocument());
  } catch (error) {
    console.error('data (live store): boot failed', error);
    showUnavailable(LIVE_SYNC_UNAVAILABLE);
  }
  return stopAll;
}
