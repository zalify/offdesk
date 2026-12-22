/**
 * Sticky notes copied from a whiteboard app that describes what was copied
 * in its clipboard HTML: base64 JSON between `(figmeta)` marks, naming the
 * app and the kind of each copied node. When every node is a sticky and
 * there is one for each line of the plain text, each line is a sticky.
 */

import { normalizeElementOrKeep } from './derived.ts';
import { pastePlacementOffset, trimPastedTableCells } from './edits.ts';
import type { ElementMeasures, Point } from './geometry.ts';
import { createElementId, type BoardElement, type NoteElement } from './schema.ts';

const OPEN_MARK = '(figmeta)';
const CLOSE_MARK = '(/figmeta)';
/** The longest description read, in base64 characters. */
const MOST_DESCRIPTION_CHARS = 20_000;
/** What the description calls the app's whiteboard editor. */
const WHITEBOARD_EDITOR = 'figjam';
/** The node kind of a sticky. */
const STICKY_KIND = '7';
/** Space between pasted stickies. */
export const PASTED_STICKY_GAP = 24;

const isBase64Char = (char: string): boolean =>
  (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char === '+' || char === '/' || char === '=';

/** The base64 between the first pair of marks with only base64 (1 to {@link MOST_DESCRIPTION_CHARS} characters) between them. */
function markedDescription(html: string): string | undefined {
  for (let open = html.indexOf(OPEN_MARK); open >= 0; open = html.indexOf(OPEN_MARK, open + 1)) {
    const start = open + OPEN_MARK.length;
    let end = start;
    while (end < html.length && end - start <= MOST_DESCRIPTION_CHARS && isBase64Char(html.charAt(end))) end++;
    const length = end - start;
    if (length >= 1 && length <= MOST_DESCRIPTION_CHARS && html.startsWith(CLOSE_MARK, end)) return html.slice(start, end);
  }
  return undefined;
}

/** What a copy from the app says about itself. */
interface CopyDescription {
  editorType?: unknown;
  selectedNodeData?: unknown;
}

/** The lines of the plain text, one for each sticky, when the HTML says only stickies were copied and as many as there are lines; else undefined. */
export function pastedStickyLines(text: string, html: string): string[] | undefined {
  const marked = markedDescription(html);
  if (marked === undefined) return undefined;
  let description: CopyDescription;
  try {
    const parsed: unknown = JSON.parse(atob(marked));
    if (parsed === null || parsed === undefined) return undefined;
    description = parsed as CopyDescription;
  } catch {
    return undefined;
  }
  if (description.editorType !== WHITEBOARD_EDITOR) return undefined;
  const nodes = String(description.selectedNodeData).split(',');
  const lines = text.trim().replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  return nodes.length === lines.length && nodes.every((node) => node.split('|')[1] === STICKY_KIND) ? lines : undefined;
}

/**
 * Yellow notes (`side` square, straight) for pasted sticky lines, their
 * words written like table cells (and cut to fit, `cut`), in rows of at
 * least four ({@link PASTED_STICKY_GAP} apart), placed like a paste.
 */
export function stickyNotesFromPaste(
  lines: readonly string[],
  existing: readonly BoardElement[],
  center: Point,
  step: number,
  side: number,
  measures?: ElementMeasures,
): { els: NoteElement[]; cut: boolean } {
  const { lists, cut } = trimPastedTableCells([lines]);
  const columns = Math.max(4, Math.ceil(Math.sqrt(lines.length)));
  const pitch = side + PASTED_STICKY_GAP;
  const notes = (lists[0] ?? []).map((text, at) =>
    normalizeElementOrKeep<NoteElement>({
      type: 'note',
      id: createElementId(),
      x: (at % columns) * pitch,
      y: Math.floor(at / columns) * pitch,
      w: side,
      h: side,
      color: 'yellow',
      size: 'body',
      text,
      tilt: 0,
    }),
  );
  const { dx, dy } = pastePlacementOffset(notes, existing, center, step, measures);
  return { els: notes.map((note) => ({ ...note, x: Math.round(note.x + dx), y: Math.round(note.y + dy) })), cut };
}
