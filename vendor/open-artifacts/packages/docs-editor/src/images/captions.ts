/**
 * A picture's caption: the lines under it in its figure. A picture alone on a top-level line can take one; the caption
 * starts empty with the caret in it, goes when it is left empty, and Remove caption turns its lines back into
 * paragraphs. Pictures beside words, in headings or in cells have none.
 */
import { announce } from '@openartifactsai/editor-kit';
import type { Node as PMNode } from 'prosemirror-model';
import { type Command, type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { isSyncedTransaction } from '../editor/binding.ts';
import { schema } from '../editor/schema.ts';
import { suggesting } from '../editor/style-keys.ts';

const nodes = schema.nodes;

export const CAPTION_WORDS = {
  add: 'Add caption',
  edit: 'Edit caption',
  remove: 'Remove caption',
  placeholder: 'Write a caption',
  removed: 'Caption removed',
} as const;

/** Where a picture's caption stands: the figure it heads, the line it sits on. */
interface PictureLine {
  /** Position of the line holding the picture. */
  line: number;
  /** Position of the figure, when the picture heads one. */
  figure: number | null;
}

function pictureLine(doc: PMNode, pos: number): PictureLine | null {
  const picture = doc.nodeAt(pos);
  if (picture?.type !== nodes.media) return null;
  const $pos = doc.resolve(pos);
  const line = $pos.parent;
  if (line.type !== nodes.paragraph || line.childCount !== 1 || line.attrs.heading || line.attrs.footnote != null) return null;
  if ($pos.depth === 1) return { line: $pos.before(), figure: null };
  if ($pos.depth === 2 && $pos.node(1).type === nodes.figure && $pos.index(1) === 0) return { line: $pos.before(), figure: $pos.before(1) };
  return null;
}

const suggested = (node: PMNode | null | undefined): boolean => !!node?.attrs.suggestId;

/** What the caption button does for the picture at `pos`: add one, edit the one it has, or nothing. */
export function captionAction(state: EditorState, pos: number): 'add' | 'edit' | null {
  const found = pictureLine(state.doc, pos);
  if (!found) return null;
  if (found.figure === null) return suggested(state.doc.nodeAt(found.line)) ? null : 'add';
  const figure = state.doc.nodeAt(found.figure)!;
  return figure.childCount > 1 ? 'edit' : 'add';
}

/** Whether More offers Remove caption for the picture at `pos`. */
export function hasCaption(state: EditorState, pos: number): boolean {
  return captionAction(state, pos) === 'edit';
}

/** Wraps the picture's line in a figure with an empty caption under it and puts the caret in the caption. */
export function addCaption(pos: number): Command {
  return (state, dispatch) => {
    const found = pictureLine(state.doc, pos);
    if (!found) return false;
    if (found.figure !== null) {
      const figure = state.doc.nodeAt(found.figure)!;
      if (figure.childCount > 1) return false;
      if (dispatch) {
        const at = found.figure + figure.nodeSize - 1;
        const tr = state.tr.insert(at, nodes.paragraph!.create());
        tr.setMeta(captionsKey, { figure: found.figure, wrapped: false } satisfies Added);
        dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
      }
      return true;
    }
    const line = state.doc.nodeAt(found.line)!;
    if (suggested(line)) return false;
    if (dispatch) {
      const figure = nodes.figure!.create(null, [line, nodes.paragraph!.create()]);
      const tr = state.tr.replaceWith(found.line, found.line + line.nodeSize, figure);
      tr.setMeta(captionsKey, { figure: found.line, wrapped: true } satisfies Added);
      dispatch(tr.setSelection(TextSelection.create(tr.doc, found.line + 1 + line.nodeSize + 1)).scrollIntoView());
    }
    return true;
  };
}

/** Puts the caret at the end of the picture's caption. */
export function editCaption(pos: number): Command {
  return (state, dispatch) => {
    const found = pictureLine(state.doc, pos);
    const figure = found?.figure == null ? null : state.doc.nodeAt(found.figure);
    if (!found || !figure || figure.childCount < 2) return false;
    if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, found.figure! + figure.nodeSize - 2)).scrollIntoView());
    return true;
  };
}

/** Takes the figure apart: the picture's line and each caption line become paragraphs of their own. */
function unwrapFigure(tr: Transaction, figurePos: number, keepEmpty: boolean): void {
  const figure = tr.doc.nodeAt(figurePos)!;
  const kept: PMNode[] = [];
  figure.forEach((child, _offset, index) => {
    if (index === 0 || keepEmpty || child.content.size) kept.push(child);
  });
  tr.replaceWith(figurePos, figurePos + figure.nodeSize, kept);
}

