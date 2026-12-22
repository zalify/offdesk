/**
 * The slide rail as edge lines, when the rail itself doesn't show (a narrow
 * window, or View › Slide thumbnails turned off): a short line per slide at
 * the stage's left edge, the current one darker, with Previous slide above
 * and Next slide below. Resting the pointer on the lines, focusing them, or
 * tapping them opens a card holding the rail's thumbnails, where a slide is
 * picked, dragged to another place or right-clicked as in the rail.
 *
 * The lines sit in the band the slide is fitted in, and the stage keeps a
 * gutter for them. When the slide reaches the stage's left edge (zoomed in)
 * they stay invisible until the pointer or the focus comes to them; with a
 * single slide there is nothing to show.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@openartifactsai/ui';
import { Tip } from '@openartifactsai/editor-kit/react';
import { useDeck } from '../state/deck.ts';
import { useOrder } from '../state/outline.ts';
import { useView } from '../state/view.ts';
import { stepSlide } from '../services/commands.ts';
import { setClipboardRegion } from '../services/clipboard.ts';
import { focusStage } from '../lib/focus-landing.ts';
import { EDGE_LINE_LENGTH, EDGE_LINES_GUTTER, EDGE_QUIET_REACH } from '../lib/edge-lines.ts';
import { EdgeLines, type EdgeLineRow, type EdgeLinesHandle } from './EdgeLines.tsx';
import { Rail, RAIL_CARD_WIDTH, type RailInCard } from './Rail.tsx';
import { useStageRoom } from './Stage.tsx';

/** The rail's rows inside the card: each thumbnail's box, the current slide marked. */
function readSlideRows(card: HTMLElement): EdgeLineRow[] {
  return Array.from(card.querySelectorAll<HTMLElement>('[role="option"]'), (option) => ({
    box: (option.querySelector('[data-thumb-box]') ?? option).getBoundingClientRect(),
    length: EDGE_LINE_LENGTH,
    current: option.getAttribute('aria-current') === 'true',
  }));
}

/** The list the rail scrolls in. */
function slideList(card: HTMLElement): HTMLElement | null {
  return card.querySelector<HTMLElement>('[role="listbox"]');
}

/** Opened from the keyboard, the list takes the focus: the arrow keys then move through the slides as in the rail. */
function focusSlideList(card: HTMLElement): void {
  slideList(card)?.focus({ preventScroll: true });
}

/**
 * Whether the slide on stage reaches the stage's left edge, within
 * {@link EDGE_QUIET_REACH}: the lines would sit on it, so they stay quiet.
 * The document is the observer's root, so the band is measured in the
 * editor's own page, framed or not.
 */
function useSlideAtLeftEdge(current: string | null): boolean {
  const [atEdge, setAtEdge] = useState(false);
  const loaded = useDeck((s) => (current ? Boolean(s.slides[current]) : false));
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function') return;
    let observer: IntersectionObserver | undefined;
    const observe = (): void => {
      observer?.disconnect();
      const stage = document.querySelector<HTMLElement>('[data-open-artifacts-stage]');
      const frame = stage?.querySelector('[data-slide-frame]');
      if (!stage || !frame) {
        setAtEdge(false);
        return;
      }
      const left = stage.getBoundingClientRect().left;
      observer = new IntersectionObserver((entries) => setAtEdge(entries.at(-1)?.isIntersecting === true), {
        root: document,
        rootMargin: `0px ${left + EDGE_QUIET_REACH - window.innerWidth}px 0px ${-left}px`,
      });
      observer.observe(frame);
    };
    observe();
    window.addEventListener('resize', observe);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', observe);
    };
  }, [current, loaded]);
  return atEdge;
}

/** Previous slide (above the lines) or Next slide (below). At either end it stays, greyed, as in the top-right card. */
function TurnButton({ delta, end }: { delta: -1 | 1; end: boolean }): ReactNode {
  const back = delta < 0;
  const label = back ? uiText('Previous slide') : uiText('Next slide');
  const tip = end ? (back ? uiText('First slide') : uiText('Last slide')) : label;
  const Icon = back ? ChevronUp : ChevronDown;
  return (
    <Tip label={tip} shortcut={end ? undefined : back ? 'PgUp' : 'PgDn'} side="right">
      <button
        type="button"
        aria-label={label}
        aria-disabled={end || undefined}
        data-edge-turn={back ? 'previous' : 'next'}
        className={cn(
          'flex size-6 items-center justify-center rounded-[6px] text-chrome-fg outline-none transition-colors duration-100',
          'focus-visible:outline-2 focus-visible:outline-chrome-focus',
          end ? 'opacity-40' : 'hover:bg-chrome-hover',
        )}
        onClick={() => {
          if (!end) stepSlide(delta);
        }}
      >
        <Icon className="size-4" strokeWidth={1.75} />
      </button>
    </Tip>
  );
}

/** The card opened or closed: the format strip steps aside, and copy and paste act on the stage again. */
function cardOpened(open: boolean): void {
  if (useView.getState().edgeCardOpen !== open) useView.setState({ edgeCardOpen: open });
  if (!open) setClipboardRegion('stage');
}

/** The edge lines over the stage, with the rail in their card. */
export function SlideEdgeLines(): ReactNode {
  const order = useOrder();
  const current = useView((s) => s.current);
  const room = useStageRoom();
  const atEdge = useSlideAtLeftEdge(current);
  const [held, setHeld] = useState(false);
  const lines = useRef<EdgeLinesHandle>(null);
  const card = useMemo<RailInCard>(() => ({
    onPicked: () => {
      lines.current?.close(false);
      // A slide picked with the pointer leaves the focus nowhere: it goes to the stage, as after Enter.
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) focusStage();
      });
    },
    onHold: setHeld,
  }), []);
  const at = current ? order.indexOf(current) : -1;
  return (
    <div data-slide-edge-lines="" className="pointer-events-none absolute inset-0 z-20">
      <EdgeLines
        ref={lines}
        label={uiText('Slides')}
        place={at < 0 ? undefined : uiFormat`Slide ${at + 1} of ${order.length}`}
        ends={[<TurnButton key="previous" delta={-1} end={at <= 0} />, <TurnButton key="next" delta={1} end={at >= order.length - 1} />]}
        width={RAIL_CARD_WIDTH}
        reach={atEdge ? EDGE_QUIET_REACH : EDGE_LINES_GUTTER}
        read={readSlideRows}
        scroller={slideList}
        hold={held}
        giveWay={order.length < 2}
        quiet={atEdge}
        focusCurrent={focusSlideList}
        focusInstead={focusStage}
        onOpenChange={cardOpened}
        style={{ top: room.top, bottom: room.bottom }}
      >
        <Rail card={card} />
      </EdgeLines>
    </div>
  );
}
