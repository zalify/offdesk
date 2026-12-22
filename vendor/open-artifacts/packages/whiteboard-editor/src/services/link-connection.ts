/**
 * Connecting a page shown in place of its link card to the board: the
 * switch, the question's two answers, and the page's private port (the
 * same port and messages as an embed's; see `services/embed-board.ts`).
 */

import { uiText } from '../i18n/locale.ts';
import { isElementLocked, type ElementId } from '@openartifactsai/whiteboard-core';
import { isEmbedPortOffer, readEmbedPortMessage } from '../elements/embed.ts';
import { withConnection } from '../lib/link-connection.ts';
import { useLinkConnections } from '../state/link-connections.ts';
import { canEditBoard, editElements } from './actions.ts';
import { joinEmbedBoard, type EmbedBoardReader } from './embed-board.ts';

/** How long ago a press or key in the page may have been to count, ms. */
const FRESH_MS = 1000;

/** Connects link `id`'s page to the board (`on`) or disconnects it; whether the board took it. */
export function connectLink(id: ElementId, on: boolean): boolean {
  if (!canEditBoard()) return false;
  let changed = false;
  editElements((elements) => elements.map((item) => {
    if (item.id !== id || item.type !== 'link' || !item.preview || isElementLocked(item) || (item.preview.page === true) === on) return item;
    changed = true;
    return { ...item, preview: withConnection(item.preview, on) };
  }), { label: uiText('Change link view') });
  if (changed) useLinkConnections.getState().setDeclined(id, !on);
  return changed;
}

/** "Not now": the question goes away until the page loads again or the person connects it from the bar. */
export function declineLink(id: ElementId): void {
  useLinkConnections.getState().setDeclined(id, true);
}

/** What a shown page's frame does for its port. */
export interface PagePortHooks {
  /** The frame the page shows in. */
  frame(): HTMLIFrameElement | null;
  /** Whether the person is in the page now. */
  entered(): boolean;
  /** Escape was pressed in the page. */
  leave(): void;
}

/**
 * Listens for link `id`'s page offering its port (relayed by the page's
 * frame). The page reads the board only while `connected()`; `refresh`
 * joins or leaves when that changes. Returns the controls and a stop.
 */
export function listenForPagePort(id: ElementId, connected: () => boolean, hooks: PagePortHooks): { refresh(): void; stop(): void } {
  let port: MessagePort | null = null;
  let reader: EmbedBoardReader | null = null;
  const fresh = (age: number): boolean => age >= 0 && age < FRESH_MS;
  const refresh = (): void => {
    if (port !== null && connected() && reader === null) {
      const joined = port;
      reader = joinEmbedBoard(id, {
        send: (message) => joined.postMessage(message),
        owns: hooks.entered,
        holds: () => document.activeElement === hooks.frame(),
      });
    } else if (reader !== null && (port === null || !connected())) {
      reader.leave();
      reader = null;
      port?.postMessage({ copy: null });
    }
  };
  const onPortMessage = (event: MessageEvent): void => {
    const message = readEmbedPortMessage(event.data);
    if (message === undefined) return;
    if (message.kind === 'press' || message.kind === 'keypress') {
      if (fresh(message.age)) reader?.pressed();
    } else if (message.kind === 'key') {
      if (message.key === 'Escape') {
        reader?.left();
        hooks.leave();
      }
    } else if (message.kind === 'change' || message.kind === 'show') {
      if (reader !== null) reader.ask(message);
      else if (message.kind === 'change') port?.postMessage({ answered: message.nth, took: false });
    } else if (message.kind === 'echo') reader?.heard();
  };
  const onMessage = (event: MessageEvent): void => {
    if (event.source === null || event.source !== hooks.frame()?.contentWindow || !isEmbedPortOffer(event.data)) return;
    const offered = event.ports[0];
    if (offered === undefined) return;
    // A page that loads again offers a new port; the old one is done.
    reader?.leave();
    reader = null;
    port?.close();
    port = offered;
    port.onmessage = onPortMessage;
    useLinkConnections.getState().setAsked(id, event.data.want === true);
    refresh();
    if (!connected()) port.postMessage({ copy: null });
  };
  window.addEventListener('message', onMessage);
  return {
    refresh,
    stop() {
      window.removeEventListener('message', onMessage);
      reader?.leave();
      reader = null;
      port?.close();
      port = null;
      useLinkConnections.getState().setAsked(id, false);
    },
  };
}
