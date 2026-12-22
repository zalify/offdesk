/** The editor the page shows now, and what is at its cursor, for the toolbars and menus around it. */
import type { Mark } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { create } from 'zustand';
import { type BlockStyle, type ListKind, blockStyle, inTable, linkAt, listKind, markActive, markAttr, selectedMedia } from './commands.ts';
import { type HighlightColor, schema, type TextColor } from './schema.ts';

export interface FormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  /** Null means the default, undefined means the selected words have different colours. */
  highlightColor: HighlightColor | null | undefined;
  textColor: TextColor | null | undefined;
  /** The font set on the text at the selection's start; null when it has the doc's font. */
  font: string | null;
  block: BlockStyle | null;
  list: ListKind | null;
  link: { from: number; to: number; href: string } | null;
  inTable: boolean;
  inCode: boolean;
  media: boolean;
  empty: boolean;
}

/** A mixed selection must still allow applying any of its colours to all the words. */
function selectionColors(state: EditorState): Pick<FormatState, 'highlightColor' | 'textColor'> {
  const { from, to, empty, $from } = state.selection;
  const ink = new Set<TextColor | null>();
  const fill = new Set<HighlightColor | null>();
  const read = (marks: readonly Mark[]) => {
    const highlight = schema.marks.highlight!.isInSet(marks);
    fill.add(highlight ? highlight.attrs.color ?? 'yellow' : null);
    ink.add(schema.marks.textColor!.isInSet(marks)?.attrs.color ?? null);
  };
  if (empty) read(state.storedMarks ?? $from.marks());
  else state.doc.nodesBetween(from, to, node => {
    if (ink.size > 1 && fill.size > 1) return false;
    if (node.isText) read(node.marks);
    return true;
  });
  return {
    textColor: ink.size > 1 ? undefined : ink.values().next().value ?? null,
    highlightColor: fill.size > 1 ? undefined : fill.values().next().value ?? null,
  };
}

export function readFormat(state: EditorState): FormatState {
  const { marks } = schema;
  return {
    bold: markActive(state, marks.bold!),
    italic: markActive(state, marks.italic!),
    underline: markActive(state, marks.underline!),
    strike: markActive(state, marks.strike!),
    code: markActive(state, marks.code!),
    ...selectionColors(state),
    font: (markAttr(state, marks.fontFamily!, 'font') as string | null) ?? null,
    block: blockStyle(state),
    list: listKind(state),
    link: linkAt(state),
    inTable: inTable(state),
    inCode: state.selection.$from.parent.type === schema.nodes.codeBlock,
    media: !!selectedMedia(state),
    empty: state.selection.empty,
  };
}

export interface EditorHold {
  view: EditorView | null;
  /** The editor's state, raised on every transaction. */
  state: EditorState | null;
  tab: string | null;
  focused: boolean;
}

export const useEditor = create<EditorHold>(() => ({ view: null, state: null, tab: null, focused: false }));

export const currentView = () => useEditor.getState().view;

/** Runs an edit on the editor shown now, and gives it the keyboard back. */
export function runOnEditor(command: (state: EditorState, dispatch: EditorView['dispatch'], view: EditorView) => boolean): boolean {
  const view = currentView();
  if (!view) return false;
  const done = command(view.state, view.dispatch, view);
  view.focus();
  return done;
}
