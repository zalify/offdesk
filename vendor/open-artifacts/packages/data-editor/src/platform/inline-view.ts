/**
 * The embedded view: the dashboard's address with a card id or a view fragment, shown in a frame on another page. It reads only: no toolbar, comments, requests, presence or saving, writes
 * refused, and a page script reaches only `db` and `user`. The mode is settled once, when the editor starts, so a page
 * that later sets its own link keeps it.
 */

import { frameMode } from './frame.ts';
import { uiText } from '../i18n/locale.ts';
import { DASHBOARD_PIECES, INLINE_VIEW_FRAGMENT, SHELL_PARAMS, isDashboardAnchor } from '@openartifactsai/protocol';
import { ArtifactError, type DbCapability } from '@openartifactsai/runtime';
import type { RoleAbilities } from '@openartifactsai/editor-kit';

export const INLINE_READ_ONLY_MESSAGE = uiText('This embedded dashboard is view-only.');

/** The parts of a window that decide the mode. */
export interface InlineViewWindow {
  readonly parent: unknown;
  readonly location: { readonly hash: string; readonly search?: string };
}

/** The Shell also uses an iframe for a full editor. Only an outside embedding should lose editing. */
export function readInlineView(win: InlineViewWindow, mode: string | null = null): boolean {
  if (win.parent === win) return false;
  const { hash, search } = win.location;
  if (hash === INLINE_VIEW_FRAGMENT || hash === DASHBOARD_PIECES) return true;
  if (mode === 'view') return true;
  if (!isDashboardAnchor(hash)) return false;
  const params = new URLSearchParams(search);
  return !params.has(SHELL_PARAMS.shell) || params.get('dashboard_view') === 'part';
}

let settled: boolean | null = null;

/** Whether this editor is the embedded view, read the first time it is asked and kept. */
export function isInlineView(): boolean {
  if (settled === null) settled = typeof window !== 'undefined' && readInlineView(window, frameMode(window));
  return settled;
}

/** The abilities left in the embedded view: none that change anything, send anything or save to the host. */
export function inlineAbilities(abilities: RoleAbilities): RoleAbilities {
  return {
    canEdit: false,
    canComment: false,
    canRemoveComments: false,
    canRestore: false,
    canAsk: false,
    canSaveToHost: false,
    canUseConnectors: abilities.canUseConnectors,
  };
}

/** The store as the embedded view uses it: reads and live changes as usual, every write refused. */
export function readOnlyDb(db: DbCapability): DbCapability {
  return {
    get: (path) => db.get(path),
    list: (collection) => db.list(collection),
    ...(db.listing ? { listing: (collection: string) => db.listing!(collection) } : {}),
    write: () => Promise.reject(new ArtifactError('not_writer', INLINE_READ_ONLY_MESSAGE)),
    onChange: (listener) => db.onChange(listener),
  };
}

/** A page asking for `#view-inline` as its own link: ignored, since that address means something else. */
export function isInlineViewLink(fragment: string): boolean {
  return fragment === INLINE_VIEW_FRAGMENT.slice(1) || fragment === DASHBOARD_PIECES.slice(1);
}

/** Puts a page's link in the address bar, except in the embedded view, whose address has to stay as it was opened. */
export function showPageLink(fragment: string, win: Pick<Window, 'history'> = window): void {
  if (isInlineView()) return;
  try {
    win.history.replaceState(win.history.state, '', `#${fragment}`);
  } catch {
    // A sandboxed page may not change its address; the editor still hears the link.
  }
}
