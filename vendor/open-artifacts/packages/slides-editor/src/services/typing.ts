/** The editable element owns typing until its next commit. A file change
 * must include those words, or wait for an input method to commit them. */
import { uiText } from '../i18n/locale.ts';
import { acceptsLabel, isTextual, nodeAt, shapeText, walkNodes, type NodePath, type Slide, type SlideNode } from '@openartifactsai/slides-core';
import { toast } from '@openartifactsai/ui';
import { useView, type TextEdit } from '../state/view.ts';

interface ActiveInput {
  id: string;
  composing(): boolean;
  flush(): void;
  caret(): number | null;
}

let input: ActiveInput | undefined;
const listeners = new Set<() => void>();

export function registerInput(active: ActiveInput): () => void {
  input = active;
  return () => {
    if (input === active) input = undefined;
    inputSettled();
  };
}

export function onInputSettled(listener: () => void): void {
  listeners.add(listener);
}

export function inputSettled(): void {
  for (const listener of listeners) listener();
}

export function composing(id: string): boolean {
  return input?.id === id && input.composing();
}

export function flushTyping(): void {
  if (!input?.composing()) input?.flush();
}

function content(node: SlideNode, cell: TextEdit['cell']) {
  const subject = acceptsLabel(node) ? shapeText(node) : node;
  switch (subject.kind) {
    case 'text': return subject.runs;
    case 'textbox': return subject.blocks;
    case 'list': return subject.items;
    case 'table': return cell ? subject.rows[cell[0]]?.cells[cell[1]]?.runs : undefined;
    default: return undefined;
  }
}

function locate(slide: Slide, path: NodePath, old: SlideNode): NodePath | undefined {
  const same = nodeAt(slide, path);
  if (same && same.kind === old.kind && (!old.id || old.id === same.id)) return path;
  if (!old.id) return undefined;
  let moved: NodePath | undefined;
  walkNodes(slide, (node, at) => { if (node.id === old.id && node.kind === old.kind) moved = at; });
  return moved;
}

/** Follow a stable id through a reorder. Leave the live DOM alone when the
 * change was elsewhere, including in a different cell of the same table. */
export function reflectFileChange(id: string, before?: Slide, after?: Slide): void {
  const view = useView.getState();
  if (!before || view.current !== id) return;
  const edit = view.textEdit;
  const relocate = (path: NodePath) => {
    const old = nodeAt(before, path);
    return after && old ? locate(after, path, old) : undefined;
  };
  const selection = view.selection.flatMap(path => {
    const updated = relocate(path);
    return updated ? [updated] : [];
  });
  if (!edit || edit.slideId !== id) {
    if (selection.length !== view.selection.length || selection.some((path, i) => path !== view.selection[i])) view.select(selection);
    return;
  }
  const path = relocate(edit.path);
  const old = nodeAt(before, edit.path);
  const current = after && path && nodeAt(after, path);
  if (!old || !current || !path || (!acceptsLabel(current) && !isTextual(current) && current.kind !== 'table') || !content(current, edit.cell)) {
    view.endTextEdit();
    view.select(selection);
    return;
  }
  const changed = JSON.stringify(content(current, edit.cell)) !== JSON.stringify(content(old, edit.cell));
  if (changed || path !== edit.path) {
    const caret = input?.caret() ?? undefined;
    useView.setState({ selection: [path], textEdit: { ...edit, path, caret, refresh: (edit.refresh ?? 0) + 1 } });
    if (changed) toast.add({ title: uiText('This text changed in another editor. The latest wording is shown.') });
  } else if (current.kind === 'table' && old.kind === 'table' && JSON.stringify(current.rows) !== JSON.stringify(old.rows)) {
    toast.add({ title: uiText('Other cells in this table changed in another editor.') });
  }
}
