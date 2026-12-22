/**
 * The Design editor's announcements: selection, page, mode and tool changes
 * read out through the store-free announcer of `@openartifactsai/editor-kit`
 * (which this module re-exports).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { ENTER_KEY } from '../lib/shortcut-sheet.ts';
import { announce } from '@openartifactsai/editor-kit';
import { boardsOnPage, isLockedObject, type Canvas, type CanvasNote } from '@openartifactsai/design-core';
import { useDocument } from '../state/document.ts';
import { useView, type Selection } from '../state/view.ts';
import { templateOf } from './agent.ts';
import { describeElement } from '../lib/outline.ts';
import { noteName } from '../lib/comment-anchors.ts';
import { sectionHolds, sectionSelectedSentence } from '../lib/section-holds.ts';
import { selectionCounts, selectionSummary } from '../lib/selection.ts';
import { resolveElement } from '@openartifactsai/dc';

export { announce, announcementText, ANNOUNCE_LIMIT, useAnnouncer } from '@openartifactsai/editor-kit';

/** An artboard's name as people see it: its title, else its file name. */
export const boardTitle = (path: string): string => useDocument.getState().canvas.boards[path]?.title || path.replace(/^.*\//, '').replace(/\.dc\.html$/, '');

/** A sentence describing a selection. */
export function describeSelection(selection: Selection): string {
  if (selection.kind === 'none') return uiText('Selection cleared');
  if (selection.kind === 'objects') {
    const { boards, notes } = selection;
    if (boards.length + notes.length === 0) return uiText('Selection cleared');
    if (boards.length === 1 && notes.length === 0) {
      const name = boardTitle(boards[0]!);
      return isLockedObject(useDocument.getState().canvas.boards[boards[0]!]) ? uiFormat`Artboard ${name}, locked, selected` : uiFormat`Artboard ${name} selected`;
    }
    if (notes.length === 1 && boards.length === 0) {
      const canvas = useDocument.getState().canvas;
      const note = canvas.notes[notes[0]!];
      if (note?.kind === 'section') return sectionSelectedSentence(sectionHolds(canvas, notes[0]!));
      const name = noteName(note);
      return isLockedObject(note) ? uiFormat`${name}, locked, selected` : uiFormat`${name} selected`;
    }
    const parts = objectCounts(useDocument.getState().canvas, boards.length, notes);
    const summary = parts.length > 1 ? uiFormat`${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    return uiFormat`${summary} selected`;
  }
  if (selection.kind === 'mixed') return uiFormat`${selectionSummary(selectionCounts(selection), 'in')} selected`;
  const source = useDocument.getState().boards[selection.board]?.source;
  if (selection.items.length !== 1 || !source) return uiFormat`${selection.items.length} elements selected in ${boardTitle(selection.board)}`;
  const item = selection.items[0]!;
  const element = resolveElement(templateOf(source), item.tid, item.path);
  if (element?.tag === 'table') return uiText('Whole table selected');
  if (element?.tag === 'img') return uiText('An image selected');
  const name = element ? describeElement(element).name : uiText('Element');
  return uiFormat`${name} selected in ${boardTitle(selection.board)}`;
}

const COUNTED = [
  ['section', (n: number) => n === 1 ? uiText('1 section') : uiFormat`${n} sections`],
  ['note', (n: number) => n === 1 ? uiText('1 note') : uiFormat`${n} notes`],
  ['shape', (n: number) => n === 1 ? uiText('1 shape') : uiFormat`${n} shapes`],
  ['image', (n: number) => n === 1 ? uiText('1 image') : uiFormat`${n} images`],
  ['video', (n: number) => n === 1 ? uiText('1 video') : uiFormat`${n} videos`],
  ['link', (n: number) => n === 1 ? uiText('1 link card') : uiFormat`${n} link cards`],
] as const;

function countedKind(note: CanvasNote | undefined): (typeof COUNTED)[number][0] {
  if (note?.kind === 'section' || note?.kind === 'link') return note.kind;
  if (note?.video) return 'video';
  if (note?.kind === 'image') return 'image';
  if (note?.kind && ['rect', 'oval', 'line', 'arrow', 'pen'].includes(note.kind)) return 'shape';
  return 'note';
}

/** “2 artboards, 1 section and 3 shapes”: each kind of object counted on its own. */
function objectCounts(canvas: Canvas, boards: number, notes: readonly string[]): string[] {
  const kinds = notes.map(id => countedKind(canvas.notes[id]));
  const parts = boards ? [boards === 1 ? uiText('1 artboard') : uiFormat`${boards} artboards`] : [];
  for (const [kind, say] of COUNTED) {
    const n = kinds.filter(k => k === kind).length;
    if (n) parts.push(say(n));
  }
  return parts;
}

let started = false;

/** Announces selection and page changes. */
const TOOL_NAMES: Partial<Record<string, string>> = { hand: uiText('Hand'), section: uiText('Section'), board: uiText('Artboard'), sticky: uiText('Note'), title: uiText('Text'), rect: uiText('Rectangle'), oval: uiText('Ellipse'), line: uiText('Line'), arrow: uiText('Arrow'), pen: uiText('Pencil'), path: uiText('Pen. Click to add points, drag for curves, Enter to finish'), image: uiText('Image. Click where the image goes') };

export function startAnnouncer(): void {
  if (started) return;
  started = true;
  useView.subscribe((state, previous) => {
    if (state.guidesVisible !== previous.guidesVisible) announce(state.guidesVisible ? uiText('Layout guides shown') : uiText('Layout guides hidden'));
    if (state.screen?.file !== previous.screen?.file) {
      announce(state.screen ? uiFormat`Playing ${boardTitle(state.screen.file)}` : uiText('Back to canvas'));
      return;
    }
    if (state.page !== previous.page) {
      const { canvas } = useDocument.getState();
      const name = canvas.pages.find((p) => p.id === state.page)?.name ?? uiText('Page');
      const count = boardsOnPage(canvas, state.page).length;
      announce(count === 1 ? uiFormat`${name}, 1 artboard` : uiFormat`${name}, ${count} artboards`);
      return;
    }
    if (state.selection !== previous.selection) announce(describeSelection(state.selection));
    else if (state.mode !== previous.mode) announce(state.mode === 'focused' && state.focused ? uiFormat`Playing ${boardTitle(state.focused)}` : uiText('Back to canvas'));
    else if (state.tool !== previous.tool && state.tool !== 'select') {
      const name = TOOL_NAMES[state.tool] ?? state.tool;
      if (['section', 'board', 'sticky', 'title', 'rect', 'oval', 'line', 'arrow'].includes(state.tool)) announce(uiFormat`${name} tool. Press ${ENTER_KEY} to place one.`);
      else if (state.tool === 'pen') announce(uiFormat`This tool draws with a mouse, stylus, or touch. Line and Arrow can be placed with ${ENTER_KEY}.`);
      else announce(state.tool === 'path' || state.tool === 'image' ? name : uiFormat`${name} tool`);
    }
  });
}
