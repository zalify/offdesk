/**
 * Moving a whole block by a handle beside it (a table's, the dots by a picture, a code block or a panel): the editor's
 * own drag of the block, and drags over the room beside the text handed on to the text.
 */
import { isApplePlatform } from '@openartifactsai/editor-kit';
import type { Slice } from 'prosemirror-model';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { DragEvent as ReactDragEvent } from 'react';

/** Where the pointer holds the block's picture while it is dragged. */
const GRAB = 24;

/**
 * Blocks dragged by their handle that keep their ids when the drop moves them, and whether the drop at hand moves
 * them: a widget, which the page can move but cannot make anew. A copy (the drop's copy key) gets fresh ids as a paste
 * does.
 */
const keeping = new WeakMap<Slice, boolean>();

/** Whether the dropped `slice` is a block moved whole by its handle, so its ids stay. */
export const keepsIds = (slice: Slice): boolean => keeping.get(slice) === true;

/** Whether a drop copies rather than moves, as the editor decides it. */
function dropCopies(view: EditorView, event: DragEvent): boolean {
  let copies: boolean | undefined;
  view.someProp('dragCopies', test => {
    copies = copies || test(event);
  });
  return copies ?? event[isApplePlatform() ? 'altKey' : 'ctrlKey'];
}

/**
 * Starts the editor's own drag of the block at `pos`, as a drag from inside the editor would: a drop moves it there.
 * With `keepIds`, a move keeps the block's ids (see {@link keepsIds}).
 */
export function startBlockDrag(view: EditorView, pos: number, picture: Element | null, event: ReactDragEvent, keepIds = false): void {
  const selection = NodeSelection.create(view.state.doc, pos);
  const slice = selection.content();
  if (keepIds) keeping.set(slice, false);
  const { dom, text } = view.serializeForClipboard(slice);
  const data = event.dataTransfer;
  data.clearData();
  data.setData('text/html', dom.innerHTML);
  data.setData('text/plain', text);
  data.effectAllowed = 'copyMove';
  if (picture) data.setDragImage(picture, GRAB, GRAB);
  // `node` is what a move deletes; the editor's own drags set it, though its type leaves it out.
  (view as unknown as { dragging: { slice: typeof slice; move: boolean; node: NodeSelection } }).dragging = { slice, move: true, node: selection };
}

/**
 * While a block is dragged, a drag over the room beside the text (where the pointer usually is, having picked the
 * block up by its handle) is passed on to the text level with it, so the drop bar shows between the blocks there and a
 * drop lands there. The drag ends at its drop or its end, whichever comes first; `ended` hears of it once.
 */
export function followBlockDrag(view: EditorView, ended: () => void): () => void {
  const doc = view.dom.ownerDocument;
  const scroller = view.dom.closest('[data-doc-scroll]') ?? doc;
  const pass = (event: Event) => {
    const drag = event as DragEvent;
    if (!view.dragging || !(drag.target instanceof Node) || view.dom.contains(drag.target)) return;
    const box = view.dom.getBoundingClientRect();
    if (box.width < 4) return;
    drag.preventDefault();
    drag.stopPropagation();
    const passed = new DragEvent(drag.type, {
      bubbles: true,
      cancelable: true,
      clientX: Math.min(Math.max(drag.clientX, box.left + 2), box.right - 2),
      clientY: drag.clientY,
      dataTransfer: drag.dataTransfer,
    });
    view.dom.dispatchEvent(passed);
    if (drag.type === 'drop') end();
  };
  // Before the editor takes a drop (the one passed on above too): whether it moves a block that keeps its ids.
  const decide = (event: Event) => {
    const slice = view.dragging?.slice;
    if (slice && keeping.has(slice)) keeping.set(slice, !dropCopies(view, event as DragEvent));
  };
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    scroller.removeEventListener('dragover', pass, true);
    scroller.removeEventListener('drop', pass, true);
    doc.removeEventListener('drop', decide, true);
    doc.removeEventListener('drop', end);
    doc.removeEventListener('dragend', end, true);
    ended();
  };
  doc.addEventListener('drop', decide, true);
  scroller.addEventListener('dragover', pass, true);
  scroller.addEventListener('drop', pass, true);
  // A drop on the text, after the editor has taken it; and the end of a drag let go anywhere.
  doc.addEventListener('drop', end);
  doc.addEventListener('dragend', end, true);
  return end;
}
