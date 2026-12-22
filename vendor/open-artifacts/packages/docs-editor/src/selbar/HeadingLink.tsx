/**
 * The button after the words of the heading under the pointer that copies a link to it: the page's address, naming
 * the tab and the heading. Readers see it too; it is not printed, and touch screens, which have no pointer to hover
 * with, go without it.
 */
import { Tip } from '@openartifactsai/editor-kit/react';
import { Link } from 'lucide-react';
import type { Node as PMNode } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/format.ts';
import { schema } from '../editor/schema.ts';
import { headingHref, headingWords } from './fragments.ts';
import { copyText } from './links.ts';
import { docLinkUrl } from './navigate.ts';

/** The button's side, and the room between the heading's last word and it. */
const SIZE = 24;
const GAP = 8;

const isHeading = (node: PMNode | null | undefined): node is PMNode =>
  !!node && node.type === schema.nodes.paragraph && !!node.attrs.heading && typeof node.attrs.bid === 'string';

/** The heading of its own under the pointer, by where it starts; `keep` while the pointer is on the button. */
function headingAt(view: EditorView, x: number, y: number): number | 'keep' | null {
  const element = document.elementFromPoint(x, y);
  if (!element) return null;
  if (element.closest('[data-heading-link]')) return 'keep';
  let block: Element | null = element;
  while (block && block.parentElement !== view.dom) block = block.parentElement;
  if (!block || !view.dom.contains(block)) return null;
  let found: number | null = null;
  view.state.doc.forEach((node, pos) => {
    if (found === null && view.nodeDOM(pos) === block && isHeading(node) && node.content.size) found = pos;
  });
  return found;
}

/** Where the button of the heading at `pos` goes, from the page's top left: after its last line's end, level with it. */
function placeAt(view: EditorView, pos: number): { left: number; top: number } | null {
  const node = view.state.doc.nodeAt(pos);
  const page = view.dom.closest('.doc-page');
  if (!isHeading(node) || !node.content.size || !page) return null;
  const pageBox = page.getBoundingClientRect();
  let end: { right: number; top: number; bottom: number };
  try {
    end = view.coordsAtPos(pos + node.nodeSize - 1, -1);
  } catch {
    return null;
  }
  if (end.bottom === end.top) return null;
  return { left: end.right + GAP - pageBox.left, top: (end.top + end.bottom) / 2 - SIZE / 2 - pageBox.top };
}

export function HeadingLink(): ReactNode {
  const view = useEditor(hold => hold.view);
  const state = useEditor(hold => hold.state);
  const [shown, setShown] = useState<number | null>(null);
  const last = useRef<number | null>(null);

  useEffect(() => {
    const scroller = view?.dom.closest('[data-doc-scroll]');
    if (!view || !scroller) return undefined;
    let frame = 0;
    let pointer = { x: 0, y: 0, buttons: 0 };
    const show = (next: number | null) => {
      if (next === last.current) return;
      last.current = next;
      setShown(next);
    };
    const track = () => {
      frame = 0;
      if (pointer.buttons) return show(null);
      const next = headingAt(view, pointer.x, pointer.y);
      if (next !== 'keep') show(next);
    };
    const move = (event: Event) => {
      const { clientX, clientY, buttons } = event as MouseEvent;
      pointer = { x: clientX, y: clientY, buttons };
      if (!frame) frame = requestAnimationFrame(track);
    };
    const leave = () => show(null);
    scroller.addEventListener('mousemove', move, { passive: true });
    scroller.addEventListener('mouseleave', leave);
    view.dom.addEventListener('keydown', leave);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('mousemove', move);
      scroller.removeEventListener('mouseleave', leave);
      view.dom.removeEventListener('keydown', leave);
    };
  }, [view]);

  useEffect(() => {
    last.current = null;
    setShown(null);
  }, [view]);

  if (!view || !state || shown === null) return null;
  const node = state.doc.nodeAt(shown);
  const place = isHeading(node) ? placeAt(view, shown) : null;
  if (!node || !place) return null;
  const words = headingWords(node);
  const label = `Copy link to heading, ${words}`;
  return (
    <Tip label="Copy link to heading" side="top">
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        data-heading-link=""
        className="heading-link absolute z-10"
        style={{ left: place.left, top: place.top, width: SIZE, height: SIZE }}
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          // The clipboard takes only from a page that has the focus, which a pressed button that keeps the caret where
          // it is does not give.
          view.dom.ownerDocument.defaultView?.focus();
          void copyText(docLinkUrl(headingHref(node.attrs.bid as string, words)));
        }}
      >
        <Link className="size-3.5" strokeWidth={2} />
      </button>
    </Tip>
  );
}
