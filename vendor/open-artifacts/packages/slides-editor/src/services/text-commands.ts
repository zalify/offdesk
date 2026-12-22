/**
 * Commands the text keys run on the selected text boxes: strikethrough,
 * lists, a size step and alignment. Each is one undo step.
 */

import { uiText } from '../i18n/locale.ts';
import { usePickedLines } from '../state/started.ts';
import { useView } from '../state/view.ts';
import { toggleNodeMark, toggleTableMark, editTextSubject, isTextual, nodeAt, pathKey, changeList, textSubject, type CssProperty, type NodePath, type SlideNode, type StyleMap } from '@openartifactsai/slides-core';
import { stepFontSize } from '../lib/text-keys.ts';
import { currentSlide, selectedPaths, updateSelection } from './commands.ts';

/** The selected nodes that hold text, with their paths. */
function selectedText(): Array<{ path: NodePath; node: SlideNode }> {
  const slide = currentSlide();
  if (!slide) return [];
  return selectedPaths()
    .map((path) => { const node = nodeAt(slide, path); return { path, node: node && textSubject(node) }; })
    .filter((entry): entry is { path: NodePath; node: SlideNode } => Boolean(entry.node && (isTextual(entry.node) || entry.node.kind === 'table')));
}

/** A table shortcut uses the picked rows or columns. Text selections keep browser editing behavior. */
export function toggleSelectionMark(mark: 'b' | 'i' | 'u'): boolean {
  const entries = selectedText();
  if (!entries.length) return false;
  const picked = usePickedLines.getState().picked;
  const editing = useView.getState().textEdit;
  return updateSelection(mark === 'b' ? uiText('Bold') : mark === 'i' ? uiText('Italic') : uiText('Underline'), (node, path) => {
    if (node.kind !== 'table') return isTextual(textSubject(node)) ? toggleNodeMark(node, mark) : node;
    const key = pathKey(path);
    const scope = picked?.path === key ? picked : editing?.cell && pathKey(editing.path) === key ? { cell: editing.cell } : null;
    return toggleTableMark(node, scope, mark);
  });
}

/** Whether a text command has text boxes to act on. */
export function hasSelectedText(): boolean {
  return selectedText().length > 0;
}

function withStyle(style: StyleMap, property: CssProperty, value: string | undefined): StyleMap {
  const next = { ...style };
  if (value === undefined) delete next[property];
  else next[property] = value;
  return next;
}

/** ⇧⌘X on whole text boxes: struck through, or back to plain when all of them are. */
export function toggleSelectionStrike(): boolean {
  const entries = selectedText();
  if (entries.length === 0) return false;
  const struck = entries.every(({ node }) => /line-through/.test(node.style['text-decoration'] ?? ''));
  const textual = new Set(entries.map(({ path }) => pathKey(path)));
  return updateSelection(uiText('Strikethrough'), (node, path) => {
    if (!textual.has(pathKey(path))) return node;
    return editTextSubject(node, (n) => ({ ...n, style: withStyle(n.style, 'text-decoration', struck ? undefined : 'line-through') } as SlideNode));
  });
}

/** ⇧⌘7 / ⇧⌘8: the selected text as a numbered or bulleted list, or plain text when it already is one. */
export function toggleSelectionList(kind: 'ol' | 'ul'): boolean {
  const entries = selectedText().filter(({ node }) => node.kind === 'text' || node.kind === 'list');
  if (entries.length === 0) return false;
  const already = entries.every(({ node }) => node.kind === 'list' && node.tag === kind);
  return updateSelection(uiText('List'), (node) => changeList(node, already ? null : kind));
}

/** ⇧⌘. / ⇧⌘,: each selected text box one size bigger or smaller than it shows now. */
export function stepSelectionTextSize(direction: 1 | -1, shownSize: (path: NodePath) => number | null): boolean {
  const sizes = new Map<string, number>();
  for (const { path } of selectedText()) {
    const shown = shownSize(path);
    if (shown === null) continue;
    const next = stepFontSize(shown, direction);
    if (next !== shown) sizes.set(pathKey(path), next);
  }
  if (sizes.size === 0) return false;
  return updateSelection(direction > 0 ? uiText('Bigger text') : uiText('Smaller text'), (node, path) => {
    const size = sizes.get(pathKey(path));
    return size === undefined ? node : editTextSubject(node, (n) => ({ ...n, style: withStyle(n.style, 'font-size', `${size}px`) } as SlideNode));
  });
}

/** While typing ⇧⌘L / ⇧⌘E / ⇧⌘R: the text's alignment. */
export function alignSelectionText(align: 'left' | 'center' | 'right'): boolean {
  const entries = selectedText();
  if (entries.length === 0) return false;
  const textual = new Set(entries.map(({ path }) => pathKey(path)));
  return updateSelection(uiText('Align'), (node, path) =>
    textual.has(pathKey(path)) ? editTextSubject(node, (n) => ({ ...n, style: withStyle(n.style, 'text-align', align === 'left' && node.kind !== 'shape' ? undefined : align) } as SlideNode)) : node,
  );
}
