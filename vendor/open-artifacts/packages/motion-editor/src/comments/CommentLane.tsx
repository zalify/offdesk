/**
 * The room above the scene cards: a row of pins, one for each open thread, over the marks that tie them to the film: a
 * stem down to the cards at a moment, a bar along a stretch (its pin at the middle). Pins that crowd are gathered
 * behind a "+N" button (`pin-layout.ts`). A resolved thread, when shown, keeps a small ring and no pin.
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { X } from 'lucide-react';
import { pinTooltip, threadAuthor } from '@openartifactsai/editor-kit';
import { ThreadFace } from '@openartifactsai/editor-kit/react';
import { cn } from '@openartifactsai/ui';
import { useWorking } from '../stores/working.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import type { TimelineMark } from './anchor-place.ts';
import { useComments } from './comments.ts';
import { layoutPins, pageAfter, type OpenPins, type PinGroup, type PinRow, type PinSpot } from './pin-layout.ts';
import { showMarked, useMarkLabel, useShownMarks } from './TimelineMarks.tsx';
import * as words from './words.ts';

const PIN_PX = 36;
/** Pins of one group overlap by this much. */
const OVERLAP_PX = 6;
const MORE_PX = 28;
const MORE_GAP_PX = 4;
/** A pin stands just right of its stem. */
const LEAN_PX = 2;
/** How tall the row of pins is, and the room for stems between it and the cards. */
export const PIN_ROW_PX = 36;
export const STEM_ROOM_PX = 10;
/** A stem reaches this far over its card's edge. */
const STEM_REACH_PX = 3;

/** The middle of what a comment is on, as a share of the film. */
const middle = (mark: TimelineMark): number => (mark.to === null ? mark.from : (mark.from + mark.to) / 2);

/** The marks shown, and how tall the row of pins over them is: none while no thread shown is open. */
export function useCommentLane(total: number): { marks: readonly TimelineMark[]; open: readonly TimelineMark[]; pinRow: number } {
  const marks = useShownMarks(total);
  const threads = useComments((s) => s.threads);
  const open = useMemo(() => {
    const resolved = new Set(threads.filter((thread) => thread.status === 'resolved').map((thread) => thread.id));
    return marks.filter((mark) => !resolved.has(mark.id));
  }, [marks, threads]);
  return { marks, open, pinRow: open.length > 0 ? PIN_ROW_PX : 0 };
}

/** `height`: the whole room above the cards, the row of pins at its top. */
export function CommentLane({ total, width, height, lane }: { total: number; width: number; height: number; lane: ReturnType<typeof useCommentLane> }): ReactElement | null {
  const { marks, open, pinRow } = lane;
  const active = useComments((s) => s.active);
  const label = useMarkLabel(total, marks);
  const [opened, setOpened] = useState<OpenPins | null>(null);
  const row: PinRow = useMemo(() => ({ width, pin: PIN_PX, step: PIN_PX - OVERLAP_PX, button: MORE_PX + MORE_GAP_PX }), [width]);
  const spots: PinSpot[] = useMemo(() => open.map((mark) => ({ id: mark.id, x: middle(mark) * width + LEAN_PX })), [open, width]);
  const groups = useMemo(() => layoutPins(spots, row, opened), [spots, row, opened]);
  // A group whose comments went, or whose comment was opened, closes.
  if (opened !== null && groups[0]?.open !== true) setOpened(null);
  useEffect(() => setOpened(null), [active]);
  const isOpen = opened !== null;
  useEffect(() => {
    if (!isOpen) return;
    const press = (event: PointerEvent): void => {
      if (!(event.target instanceof Element) || event.target.closest('[data-comment-lane]') === null) setOpened(null);
    };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, [isOpen]);
  if (marks.length === 0) return null;
  const byId = new Map(open.map((mark) => [mark.id, mark]));
  const resolved = marks.filter((mark) => !byId.has(mark.id));
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-[9]" style={{ height }} data-comment-lane="">
      {marks.map((mark) => (
        <Tie key={mark.id} mark={mark} width={width} top={pinRow} height={height - pinRow} active={mark.id === active} resolved={!byId.has(mark.id)} />
      ))}
      {groups.map((group) => (
        <span key={group.key} className="contents">
          {group.more === null ? null : (
            <MoreButton group={group} near={formatPlaybackTime((byId.get(group.key)?.from ?? 0) * total)} onPress={() => setOpened(pageAfter(spots, row, group, opened))} onClose={() => setOpened(null)} />
          )}
          {group.pins.map(({ id, left }) => {
            const mark = byId.get(id);
            return mark === undefined ? null : <LanePin key={id} id={id} left={left} label={label(mark)} active={id === active} />;
          })}
        </span>
      ))}
      {resolved.map((mark) => (
        <button
          key={mark.id}
          type="button"
          data-resolved-mark={mark.id}
          aria-label={label(mark)}
          title={label(mark)}
          aria-expanded={mark.id === active}
          className="pointer-events-auto absolute flex size-4 -translate-x-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent"
          style={{ left: middle(mark) * width, top: pinRow - 3 }}
          onClick={() => showMarked(mark.id)}
        >
          <span aria-hidden="true" className={cn('size-[7px] rounded-full border-[1.5px] bg-chrome', mark.id === active ? 'border-chrome-accent' : 'border-chrome-muted')} />
        </button>
      ))}
    </div>
  );
}

