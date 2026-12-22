/** The page-edge marks and the temporary Tabs list they expand into. */
import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDocs } from '../app/store.ts';
import { edgeLayout, type EdgeRow, edgeScroll } from './edge.ts';
import { useTabsUi } from './state.ts';

interface Props {
  rows: EdgeRow[];
  held: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: ReactNode;
}

export function TabEdge({ rows, held, open, setOpen, children }: Props): ReactNode {
  const writable = useDocs(state => state.writable);
  const suppressed = useTabsUi(state => state.pickerOpen || state.deletedOpen || !!state.deleting);
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const returning = useRef<Animation | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pointer = useRef<number | null>(null);
  const [height, setHeight] = useState(0);
  const layout = edgeLayout(rows, height, writable);
  const cancel = () => {
    window.clearTimeout(timer.current);
    returning.current?.cancel();
    returning.current = null;
  };
  const motion = (node: HTMLElement, closing: boolean) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    const list = node.querySelector<HTMLElement>('[data-tabs-scroller]')!;
    const shift = (list.scrollTop - (list.scrollHeight - list.clientHeight) / 2) * layout.scale + layout.slide;
    const rest = { transform: `translate(-7px, ${shift}px) scale(${layout.scale})`, opacity: 0 };
    const full = { transform: 'none', opacity: 1 };
    return node.animate(closing ? [full, rest] : [rest, full], { duration: 200, easing: 'cubic-bezier(.32,.72,0,1)' });
  };
  const show = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    cancel();
    if (open) return;
    const box = event.currentTarget.getBoundingClientRect();
    pointer.current = event.clientY - box.top - box.height / 2;
    timer.current = window.setTimeout(() => setOpen(true), 60);
  };
  const leave = (event: PointerEvent) => {
    cancel();
    if (event.pointerType !== 'mouse' || held || !open) return;
    timer.current = window.setTimeout(() => {
      const animation = card.current && motion(card.current, true);
      if (!animation) return setOpen(false);
      returning.current = animation;
      animation.onfinish = () => setOpen(false);
    }, 100);
  };

  useLayoutEffect(() => {
    const host = root.current!;
    const measure = () => setHeight(host.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    measure();
    return () => {
      observer.disconnect();
      cancel();
    };
  }, []);
  useLayoutEffect(() => {
    if (suppressed) {
      cancel();
      setOpen(false);
    }
  }, [suppressed, setOpen]);

  useLayoutEffect(() => {
    const node = card.current;
    if (!open || !node) return;
    const list = node.querySelector<HTMLElement>('[data-tabs-scroller]')!;
    list.scrollTop = edgeScroll(layout, node.offsetHeight, pointer.current);
    motion(node, false);
    // Opening positions the list once. Scrolling the page or expanding a tab should not restart the animation.
  }, [open]);

  useEffect(() => {
    cancel();
    if (!open || held) return;
    const outside = (event: Event) => {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (card.current?.contains(document.activeElement)) {
        event.preventDefault();
        document.querySelector<HTMLElement>('[data-testid="tab-rail-trigger"]')?.focus({ preventScroll: true });
      }
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', outside);
    };
  }, [held, open, setOpen]);

  return (
    <div ref={root} data-edge-lines={open ? 'open' : 'closed'}
      className="pointer-events-none absolute inset-0 z-30 flex items-center"
      onPointerLeave={leave} onPointerEnter={cancel}>
      {!suppressed && !open && (
        <button type="button" tabIndex={-1} aria-hidden="true" data-testid="edge-lines-door"
          className="pointer-events-auto absolute left-1.5 w-[26px] cursor-default" style={{ height: layout.height }}
          onPointerEnter={show} onMouseDown={event => event.preventDefault()}
          onClick={() => { cancel(); pointer.current = null; setOpen(true); }}>
          {layout.marks.map(({ width, y, opacity, current, changed }, i) => opacity > 0 && (
            <span key={i} data-edge-line={current ? 'current' : ''} className="absolute left-2 h-0.5 rounded-full"
              style={{ top: `calc(50% + ${y - 1}px)`, width, opacity, background: current ? 'var(--doc-fg)' : changed ? 'var(--doc-accent)' : 'color-mix(in srgb, var(--doc-fg) 37%, transparent)' }} />
          ))}
        </button>
      )}
      {!suppressed && open && (
        <div ref={card} data-testid="edge-lines-card" className="pointer-events-auto relative ml-3 flex max-h-[min(70vh,100%_-_24px)] w-64 max-w-[calc(100%-24px)] origin-left flex-col rounded-[14px] bg-chrome p-1.5 shadow-chrome-popup"
          onPointerEnter={cancel}>
          <div className="absolute inset-y-0 right-full w-1.5" aria-hidden="true" />
          {children}
        </div>
      )}
    </div>
  );
}
