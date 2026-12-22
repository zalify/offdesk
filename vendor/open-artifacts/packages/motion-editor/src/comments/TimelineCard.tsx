/**
 * The open comment's card, or the one being written, beside its pin over the scene cards: for a comment on a stretch of
 * the film or on one of the timeline's rows. It opens upward from the timeline, so its stretch stays in sight.
 */

import { useCallback, useLayoutEffect, useState, type ReactElement } from 'react';
import { CommentComposer, CommentPopover, CommentsLayer, DraftPin, ThreadCard, type AgentBadge } from '@openartifactsai/editor-kit/react';
import type { PinBox } from '@openartifactsai/editor-kit';
import { selectDuration, useFilm } from '../stores/film.ts';
import { timelineMark, type VideoAnchor } from './anchor-place.ts';
import { filmComments, useComments } from './comments.ts';
import { onTimeline, pinOverCards, useScenesUp } from './timeline-place.ts';

const same = (a: PinBox | null, b: PinBox | null): boolean => a === b || (a !== null && b !== null && a.left === b.left && a.top === b.top);

/** Where the pin of a comment is on the page, followed while the timeline zooms, scrolls and resizes; `null`: no timeline. */
function usePinPlace(id: string | null, anchor: VideoAnchor): PinBox | null {
  const total = useFilm(selectDuration);
  const clock = useFilm((s) => s.clock);
  const find = useCallback((): PinBox | null => {
    const pin = id === null ? null : document.querySelector(`[data-timeline-pin="${CSS.escape(id)}"]`);
    if (pin !== null) {
      const { left, top } = pin.getBoundingClientRect();
      return { left, top, flip: false, up: true };
    }
    const cards = document.querySelector('[data-comment-scenes]')?.getBoundingClientRect();
    const seen = document.querySelector('[data-timeline-window]')?.getBoundingClientRect();
    const mark = timelineMark('', anchor, clock, total);
    if (cards === undefined || seen === undefined || mark === null) return null;
    return pinOverCards(mark.to === null ? mark.from : (mark.from + mark.to) / 2, cards, seen);
  }, [id, anchor, clock, total]);
  const [place, setPlace] = useState<PinBox | null>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const follow = (): void => {
      frame = requestAnimationFrame(follow);
      const next = find();
      setPlace((was) => (same(was, next) ? was : next));
    };
    setPlace(find());
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [find]);
  return place;
}

function useWindowSize(): { width: number; height: number } {
  const read = (): { width: number; height: number } => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useLayoutEffect(() => {
    const changed = (): void => setSize(read());
    window.addEventListener('resize', changed);
    return () => window.removeEventListener('resize', changed);
  }, []);
  return size;
}

const close = (): void => {
  const state = useComments.getState();
  state.setDraft(null);
  state.setActive(null);
};

export function TimelineCard({ agent }: { agent: AgentBadge }): ReactElement | null {
  const up = useScenesUp((s) => s.up);
  const available = useComments((s) => s.available);
  const draft = useComments((s) => s.draft);
  const parked = useComments((s) => s.parked);
  const thread = useComments((s) => (s.active === null ? undefined : s.threads.find((each) => each.id === s.active)));
  if (!up || !available) return null;
  const opened = thread === undefined ? null : filmComments.anchorOf(thread);
  return (
    <CommentsLayer className="pointer-events-none fixed inset-0 z-30" mark="data-comment-layer" onEscape={() => (useComments.getState().draft !== null || useComments.getState().active !== null ? (close(), true) : false)}>
      {draft !== null && onTimeline(draft) ? (
        <Placed id={null} anchor={draft}>
          {(pin, viewport) => (
            <>
              <DraftPin pin={pin} />
              <CommentPopover pin={pin} viewport={viewport} onEscape={close}>
                {() => <CommentComposer comments={filmComments} agent={agent} anchor={draft} />}
              </CommentPopover>
            </>
          )}
        </Placed>
      ) : null}
      {parked !== null && draft === null && onTimeline(parked.anchor) ? (
        <Placed id={null} anchor={parked.anchor}>
          {(pin) => <DraftPin pin={pin} onClick={() => useComments.getState().setDraft(parked.anchor)} />}
        </Placed>
      ) : null}
      {thread !== undefined && opened !== null && onTimeline(opened) ? (
        <Placed key={thread.id} id={thread.id} anchor={opened}>
          {(pin, viewport) => (
            <CommentPopover pin={pin} viewport={viewport} onEscape={close}>
              {(maxHeight) => <ThreadCard comments={filmComments} agent={agent} thread={thread} maxHeight={maxHeight} />}
            </CommentPopover>
          )}
        </Placed>
      ) : null}
    </CommentsLayer>
  );
}

function Placed({ id, anchor, children }: { id: string | null; anchor: VideoAnchor; children: (pin: PinBox, viewport: { width: number; height: number }) => ReactElement }): ReactElement | null {
  const place = usePinPlace(id, anchor);
  const viewport = useWindowSize();
  return place === null ? null : children(place, viewport);
}
