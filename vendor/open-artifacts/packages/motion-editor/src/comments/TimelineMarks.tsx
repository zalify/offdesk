import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { COMMENT_TARGET } from '@openartifactsai/editor-kit/react';
import { partIndexAt } from '../layers/stretch.ts';
import { selectParts, useFilm } from '../stores/film.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { timelineMark, type TimelineMark } from './anchor-place.ts';
import { filmComments, useComments } from './comments.ts';
import { groupMarks, hiddenCount, nextPage, type MarkGroup } from './mark-groups.ts';
import * as words from './words.ts';
import { useVersions } from '../versions/store.ts';
import { shownInView } from './view.ts';

/** Moments closer than this many pixels on the ruler are gathered. */
const CROWD_PX = 10;

/** The ruler's width in pixels, as it changes; measured from when the marks' box is put on the page. */
function useRulerWidth(): [(node: HTMLSpanElement | null) => void, number] {
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (node === null) return;
    const observer = new ResizeObserver(() => setWidth(node.getBoundingClientRect().width));
    observer.observe(node);
    setWidth(node.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width];
}

const NO_MARKS: readonly TimelineMark[] = [];

/** The marks shown for a film of `total` seconds, in time order (none while comments are not available). */
export function useShownMarks(total: number): readonly TimelineMark[] {
  const available = useComments((s) => s.available);
  const threads = useComments((s) => s.threads);
  const showResolved = useComments((s) => s.showResolved);
  const clock = useFilm((s) => s.clock);
  const view = useVersions((s) => s.view);
  return useMemo(() => {
    if (!available) return NO_MARKS;
    return threads
      .filter((thread) => (showResolved || thread.status === 'open') && shownInView(filmComments.anchorOf(thread), view))
      .map((thread) => timelineMark(thread.id, filmComments.anchorOf(thread), clock, total))
      .filter((mark): mark is TimelineMark => mark !== null)
      .sort((a, b) => a.from - b.from);
  }, [available, threads, showResolved, clock, total, view]);
}

/** Shows the thread a mark stands for. */
export function showMarked(id: string): void {
  const thread = useComments.getState().threads.find((t) => t.id === id);
  if (thread !== undefined) filmComments.show(thread);
}

/** What a mark's button says: the thread's number, its moment (and scene) or stretch, and whether it is resolved. */
export function useMarkLabel(total: number, ordered: readonly TimelineMark[]): (mark: TimelineMark) => string {
  const threads = useComments((s) => s.threads);
  const parts = useFilm(selectParts);
  return (mark) => {
    const thread = threads.find((t) => t.id === mark.id);
    // The thread's own number, as its pin and the list show it.
    const number = thread?.n ?? ordered.indexOf(mark) + 1;
    const resolved = thread?.status === 'resolved';
    const at = mark.from * total;
    if (mark.to !== null) return words.commentOnStretch(number, formatPlaybackTime(at), formatPlaybackTime(mark.to * total), resolved);
    const part = partIndexAt(parts, at);
    const anchor = thread === undefined ? null : filmComments.anchorOf(thread);
    // Marks drawn with the annotation tools, or with the pen this page had before them (kept in the anchor).
    const drawn = (thread !== undefined && filmComments.annotate?.annotationOf(thread) != null) || (anchor !== null && anchor.kind === 'point' && anchor.ink !== undefined);
    return words.commentNumberAt(number, formatPlaybackTime(at), part >= 0 ? (parts[part]?.label ?? '') : '', resolved, drawn);
  };
}

/**
 * The comments on the filmstrip's ruler: a dot at each thread's start, whose times step aside for them; a press shows
 * the thread. Without the filmstrip they are pins over the scene cards (`CommentLane.tsx`).
 */
export function TimelineMarks({ total }: { total: number }): ReactElement | null {
  const active = useComments((s) => s.active);
  const ordered = useShownMarks(total);
  const label = useMarkLabel(total, ordered);
  const [ref, width] = useRulerWidth();
  const [pages, setPages] = useState<ReadonlyMap<string, number>>(new Map());
  const groups = useMemo(
    () => groupMarks(ordered.map((mark) => ({ id: mark.id, x: mark.from * width, range: mark.to !== null })), CROWD_PX, pages),
    [ordered, width, pages],
  );
  if (ordered.length === 0) return null;
  const turn = (group: MarkGroup, page: number): void => setPages((known) => new Map(known).set(group.key, page));
  return (
    <span ref={ref} className="pointer-events-none absolute inset-x-0 top-0 h-5" data-video-comment-marks="ruler">
      {groups.map((group) => {
        const hidden = hiddenCount(group);
        const last = ordered.find((mark) => mark.id === group.shown[group.shown.length - 1]);
        const near = formatPlaybackTime((ordered.find((mark) => mark.id === group.key)?.from ?? 0) * total);
        return (
          <span key={group.key} className="contents">
            {group.shown.map((id) => {
              const mark = ordered.find((each) => each.id === id);
              if (mark === undefined) return null;
              return (
                <button
                  key={mark.id}
                  type="button"
                  aria-label={label(mark)}
                  data-active={mark.id === active ? '' : undefined}
                  className="pointer-events-auto absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-80 hover:opacity-100 data-[active]:opacity-100"
                  style={{ backgroundColor: COMMENT_TARGET, left: `${mark.from * 100}%` }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => showMarked(mark.id)}
                />
              );
            })}
            {hidden > 0 && last !== undefined ? (
              <button
                type="button"
                aria-label={group.page === group.pages - 1 ? words.firstCommentsNear(near) : words.moreCommentsNear(hidden, near)}
                className="pointer-events-auto absolute top-0.5 ml-2 h-4 rounded-full px-1 text-[10px] leading-4 font-medium text-white tabular-nums"
                style={{ backgroundColor: COMMENT_TARGET, left: `${last.from * 100}%` }}
                data-video-comment-more=""
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => turn(group, nextPage(group))}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && group.page !== 0) {
                    event.stopPropagation();
                    turn(group, 0);
                  }
                }}
              >
                {words.plusCount(hidden)}
              </button>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}
