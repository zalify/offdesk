/**
 * Character and paragraph styling from the selection toolbar and the keys: font size, raised and lowered text, line
 * spacing, the space before and after a paragraph, alignment and the indent of paragraphs and headings.
 */
import type { Node as PMNode } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { markActive, markAttr, setValueMark } from './commands.ts';
import { schema } from './schema.ts';

const { marks, nodes } = schema;

// ---- font size ---------------------------------------------------------------------------------------------------

/** The sizes the size menu lists and the size keys step through, in points. */
export const SIZE_STEPS = [6, 7, 8, 9, 10, 11, 12, 14, 18, 24, 36, 48, 72, 96] as const;
export const SIZE_RANGE = [1, 400] as const;
/** Default styles are relative to the document's 11-point body. Explicit sizes are already in points. */
export const BODY_POINTS = 11;

const FULL_WIDTH_DIGITS = '０１２３４５６７８９';

/**
 * A typed size in points, kept between the least and the most and to half points: digits (full-width ones too), a
 * point or a comma for the decimals, spaces ignored; null for anything else.
 */
export function typedSize(text: string): number | null {
  let digits = '';
  for (const char of text) {
    const wide = FULL_WIDTH_DIGITS.indexOf(char);
    if (char >= '0' && char <= '9') digits += char;
    else if (wide >= 0) digits += String(wide);
    else if (char === '.' || char === ',') digits += '.';
    else if (char !== ' ') return null;
  }
  const value = Number(digits);
  if (digits === '' || digits.startsWith('.') || Number.isNaN(value)) return null;
  return Math.floor(clampSize(value) * 2 + 0.5) / 2;
}

export const clampSize = (size: number): number => Math.min(SIZE_RANGE[1], Math.max(SIZE_RANGE[0], size));

/** The size set on the text at the selection's start, in points; null when it has the size of its paragraph. */
export function setSizeAt(state: EditorState): number | null {
  const size = markAttr(state, marks.fontSize!, 'size');
  return size === null || size === undefined ? null : Number(size);
}

/** Use the block's type size, ignoring inline decorations such as a superscript or code span. */
export function shownSize(view: EditorView): number {
  const set = setSizeAt(view.state);
  if (set !== null) return set;
  try {
    const { $from } = view.state.selection;
    const block = $from.depth ? view.nodeDOM($from.before()) : null;
    if (!(block instanceof Element)) return BODY_POINTS;
    const ratio = parseFloat(getComputedStyle(block).fontSize) / parseFloat(getComputedStyle(view.dom).fontSize);
    return Number.isFinite(ratio) ? Math.round(ratio * BODY_POINTS) : BODY_POINTS;
  } catch {
    return BODY_POINTS;
  }
}

export const setFontSize = (size: number | null): Command => setValueMark(marks.fontSize!, size === null ? null : { size: String(size) });

/** The next size up or down the steps from `now`. */
export function nextSize(now: number, direction: 1 | -1): number {
  if (direction > 0) return SIZE_STEPS.find(step => step > now) ?? Math.min(SIZE_RANGE[1], now + 1);
  return [...SIZE_STEPS].reverse().find(step => step < now) ?? Math.max(SIZE_RANGE[0], now - 1);
}

// ---- raised and lowered text -------------------------------------------------------------------------------------

export type Shift = 'super' | 'sub';

export const shiftAt = (state: EditorState): Shift | null => (markAttr(state, marks.baseline!, 'shift') as Shift | null) ?? null;

/** Code can't be raised or lowered. */
export const shiftRefused = (state: EditorState): boolean => markActive(state, marks.code!) || state.selection.$from.parent.type.spec.code === true;

export const toggleShift =
  (shift: Shift): Command =>
  (state, dispatch) => {
    if (shiftRefused(state)) return false;
    return setValueMark(marks.baseline!, shiftAt(state) === shift ? null : { shift })(state, dispatch);
  };

// ---- paragraphs ----------------------------------------------------------------------------------------------------

export type Align = 'left' | 'center' | 'right' | 'justify';
export type Space = 'spaceBefore' | 'spaceAfter';

export const LINE_SPACINGS = [100, 115, 150, 200] as const;
/** The space a paragraph gets before or after it when the toolbar adds it, in points. */
export const ADDED_SPACE = 6;
export const INDENT_STEP = 36;
export const INDENT_MOST = 360;

/** The paragraphs and headings the selection touches, with their positions. */
export function selectedParagraphs(state: EditorState): Array<{ node: PMNode; pos: number }> {
  const found: Array<{ node: PMNode; pos: number }> = [];
  for (const range of state.selection.ranges) {
    state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos) => {
      if (node.type === nodes.paragraph) {
        if (!found.some(each => each.pos === pos)) found.push({ node, pos });
        return false;
      }
      return !node.isTextblock;
    });
  }
  return found;
}

