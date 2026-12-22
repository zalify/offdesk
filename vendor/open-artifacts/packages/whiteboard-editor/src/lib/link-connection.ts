/**
 * When a page shown in place of its link card is offered a connection to
 * the board, and what shows over it. A connected link (`preview.page`) is
 * one more reader of the board, with the same limits as an embed that can
 * change it.
 */

import type { LinkElement } from '@openartifactsai/whiteboard-core';

/** Below this width (board pixels) the connected mark shows as an icon only. */
export const CONNECTED_WORDS_MIN_WIDTH = 560;

/** The size the connection question is laid out at; it is scaled to fit the card. */
export const CONNECT_ASK_SIZE = { w: 304, h: 134, foot: 46 } as const;

/** Whether the switch that connects a shown page to the board appears: connected, asked or turned down, or a plain page. */
export function offersConnection(link: LinkElement, type: string | undefined, asked: boolean, declined: boolean): boolean {
  const shown = link.preview;
  if (shown === undefined) return false;
  return shown.page === true || asked || declined || type === 'page';
}

/** What shows over a shown page: the question once it asks, a mark once connected, or nothing. */
export function connectionOverlay(state: { connected: boolean; asked: boolean; canEdit: boolean; locked: boolean; declined: boolean }): 'ask' | 'connected' | undefined {
  if (state.connected) return 'connected';
  if (state.asked && state.canEdit && !state.locked && !state.declined) return 'ask';
  return undefined;
}

/** How much the question is scaled to fit a card `w` × `h`, never above `zoomCap`. */
export function connectAskScale(w: number, h: number, zoomCap = 2): number {
  return Math.max(0, Math.min(zoomCap, w / CONNECT_ASK_SIZE.w, (h - CONNECT_ASK_SIZE.foot) / CONNECT_ASK_SIZE.h));
}

/** `preview` connected (`on`) or not; the rest of it stays. */
export function withConnection(preview: NonNullable<LinkElement['preview']>, on: boolean): NonNullable<LinkElement['preview']> {
  const { page: _page, ...rest } = preview;
  return on ? { ...rest, page: true } : rest;
}
