/**
 * The slide rail: a 192px panel on the left, headed by Add slide and the
 * View menu, then the slides as 135px thumbnails with their numbers in
 * the gutter and skip, held, conflict, comment and presence marks. Slides
 * are multi-selected, dragged to reorder, and have a right-click menu.
 * Sections show in the grid and canvas views, not here.
 *
 * When the rail doesn't show, the same list sits in the card the edge lines
 * open into (`card`): no header and no resize handle, default-sized
 * thumbnails, and picking a slide lets the card close.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { AlertTriangle, EyeOff, MessageCircle } from 'lucide-react';
import { cn } from '@openartifactsai/ui';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '@openartifactsai/slides-core';
import { useDeck } from '../state/deck.ts';
import { useCommentCounts, useOrder, usePeersBySlide } from '../state/outline.ts';
import { useView } from '../state/view.ts';
import type { PeerView } from '../services/agent.ts';
import { targetSlides } from '../services/commands.ts';
import { setClipboardRegion } from '../services/clipboard.ts';
import { ContextMenu } from './ContextMenu.tsx';
import { SlideActions, SlideMenuItems } from './SlideMenu.tsx';
import { SlideThumb } from './SlideThumb.tsx';
import { RailPlanned, useArriving } from './Creation.tsx';
import { RailHeader } from './StartCard.tsx';
import { useSlideDrag } from './useSlideDrag.ts';

/** Width of the rail, px. */
const DEFAULT_WIDTH = 135;
const SMALLEST = 124;
/** Room beside a thumbnail in the rail's column: its number and the list's padding, px. */
const SIDE_ROOM = 57;

/** Width of the edge lines' card holding the rail, px: a default thumbnail and its room. */
export const RAIL_CARD_WIDTH = DEFAULT_WIDTH + SIDE_ROOM;

/** What the rail tells the card it is shown in (see `SlideEdgeLines`). */
export interface RailInCard {
  /** A slide was picked (a click that didn't drag, or Enter): the card may close. */
  onPicked(): void;
  /** The rail holds the card open while a menu, a drag or a sweep is in progress. */
  onHold(held: boolean): void;
}

function widthLimit(bottom: boolean): number {
  const available = bottom
    ? Math.min(innerHeight * 0.4, innerHeight - 200) - 48
    : Math.min(360, innerWidth * 0.32) - 57;
  return Math.max(SMALLEST, Math.floor(bottom ? Math.min(480, available * SLIDE_WIDTH / SLIDE_HEIGHT) : available));
}

/** Up to three presence dots, then a count. */
export function PeerDots({ peers }: { peers: readonly PeerView[] | undefined }): ReactNode {
  if (!peers?.length) return null;
  const shown = peers.slice(0, 3);
  return (
    <span className="flex -space-x-1" title={peers.map((p) => p.name).join(', ')}>
      {shown.map((peer) => (
        <span
          key={peer.id}
          className="flex size-4 items-center justify-center rounded-full text-[9px] font-semibold text-white ring-1 ring-chrome"
          style={{ background: peer.color }}
        >
          {peer.name.slice(0, 1).toUpperCase()}
        </span>
      ))}
      {peers.length > 3 ? <span className="pl-1.5 text-[10px] text-chrome-muted">+{peers.length - 3}</span> : null}
    </span>
  );
}

interface ThumbProps {
  id: string;
  index: number;
  comments: number;
  peers: readonly PeerView[] | undefined;
  dragging: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  /** Told when one of the thumbnail's menus opens or closes (in the card, which it holds open). */
  onMenu?: (id: string, open: boolean) => void;
}