/** What ties a comment to the film: a stem at its moment, or a bar along its stretch. For the pointer; its pin speaks. */
function Tie({ mark, width, top, height, active, resolved }: { mark: TimelineMark; width: number; top: number; height: number; active: boolean; resolved: boolean }): ReactElement | null {
  const show = (): void => showMarked(mark.id);
  if (mark.to !== null) {
    return (
      <span
        aria-hidden="true"
        data-comment-bar={mark.id}
        className={cn('pointer-events-auto absolute h-1 cursor-pointer rounded-full', active ? 'bg-chrome-accent/70 shadow-[0_0_0_1.5px_var(--vid-played)]' : 'bg-chrome-accent/45 shadow-[inset_0_0_0_1px_var(--vid-played)]', resolved && 'opacity-50')}
        style={{ left: mark.from * width, width: Math.max(4, (mark.to - mark.from) * width), top: top + 3 }}
        onClick={show}
      />
    );
  }
  if (resolved) return null;
  return (
    <span
      aria-hidden="true"
      data-comment-stem={mark.id}
      className="pointer-events-auto absolute flex w-4 -translate-x-1/2 cursor-pointer justify-center"
      style={{ left: mark.from * width, top, height: height + STEM_REACH_PX }}
      onClick={show}
    >
      <span className={cn('h-full rounded-full bg-chrome-accent', active ? 'w-[5px]' : 'w-[3px]')} />
    </span>
  );
}

function LanePin({ id, left, label, active }: { id: string; left: number; label: string; active: boolean }): ReactElement | null {
  const thread = useComments((s) => s.threads.find((each) => each.id === id));
  const agent = useWorking((s) => s.name);
  if (thread === undefined) return null;
  const author = threadAuthor(thread);
  return (
    <button
      type="button"
      data-timeline-pin={id}
      aria-label={label}
      aria-expanded={active}
      title={pinTooltip(thread, author.agent ? agent : author.name)}
      className={cn(
        'pointer-events-auto absolute top-0 cursor-pointer rounded-full rounded-bl-none outline-none hover:z-[1] focus-visible:z-[1] focus-visible:shadow-[0_0_0_2px_var(--vid-card),0_0_0_4px_var(--vid-played)]',
        active && 'z-[1] shadow-[0_0_0_2px_var(--vid-card),0_0_0_4px_var(--vid-played)]',
      )}
      style={{ left }}
      onClick={() => showMarked(id)}
    >
      <ThreadFace thread={thread} size={PIN_PX} />
    </button>
  );
}

function MoreButton({ group, near, onPress, onClose }: { group: PinGroup; near: string; onPress: () => void; onClose: () => void }): ReactElement | null {
  if (group.more === null) return null;
  const { end, hidden } = group.more;
  const label = hidden > 0 ? words.moreCommentsNear(hidden, near) : words.firstCommentsNear(near);
  return (
    <button
      type="button"
      data-video-comment-more=""
      aria-label={label}
      aria-expanded={group.open}
      title={label}
      className="pointer-events-auto absolute flex h-7 items-center justify-center rounded-full bg-chrome text-xs font-medium tabular-nums text-chrome-fg shadow-chrome outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-accent"
      style={{ left: end - MORE_GAP_PX - MORE_PX, width: MORE_PX, top: (PIN_PX - MORE_PX) / 2 }}
      onClick={onPress}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !group.open) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      {hidden > 0 ? words.plusCount(hidden) : <X className="size-3.5" aria-hidden="true" />}
    </button>
  );
}
