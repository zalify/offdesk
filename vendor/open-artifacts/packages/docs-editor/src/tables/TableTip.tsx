/**
 * "See the whole table": once in this browser, when a table of the text is cut off on the right while the page has
 * plenty of room beside the text, a tip over the table's corner offers to stretch it across the page. It waits while
 * the person is busy and gives up after a while; typing in the doc puts it away for the rest of the visit.
 */
import { ChromePopover } from '@openartifactsai/editor-kit/react';
import { Button, toast } from '@openartifactsai/ui';
import { X } from 'lucide-react';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useState } from 'react';
import { useEditor } from '../editor/format.ts';
import { isTable } from '../editor/schema.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { type TableHost, layTable } from './table-look.ts';

const DONE = 'open-artifacts.docs.table-tip-done';
/** How long the page must be still before the tip shows, and how many times it waits again while the person is busy. */
const WAIT = 900;
const TRIES = 20;
/** Where on screen a table's top must be: this far below the top of the window, and this far above its bottom. */
const TOP = 215;
const BOTTOM = 170;
/** The table starts at least this far into the page, is cut by at least this much, and its frame reaches this far past the text. */
const INSET = 96;
const CUT = 48;
const BEYOND = 234;
/** A key pressed this recently means the person is typing. */
const TYPING = 2500;

function shownBefore(): boolean {
  try {
    return globalThis.localStorage?.getItem(DONE) === '1';
  } catch {
    return true;
  }
}

function markShown(): void {
  try {
    globalThis.localStorage?.setItem(DONE, '1');
  } catch {
    // Shown again in a later page, at most.
  }
}

interface CutTable {
  pos: number;
  wrapper: HTMLElement;
}

/** The first table of the text, in view, cut off on the right while the page has room for it; null when there is none. */
function cutTable(view: EditorView): CutTable | null {
  const scroller = view.dom.closest<HTMLElement>('[data-doc-scroll]');
  if (!scroller || !view.editable || suggestingNow() || scroller.dataset.marginColumn === 'rail') return null;
  const page = scroller.getBoundingClientRect();
  const text = view.dom.querySelector(':scope > :is(p, h1, h2, h3)')?.getBoundingClientRect().right ?? 0;
  let found: CutTable | null = null;
  let stop = false;
  view.state.doc.forEach((node, pos) => {
    if (found || stop || !isTable(node) || node.attrs.align === 'full') return;
    const wrapper = view.nodeDOM(pos);
    const table = wrapper instanceof HTMLElement ? wrapper.querySelector<HTMLElement>(':scope > table') : null;
    if (!(wrapper instanceof HTMLElement) || !table) return;
    const box = table.getBoundingClientRect();
    if (box.top > window.innerHeight - BOTTOM) {
      stop = true;
      return;
    }
    if (box.top < TOP || box.left + wrapper.scrollLeft - page.left < INSET || getComputedStyle(table).direction === 'rtl') return;
    if (wrapper.scrollWidth - wrapper.clientWidth < CUT) return;
    const end = wrapper.getBoundingClientRect().left + wrapper.clientWidth - (Number.parseFloat(getComputedStyle(wrapper).paddingRight) || 0);
    if (end - BEYOND < text || wrapper.scrollLeft !== 0) return;
    found = { pos, wrapper };
  });
  return found;
}

/** Stretches the table at `pos` across the page, with a notice that can put it back. */
function stretch(view: EditorView, pos: number): void {
  const node = view.state.doc.nodeAt(pos);
  if (!node || !isTable(node)) return;
  const was = typeof node.attrs.align === 'string' ? node.attrs.align : null;
  const find = (each: TableHost) => {
    const now = each.state.doc.nodeAt(pos);
    return now && isTable(now) ? { node: now, pos } : null;
  };
  if (!layTable(view, find, 'align', 'full')) return;
  toast.add({
    title: 'Table set to full page width',
    timeout: 10_000,
    actionProps: { children: 'Undo', onClick: () => void layTable(view, find, 'align', was) },
  });
}

export function TableTip(): ReactNode {
  const view = useEditor(hold => hold.view);
  const [cut, setCut] = useState<CutTable | null>(null);

  useEffect(() => {
    const scroller = view?.dom.closest<HTMLElement>('[data-doc-scroll]');
    if (!view || !scroller || shownBefore()) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let typedAt = 0;
    let typed = false;
    let shown = false;
    const busy = () =>
      document.visibilityState !== 'visible' ||
      Date.now() - typedAt < TYPING ||
      document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"], [data-testid="wide-tip"]') !== null;
    const consider = (tries = TRIES) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (shown || typed || shownBefore() || view.isDestroyed) return;
        const found = cutTable(view);
        if (!found) return;
        if (busy()) {
          if (tries > 1) consider(tries - 1);
          return;
        }
        shown = true;
        markShown();
        setCut(found);
      }, WAIT);
    };
    const onKey = () => {
      typedAt = Date.now();
      typed = true;
      setCut(null);
    };
    const onMove = () => consider();
    consider();
    scroller.addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove);
    view.dom.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      scroller.removeEventListener('scroll', onMove);
      window.removeEventListener('resize', onMove);
      view.dom.removeEventListener('keydown', onKey);
    };
  }, [view]);

  // A table scrolled sideways has been seen; the tip goes.
  useEffect(() => {
    if (!cut) return undefined;
    const hide = () => setCut(null);
    cut.wrapper.addEventListener('scroll', hide, { once: true, passive: true });
    return () => cut.wrapper.removeEventListener('scroll', hide);
  }, [cut]);

  if (!view || !cut || !cut.wrapper.isConnected) return null;
  return (
    <ChromePopover
      open
      onOpenChange={next => {
        if (!next) setCut(null);
      }}
      trigger={<span hidden />}
      anchor={cut.wrapper}
      side="top"
      align="end"
      label="See the whole table"
      initialFocus={false}
      className="max-w-72 p-3"
    >
      <div className="flex items-start gap-2" data-testid="table-tip">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium">See the whole table</p>
          <p className="mt-1 text-[13px] text-chrome-muted">Stretch it across the page. The text stays in the center.</p>
        </div>
        <button type="button" aria-label="Close" className="rounded p-0.5 text-chrome-muted hover:bg-chrome-hover" onClick={() => setCut(null)}>
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      <div className="mt-3 flex justify-end">
        <Button
          size="sm"
          variant="primary"
          data-testid="table-tip-action"
          onClick={() => {
            setCut(null);
            stretch(view, cut.pos);
          }}
        >
          Full page width
        </Button>
      </div>
    </ChromePopover>
  );
}