const isHeading = (node: PMNode) => node.attrs.heading !== null && node.attrs.heading !== undefined;

function setOnParagraphs(
  state: EditorState,
  dispatch: ((tr: EditorState['tr']) => void) | undefined,
  key: string,
  valueFor: (node: PMNode) => unknown,
): boolean {
  const targets = selectedParagraphs(state);
  if (!targets.length) return false;
  if (!dispatch) return true;
  const tr = state.tr;
  for (const { node, pos } of targets) {
    const value = valueFor(node);
    if (value !== undefined && node.attrs[key] !== value) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [key]: value });
  }
  dispatch(tr.scrollIntoView());
  return true;
}

/** The line spacing of the first paragraph, in percent; null for a heading that has none set. */
export function lineSpacingAt(state: EditorState): number | null {
  const first = selectedParagraphs(state)[0]?.node;
  if (!first) return null;
  const set = first.attrs.lineSpacing as number | null;
  if (set !== null && set !== undefined) return set;
  return isHeading(first) ? null : 150;
}

export const setLineSpacing =
  (spacing: number): Command =>
  (state, dispatch) =>
    setOnParagraphs(state, dispatch, 'lineSpacing', node => (spacing === 150 && !isHeading(node) ? null : spacing));

/** Every paragraph the selection touches has room before (or after) it. */
export function spaceOn(state: EditorState, key: Space): boolean {
  const targets = selectedParagraphs(state);
  return targets.length > 0 && targets.every(({ node }) => Number(node.attrs[key] ?? 0) > 0);
}

/** Takes the room away when every paragraph has some, otherwise gives it to the ones without. */
export const toggleSpace =
  (key: Space): Command =>
  (state, dispatch) => {
    const on = spaceOn(state, key);
    return setOnParagraphs(state, dispatch, key, node => {
      const has = Number(node.attrs[key] ?? 0) > 0;
      if (on) return has ? null : undefined;
      return has ? undefined : ADDED_SPACE;
    });
  };

export function alignAt(state: EditorState): Align {
  return ((selectedParagraphs(state)[0]?.node.attrs.align as Align | null) ?? 'left') as Align;
}

export const setAlign =
  (align: Align): Command =>
  (state, dispatch) =>
    setOnParagraphs(state, dispatch, 'align', () => (align === 'left' ? null : align));

export const indentOf = (node: PMNode): number => Number(node.attrs.indent ?? 0);

/** The selection is in paragraphs (not list items): its indent is the paragraph's own. */
export function paragraphIndentApplies(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type === nodes.listItem) return false;
  return selectedParagraphs(state).length > 0;
}

export const canIndentParagraphs = (state: EditorState): boolean =>
  paragraphIndentApplies(state) && selectedParagraphs(state).some(({ node }) => indentOf(node) < INDENT_MOST);
export const canOutdentParagraphs = (state: EditorState): boolean =>
  paragraphIndentApplies(state) && selectedParagraphs(state).some(({ node }) => indentOf(node) > 0);

/** One step in or out, to the next multiple of the step. */
export function steppedIndent(now: number, direction: 1 | -1): number {
  if (direction > 0) return now >= INDENT_MOST ? now : Math.min((Math.floor(now / INDENT_STEP) + 1) * INDENT_STEP, INDENT_MOST);
  return Math.max(0, (Math.ceil(now / INDENT_STEP) - 1) * INDENT_STEP);
}

export const stepParagraphIndent =
  (direction: 1 | -1): Command =>
  (state, dispatch) => {
    if (!(direction > 0 ? canIndentParagraphs(state) : canOutdentParagraphs(state))) return false;
    return setOnParagraphs(state, dispatch, 'indent', node => {
      const next = steppedIndent(indentOf(node), direction);
      return next === 0 ? null : next;
    });
  };

/** Toggles hierarchical heading numbering (`numbered: 1` vs `null`) on selected headings. */
export const toggleBlockNumbered: Command = (state, dispatch) => {
  const headings = selectedParagraphs(state).filter(({ node }) => isHeading(node));
  if (!headings.length) return false;
  const allOn = headings.every(({ node }) => node.attrs.numbered === 1);
  if (!dispatch) return true;
  const tr = state.tr;
  for (const { node, pos } of headings) {
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, numbered: allOn ? null : 1 });
  }
  dispatch(tr.scrollIntoView());
  return true;
};