/** One rail thumbnail. */
const RailThumb = memo(function RailThumb({ id, index, comments, peers, dragging, onPointerDown, onMenu }: ThumbProps): ReactNode {
  const entry = useDeck((s) => s.slides[id]);
  const current = useView((s) => s.current === id);
  const selected = useView((s) => s.slideSelection.includes(id) && s.slideSelection.length > 1);
  const arriving = useArriving(id);
  const [contextOpen, setContextOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const menuOpen = contextOpen || actionsOpen;
  // Said while open, and taken back when it closes or the thumbnail goes (its slide deleted from the menu).
  useEffect(() => {
    if (!onMenu || !menuOpen) return;
    onMenu(id, true);
    return () => onMenu(id, false);
  }, [onMenu, menuOpen, id]);
  if (!entry) return null;
  const n = index + 1;
  const problem = entry.held ?? (entry.conflict ? uiText('Changed elsewhere at the same time') : null);
  return (
    <ContextMenu
      menu={<SlideMenuItems ids={useView.getState().slideSelection.includes(id) ? targetSlides() : [id]} />}
      onOpen={() => {
        if (!useView.getState().slideSelection.includes(id)) useView.getState().showSlide(id);
      }}
      onOpenChange={setContextOpen}
      className="mb-1 outline-none"
    >
      <div
        data-slide-index={index}
        data-slide-id={id}
        role="option"
        aria-selected={current || selected}
        aria-current={current || undefined}
        aria-label={uiFormat`Slide ${n}`}
        onPointerDown={(event) => onPointerDown(event, id)}
        className={cn('group relative cursor-default rounded-[6px] p-1', !current && 'hover:bg-chrome-hover', dragging && 'opacity-40', arriving && 'oa-arrive')}
      >
        <div className="absolute inset-y-0 right-full flex w-5 flex-col items-end gap-1 pr-2 pt-1 text-[13px] leading-5 tabular-nums">
          <span className={current ? 'font-medium text-chrome-accent' : 'text-chrome-muted'}>{n}</span>
          {entry.slide.hidden ? <EyeOff className="size-3 text-chrome-muted" aria-label={uiText('Skipped')} /> : null}
          {problem ? <AlertTriangle className="size-3 text-warning" aria-label={problem} /> : null}
        </div>
        <div
          data-thumb-box=""
          className={cn(
            'relative w-[var(--slide-thumb-width)] rounded-[4px] outline-3 outline-offset-2',
            current ? 'outline-chrome-accent' : selected ? 'outline-chrome-accent/45' : 'outline-transparent',
          )}
        >
          <div className={cn('overflow-hidden rounded-[4px] shadow-[0_0_0_1px_var(--chrome-line)]', entry.slide.hidden && 'opacity-50')}>
            <SlideThumb slide={entry.slide} virtual />
          </div>
          <div className="pointer-events-none absolute bottom-1 left-1">
            <PeerDots peers={peers} />
          </div>
          <SlideActions id={id} n={n} className="absolute bottom-1 right-1" onOpenChange={setActionsOpen} />
          {comments ? (
            <span className="pointer-events-none absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center gap-0.5 rounded-full bg-chrome-accent px-1 text-[10px] font-medium text-white">
              <MessageCircle className="size-2.5" />
              {comments}
            </span>
          ) : null}
        </div>
      </div>
    </ContextMenu>
  );
});

/** Props of {@link Rail}. */
export interface RailProps {
  /** The strip under the stage instead of the column beside it. */
  bottom?: boolean;
  /** Shown in the edge lines' card instead of beside the stage. */
  card?: RailInCard;
}

/** The rail. */
export function Rail({ bottom = false, card }: RailProps): ReactNode {
  useDeck((s) => s.index.size);
  const preferred = useView((s) => s.thumbWidth);
  const current = useView((s) => s.current);
  const [limit, setLimit] = useState(() => widthLimit(bottom));
  const [preview, setPreview] = useState<number | null>(null);
  const clamp = (w: number): number => Math.max(SMALLEST, Math.min(limit, Math.round(w)));
  // The card has a fixed width: its thumbnails keep the default size, whatever the rail was resized to.
  const width = card ? DEFAULT_WIDTH : clamp(preview ?? preferred);
  const save = (w: number): void => useView.getState().sizeThumbnails(clamp(w));
  const press = useRef<{ start: number; width: number } | null>(null);
  const coordinate = (e: ReactPointerEvent): number => bottom ? -e.clientY * SLIDE_WIDTH / SLIDE_HEIGHT : e.clientX;
  const order = useOrder();
  const counts = useCommentCounts();
  const peers = usePeersBySlide();
  const dropGap = useView((s) => s.dropGap);
  const scroller = useRef<HTMLDivElement>(null);
  const onPicked = card?.onPicked;
  const { drag, busy, onPointerDown, sweep } = useSlideDrag(scroller, bottom ? 'x' : 'y', { onPick: onPicked && (() => onPicked()) });
  const dragging = new Set(drag?.ids ?? []);

  // In the card: the slides whose menu is open, and the card held open while any is or a gesture goes on.
  const [menus, setMenus] = useState<ReadonlySet<string>>(() => new Set());
  const onMenu = useCallback((id: string, open: boolean) => {
    setMenus((before) => {
      if (before.has(id) === open) return before;
      const after = new Set(before);
      if (open) after.add(id);
      else after.delete(id);
      return after;
    });
  }, []);
  const onHold = card?.onHold;
  const held = busy || menus.size > 0;
  useEffect(() => onHold?.(held), [onHold, held]);
  useEffect(() => () => onHold?.(false), [onHold]);

  // In the card, Enter on the list goes to the slide on stage and lets the card close.
  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!onPicked || event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.target !== event.currentTarget) return;
    event.preventDefault();
    event.stopPropagation();
    onPicked();
  };

  useLayoutEffect(() => {
    const measure = (): void => setLimit(widthLimit(bottom));
    window.addEventListener('resize', measure);
    measure();
    return () => window.removeEventListener('resize', measure);
  }, [bottom, SLIDE_HEIGHT, SLIDE_WIDTH]);

  useLayoutEffect(() => {
    if (!drag && current) scroller.current?.querySelector<HTMLElement>(`[data-slide-id="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [width, current, bottom, drag]);

  // Beside the stage every slide keeps a 4px gap above it, lit while a drag
  // would drop there; the gap after the last slide only exists during a drag.
  // The strip at the bottom draws a line in its wide gaps instead.
  const line = (gap: number): ReactNode => {
    const lit = drag !== null && dropGap === gap;
    if (bottom) return lit ? <div className="-ml-1 mr-0.5 w-0.5 shrink-0 self-stretch rounded bg-chrome-accent" aria-hidden /> : null;
    if (gap === order.length && !drag) return null;
    return <div data-drop-gap="" className={cn('h-1 w-full shrink-0 rounded-sm', gap === order.length && '-mb-1', lit && 'bg-chrome-accent')} aria-hidden />;
  };

  const list = (
    <div
      ref={scroller}
      role="listbox"
      aria-multiselectable
      data-open-artifacts-thumbs
      onPointerDownCapture={sweep}
      aria-label={uiText('Slide thumbnails')}
      aria-orientation={bottom ? 'horizontal' : 'vertical'}
      // In the card the list takes the focus (the edge lines' keyboard path lands on it); its keys are the rail's.
      tabIndex={card ? 0 : undefined}
      onFocus={card ? () => setClipboardRegion('slides') : undefined}
      onKeyDown={card ? onListKeyDown : undefined}
      className={cn('flex min-h-0 items-end py-2 outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        bottom ? 'gap-8 overflow-x-auto pl-9 pr-4' : 'flex-1 flex-col overflow-y-auto px-3')}
    >
      {order.map((id, index) => (
        <div key={id} className={cn('flex shrink-0 items-end', !bottom && 'flex-col')}>
          {line(index)}
          <RailThumb id={id} index={index} comments={counts.get(id) ?? 0} peers={peers.get(id)} dragging={dragging.has(id)} onPointerDown={onPointerDown} onMenu={card ? onMenu : undefined} />
        </div>
      ))}
      {line(order.length)}
      <RailPlanned first={order.length} column={!bottom} />
    </div>
  );

  if (card) {
    return (
      <div data-rail-card="" className="relative flex min-h-0 flex-col" style={{ '--slide-thumb-width': `${width}px` } as CSSProperties}>
        {list}
      </div>
    );
  }

  return (
    <aside
      data-rail-position={bottom ? 'bottom' : 'side'}
      className={cn('relative flex shrink-0 flex-col border-chrome-sep bg-chrome text-chrome-fg', bottom ? 'border-t' : 'h-full border-r')}
      style={{ width: bottom ? undefined : width + SIDE_ROOM, '--slide-thumb-width': `${width}px` } as CSSProperties}
      aria-label={uiText('Slides')}
    >
      {bottom ? null : <RailHeader />}
      {list}
      <div
        role="separator"
        aria-label={uiText('Resize slide thumbnails')}
        aria-orientation={bottom ? 'horizontal' : 'vertical'}
        aria-valuemin={SMALLEST}
        aria-valuemax={limit}
        aria-valuenow={width}
        aria-valuetext={uiFormat`${width} pixels wide`}
        title={uiText('Drag to resize thumbnails. Double-click to reset.')}
        className={cn('absolute z-10 touch-none select-none outline-none hover:bg-chrome-accent/30 focus-visible:bg-chrome-accent/60',
          bottom ? 'inset-x-0 -top-1 h-2 cursor-row-resize' : 'inset-y-0 -right-1 w-2 cursor-col-resize')}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const step = e.shiftKey ? 32 : 8;
          switch (e.key) {
            case 'ArrowUp': case 'ArrowRight': save(width + step); break;
            case 'ArrowDown': case 'ArrowLeft': save(width - step); break;
            case 'Home': save(SMALLEST); break;
            case 'End': save(limit); break;
            case 'Enter': save(DEFAULT_WIDTH); break;
            default: return;
          }
          e.preventDefault();
          e.stopPropagation();
        }}
        onDoubleClick={() => save(DEFAULT_WIDTH)}
        onPointerDown={(e) => {
          if (e.button || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = { start: coordinate(e), width };
        }}
        onPointerMove={(e) => {
          if (e.isPrimary && press.current) setPreview(clamp(press.current.width + coordinate(e) - press.current.start));
        }}
        onPointerUp={(e) => {
          if (!e.isPrimary || !press.current) return;
          save(press.current.width + coordinate(e) - press.current.start);
          press.current = null;
          setPreview(null);
        }}
        onLostPointerCapture={() => { press.current = null; setPreview(null); }}
      />
    </aside>
  );
}