/** Remove caption: the caption's words stay, as plain paragraphs under the picture. */
export function removeCaption(pos: number): Command {
  return (state, dispatch) => {
    const found = pictureLine(state.doc, pos);
    if (!found || found.figure === null) return false;
    if (dispatch) {
      const tr = state.tr;
      unwrapFigure(tr, found.figure, true);
      dispatch(tr);
    }
    return true;
  };
}

/**
 * The caption this editor just added, while every line of it is still empty: where its figure is, and whether adding
 * it made the figure (then taking it back takes the figure apart too).
 */
interface Added {
  figure: number;
  wrapped: boolean;
}

const captionsKey = new PluginKey<Added | null>('captions');

/** The figure at `pos`, when it heads a picture and every caption line under it is empty. */
function emptyFigure(doc: PMNode, pos: number): PMNode | null {
  const figure = doc.nodeAt(pos);
  if (figure?.type !== nodes.figure || figure.childCount < 2) return null;
  for (let index = 1; index < figure.childCount; index++) if (figure.child(index).content.size) return null;
  return figure;
}

/** Takes back the caption `added` named: its empty lines go, and the figure too when adding it made one. */
function takeBack(tr: Transaction, added: Added): void {
  if (added.wrapped) {
    unwrapFigure(tr, added.figure, false);
    return;
  }
  const figure = tr.doc.nodeAt(added.figure)!;
  const start = added.figure + 1 + figure.firstChild!.nodeSize;
  tr.delete(start, added.figure + figure.nodeSize - 1);
}

/** Backspace in the empty caption just added: the caption goes, and the caret lands after the picture. */
export const backspaceEmptyCaption: Command = (state, dispatch) => {
  const added = captionsKey.getState(state);
  const { $from, empty } = state.selection;
  if (!added || suggesting() || !empty || $from.depth !== 2 || $from.before(1) !== added.figure || $from.index(1) === 0) return false;
  if (!emptyFigure(state.doc, added.figure)) return false;
  if (dispatch) {
    const tr = state.tr;
    takeBack(tr, added);
    const line = added.wrapped ? tr.doc.nodeAt(added.figure)! : tr.doc.nodeAt(added.figure)!.firstChild!;
    const end = added.wrapped ? added.figure + line.nodeSize - 1 : added.figure + 1 + line.nodeSize - 1;
    dispatch(tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView());
    announce(CAPTION_WORDS.removed);
  }
  return true;
};

/** The empty caption lines of top-level figures, by position. */
function emptyCaptions(doc: PMNode): number[] {
  const found: number[] = [];
  doc.forEach((block, offset) => {
    if (block.type !== nodes.figure || block.childCount < 2) return;
    let at = offset + 1 + block.firstChild!.nodeSize;
    for (let index = 1; index < block.childCount; index++) {
      const line = block.child(index);
      if (line.type === nodes.paragraph && !line.content.size) found.push(at);
      at += line.nodeSize;
    }
  });
  return found;
}

/**
 * Shows Write a caption in an empty caption line. A caption this editor just added goes again when the caret leaves its
 * figure with nothing written in it; captions anyone else added, and figures with no caption, are left alone.
 */
export function captionsPlugin(): Plugin<Added | null> {
  return new Plugin<Added | null>({
    key: captionsKey,
    state: {
      init: () => null,
      apply(tr, held, _before, state) {
        const made = tr.getMeta(captionsKey) as Added | null | undefined;
        if (made !== undefined) return made;
        if (!held) return null;
        const mapped = tr.mapping.mapResult(held.figure, 1);
        if (mapped.deleted || !emptyFigure(state.doc, mapped.pos)) return null;
        return { ...held, figure: mapped.pos };
      },
    },
    props: {
      decorations(state) {
        const lines = emptyCaptions(state.doc);
        if (!lines.length) return null;
        return DecorationSet.create(
          state.doc,
          lines.map(line => Decoration.node(line, line + 2, { class: 'doc-caption-empty', 'data-placeholder': CAPTION_WORDS.placeholder })),
        );
      },
    },
    appendTransaction(transactions, _before, state) {
      const added = captionsKey.getState(state);
      if (!added || !transactions.some(tr => tr.selectionSet) || transactions.some(isSyncedTransaction)) return null;
      const $from = state.selection.$from;
      if ($from.depth >= 1 && $from.before(1) === added.figure) return null;
      const tr = state.tr;
      takeBack(tr, added);
      return tr.setMeta(captionsKey, null);
    },
  });
}
