/**
 * The part view: a canvas framed by another page at one artboard (`#artboard-<name>` or `#play-<name>`), or opened at
 * a preview (`#preview-<name>`, framed or not), shows that artboard alone, read-only. The Shell asks for it with
 * `design_view=part` in this page's address. An interactive artboard plays (its links reach other artboards); any other
 * is shown still. A preview stays one wherever it goes, so the address opens a preview again. A link that names no
 * artboard leaves the canvas as it is. Pure, so it runs under `node --test`.
 */

import { DESIGN_PART_FRAGMENT } from '@openartifactsai/protocol';
import { artboardFragment, placeFromHash, type PlaceIndex } from './place-link.ts';

/** The address parameter the Shell adds for the part view. */
export const PART_VIEW_PARAM = 'design_view';

/** The parts of a window that decide the view. */
export interface PartViewWindow {
  readonly parent: unknown;
  readonly location: { readonly hash: string; readonly search: string };
}

/** Whether this page was asked for the part view: in a frame (the Shell's), with `design_view=part`, at one artboard. */
export function readPartView(win: PartViewWindow): boolean {
  if (win.parent === win) return false;
  return new URLSearchParams(win.location.search).get(PART_VIEW_PARAM) === 'part' && DESIGN_PART_FRAGMENT.test(win.location.hash);
}

/** What an artboard needs for the part view to choose how to show it. */
export interface PartBoard {
  is_interactive?: boolean;
  frameless?: boolean;
}

/** Whether an artboard plays in the part view: an interactive one that has a frame, as Prototype view plays it. */
export function partPlays(entry: PartBoard): boolean {
  return entry.is_interactive === true && !entry.frameless;
}

/** The artboard shown in the part view, whether it plays, and whether the view is a preview. */
export interface PartShown {
  path: string;
  play: boolean;
  preview: boolean;
}

/** The artboard a fragment shows in the part view, or `null` (no artboard link, nothing there, or more than one). */
export function partOf(hash: string, index: PlaceIndex & { boards: Readonly<Record<string, PartBoard>> }): PartShown | null {
  const place = placeFromHash(hash, index);
  if (!place || place.kind === 'page') return null;
  return { path: place.path, play: partPlays(index.boards[place.path]!), preview: place.kind === 'preview' };
}

/**
 * The fragment the part view reports for what it shows: `#preview-<name>` in a preview, else `#play-<name>` while it
 * plays, else `#artboard-<name>`.
 */
export function partFragment(shown: PartShown, index: PlaceIndex): string {
  return artboardFragment(shown.path, index, shown.preview ? 'preview' : shown.play ? 'play' : 'artboard');
}

interface Size {
  width: number;
  height: number;
}

/** Where an artboard sits in the frame: its layout size, on-screen scale and position. */
export interface PartFrame {
  width: number;
  height: number;
  scale: number;
  left: number;
  top: number;
}

/**
 * The artboard in a frame of `box`'s size: laid out at the frame's size when it fills (`expand: "fill"`, while it
 * plays), else at its own size, scaled down to fit and centred (never up: a small artboard stays sharp).
 */
export function partFrame(board: Size & { expand?: 'fill' | undefined }, box: Size, play: boolean): PartFrame {
  if (play && board.expand === 'fill') return { width: box.width, height: box.height, scale: 1, left: 0, top: 0 };
  const scale = Math.min(1, box.width / board.width, box.height / board.height);
  return {
    width: board.width,
    height: board.height,
    scale,
    left: (box.width - board.width * scale) / 2,
    top: (box.height - board.height * scale) / 2,
  };
}
