/**
 * Drawing on the board in comment mode: the board's surface of the shared annotation tools
 * (`@openartifactsai/editor-kit`, annotate/surface.ts), and the place every board comment records for the agent.
 *
 * Marks are kept in board units, the units of the board's files, on the page open here: the space is
 * `{kind: 'board', unit: 'units', at: {page: <id>}}`, with no size (the board has no edges). The layer the marks are
 * drawn on fills the board's viewport, so the camera is the board's pan and zoom. Marks are comment data: they are
 * never written into the board's documents and never drawn in its exports, only in the comment's own picture.
 */

import { arrowBoundsBox, createAnchorIdLookup, decodeCommentAnchor, elementBounds, elementPlainText, normalizeCommentLabelText, type BoardElement, type Box, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import type { AnnotateSurface, AnnotationBox, AnnotationTarget, CommentPlace } from '@openartifactsai/editor-kit';
import { surfaceRef } from '../canvas/surface.ts';
import { drawBoardArea } from '../export/area-picture.ts';
import { faceNameResolver, pageCardResolver } from '../services/export.ts';
import { useVersionHistory } from '../services/version-history.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useTheme } from '../state/theme.ts';
import { anchorBox, boardSpace, kitCamera, marksCommentDraft, type BoardAnchor } from './comment-places.ts';

/** Labels as long as a comment label's. */
const LABEL_CHARS = 40;
/** How far (board px at 100%) round the marks' box an item still counts as near them. */
const NEAR_PX = 24;

const round = (value: number): number => Math.round(value * 10) / 10 || 0;
const boundsOf = (box: Box): [number, number, number, number] => [round(box.x), round(box.y), round(box.w), round(box.h)];

/** What the board's text says, for a label: its words, an image's alt text, or nothing. */
function wordsOf(element: BoardElement): string {
  const words = element.type === 'image' ? (element.alt ?? '') : elementPlainText(element);
  return normalizeCommentLabelText(words, LABEL_CHARS);
}

/** An item's short name for the agent: its words, or for an arrow what it joins (`Box → Plan`). */
function labelOf(element: BoardElement, byId: ReadonlyMap<string, BoardElement>): string {
  const own = wordsOf(element);
  if (element.type !== 'arrow') return own;
  const end = (side: unknown): string | undefined => {
    if (typeof side !== 'string') return undefined;
    const other = byId.get(side);
    return other ? wordsOf(other) || side : side;
  };
  const from = end(element.from);
  const to = end(element.to);
  const joins = from !== undefined || to !== undefined ? `${from ?? '·'} → ${to ?? '·'}` : '';
  return normalizeCommentLabelText([own, joins].filter(Boolean).join(': '), LABEL_CHARS);
}

/**
 * The box a text shows, board units: its words as laid out on the page (a text box may be wider than what it says,
 * while a person rings the words), inside its bounds. `undefined` when it is not on screen to measure.
 */
function wordsBox(element: BoardElement, bounds: Box): Box | undefined {
  const surface = surfaceRef.current;
  const node = surface?.querySelector(`.wb-elements [data-wb-id="${CSS.escape(element.id)}"]`);
  if (!surface || !node?.textContent?.trim()) return undefined;
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  const words = range.getBoundingClientRect();
  if (!(words.width > 0 && words.height > 0)) return undefined;
  const { camera } = useCamera.getState();
  const origin = surface.getBoundingClientRect();
  const x = Math.max(bounds.x, camera.x + (words.left - origin.left) / camera.zoom);
  const y = Math.max(bounds.y, camera.y + (words.top - origin.top) / camera.zoom);
  const right = Math.min(bounds.x + bounds.w, camera.x + (words.right - origin.left) / camera.zoom);
  const bottom = Math.min(bounds.y + bounds.h, camera.y + (words.bottom - origin.top) / camera.zoom);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : undefined;
}

/** The box an item shows now, board units: a text's words, an arrow's line, else its bounds. */
function shownBox(element: BoardElement, byId: ReadonlyMap<string, BoardElement>, measures?: ElementMeasures): Box | undefined {
  if (element.type === 'arrow') return arrowBoundsBox(element, byId, measures);
  const bounds = elementBounds(element, measures);
  if (!bounds || element.type !== 'text') return bounds;
  return wordsBox(element, bounds) ?? bounds;
}

/** An item as a target: the id the board's files know it by, its type there, a label and the box it shows. */
function targetOf(element: BoardElement, byId: ReadonlyMap<string, BoardElement>, measures?: ElementMeasures): AnnotationTarget {
  const box = shownBox(element, byId, measures);
  const label = labelOf(element, byId);
  return { id: element.id, kind: element.type, ...(label ? { label } : {}), ...(box ? { bounds: boundsOf(box) } : {}) };
}

/** The open page, unless a past version is shown in its place. */
function openPage(): { page: string; elements: readonly BoardElement[]; byId: ReadonlyMap<string, BoardElement> } | null {
  if (useVersionHistory.getState().previewing !== null) return null;
  const { page, board, byId } = useBoard.getState();
  return { page, elements: board.content.elements, byId };
}

/** The board's surface of the annotation tools. */
export const boardAnnotate: AnnotateSurface<BoardAnchor> = {
  space() {
    const open = openPage();
    return open ? boardSpace(open.page) : null;
  },
  camera() {
    return kitCamera(useCamera.getState().camera);
  },
  // An infinite board: marks go anywhere, and the picture is the box round them.
  bounds: () => null,
  anchorOf(box) {
    const open = openPage();
    const measures = currentMeasures();
    const byId = open?.byId ?? new Map<string, BoardElement>();
    return marksCommentDraft(box, open?.elements ?? [], measures, useCamera.getState().camera.zoom, (element) => shownBox(element, byId, measures));
  },
  boxOf(anchor) {
    const open = openPage();
    return open ? anchorBox(anchor.anchor, open.elements, currentMeasures()) : null;
  },
  targets(box) {
    const open = openPage();
    if (!open) return [];
    const measures = currentMeasures();
    const reach = NEAR_PX / useCamera.getState().camera.zoom;
    const near = { x: box.x - reach, y: box.y - reach, w: box.w + 2 * reach, h: box.h + 2 * reach };
    return open.elements.flatMap((element) => {
      const target = targetOf(element, open.byId, measures);
      const b = target.bounds;
      return b && b[0] <= near.x + near.w && b[0] + b[2] >= near.x && b[1] <= near.y + near.h && b[1] + b[3] >= near.y ? [target] : [];
    });
  },
  async picture(box: AnnotationBox, scale: number) {
    const open = openPage();
    if (!open) throw new Error('The board is not shown.');
    const scheme = useTheme.getState().scheme;
    return drawBoardArea({ elements: open.elements, measures: currentMeasures(), box, scale, scheme, faceName: faceNameResolver(), pageCard: pageCardResolver(scheme) });
  },
};

/** Where a comment on `anchor` is, for the agent: the item (or the area, or the point) and the page's space. */
export function boardPlace(anchor: BoardAnchor): CommentPlace {
  if (anchor.anchor === '') return {};
  const { page, board, byId } = useBoard.getState();
  const elements = board.content.elements;
  const space = boardSpace(page);
  const measures = currentMeasures();
  const decoded = decodeCommentAnchor(anchor.anchor, createAnchorIdLookup(elements.map((element) => element.id)));
  if (decoded === null) return { space };
  if (decoded.kind === 'item') {
    const element = byId.get(decoded.id);
    return element ? { target: targetOf(element, byId, measures), space } : { space };
  }
  const box = anchorBox(anchor.anchor, elements, measures);
  if (!box) return { space };
  if (decoded.kind === 'board') return { target: { id: page, kind: 'point', bounds: boundsOf(box) }, space };
  // An area, on the page or in a section (named by the section's id).
  const section = decoded.kind === 'item-area' ? byId.get(decoded.id) : undefined;
  const label = section ? wordsOf(section) : '';
  return { target: { id: section?.id ?? page, kind: 'area', ...(label ? { label } : {}), bounds: boundsOf(box) }, space };
}
