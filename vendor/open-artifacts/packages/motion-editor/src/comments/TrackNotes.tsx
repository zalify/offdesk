import { builtInName, uiText } from '../i18n/labels.ts';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type PointerEvent } from 'react';
import { makePointCommentAnchor, makeRangeCommentAnchor, playSeconds, trackName } from '@openartifactsai/motion-core';
import { pause, seekTo } from '../engine/actions.ts';
import { usePlayback } from '../stores/playback.ts';
import { useFilm } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { useVersions } from '../versions/store.ts';
import { formatTenthsTime } from '../transport/time-format.ts';
import { timelineMark, filmMomentOf, type VideoAnchor } from './anchor-place.ts';
import { draftComment, filmComments, useComments, useRangeMark } from './comments.ts';
import { shownInView } from './view.ts';
import { useStretch } from '../timeline/stretch.ts';
import { draggedStretch } from '../timeline/stretch-math.ts';

const tracks = [
  '[data-comment-scenes]',
  '[data-caption-lane]',
  '[data-voice-lane]',
  '[data-title-chip]',
  '[data-laid-id]',
  '[data-score-row]',
  '[data-laid-row="clip-sound"]',
].join(',');
interface Row {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
}
interface Pending {
  row: string;
  start: number;
  end: number;
}
function identify(el: HTMLElement) {
  if (el.hasAttribute('data-comment-scenes')) return 'scenes';
  if (el.hasAttribute('data-caption-lane')) return 'captions';
  if (el.hasAttribute('data-voice-lane')) return 'voice';
  if (el.dataset.laidRow === 'clip-sound') return 'clips';
  if (el.dataset.titleChip) return 'title-' + el.dataset.titleChip;
  if (el.dataset.laidId) return (el.closest('[data-laid-row="sound"]') ? 'sound-' : 'laid-') + el.dataset.laidId;
  return el.dataset.scoreRow ?? '';
}
function rowLabel(name: string): string {
  if (name.startsWith('title-')) return uiText('Title') + ' ' + name.slice(6);
  if (name.startsWith('laid-')) return uiText('Objects') + ' ' + name.slice(5);
  if (name.startsWith('sound-')) return uiText('Audio') + ' ' + name.slice(6);
  return name === 'clips' ? uiText('clip audio') : builtInName(trackName(name) ?? name);
}
function measure(root: HTMLElement): Row[] {
  const area = root.getBoundingClientRect();
  const rows: Row[] = [];
  for (const el of root.parentElement?.querySelectorAll<HTMLElement>(tracks) ?? []) {
    const name = identify(el);
    if (!trackName(name)) continue;
    const box = el.getBoundingClientRect();
    const viewport = el.closest('[data-timeline-lane]')?.getBoundingClientRect();
    const top = Math.max(box.top, viewport?.top ?? -Infinity),
      height = Math.min(box.bottom, viewport?.bottom ?? Infinity) - top;
    if (height < 2 || box.width <= 0) continue;
    rows.push({ name, top: top - area.top, left: box.left - area.left, width: box.width, height });
  }
  return rows;
}

export function TrackNotes({ total }: { total: number }): ReactElement | null {
  const available = useComments((s) => s.available);
  const wanted = useComments((s) => s.on || !!s.parked || !!s.draft || s.threads.length > 0);
  return available && wanted ? <Rows total={total} /> : null;
}

function Rows({ total }: { total: number }) {
  const root = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [range, showRange] = useState<Pending | null>(null);
  const paused = useComments((s) => s.parked);
  const draft = useComments((s) => s.draft);
  const threads = useComments((s) => s.threads);
  const resolved = useComments((s) => s.showResolved);
  const on = useComments((s) => s.on);
  const clock = useFilm((s) => s.clock);
  const view = useVersions((s) => s.view);
  const selecting = range === null ? null : draggedStretch(range.start, range.end, ((range.end - range.start) / total) * (root.current?.clientWidth ?? 0));
  const from = selecting?.from, to = selecting?.to;
  useEffect(() => {
    if (from === undefined || to === undefined) return;
    useStretch.setState({ selecting: { from, to } });
    return () => useStretch.setState({ selecting: null });
  }, [from, to]);
  useLayoutEffect(() => {
    const el = root.current,
      parent = el?.parentElement;
    if (!el || !parent) return;
    let scheduled = 0;
    const refresh = () => {
      if (!scheduled)
        scheduled = requestAnimationFrame(() => {
          scheduled = 0;
          const next = measure(el);
          setRows((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
        });
    };
    const resize = new ResizeObserver(refresh);
    resize.observe(el);
    for (const row of parent.querySelectorAll(tracks)) resize.observe(row);
    const mutation = new MutationObserver((ms) => {
      if (ms.some((m) => !el.contains(m.target))) refresh();
    });
    mutation.observe(parent, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'data-title-chip', 'data-laid-id'],
    });
    parent.addEventListener('scroll', refresh, true);
    setRows(measure(el));
    return () => {
      cancelAnimationFrame(scheduled);
      resize.disconnect();
      mutation.disconnect();
      parent.removeEventListener('scroll', refresh, true);
    };
  }, [total, view]);
  const time = (row: Row, x: number) => {
    const box = root.current?.getBoundingClientRect();
    if (!box?.width) return 0;
    const at = Math.min(row.left + row.width, Math.max(row.left, x - box.left));
    return Math.min(total, Math.max(0, (total * at) / box.width));
  };
  const submit = (name: string, start: number, end: number) => {
    if (paused) {
      useComments.getState().setDraft(paused.anchor);
      return;
    }
    pause();
    seekTo(end);
    useRangeMark.setState({ from: null });
    const anchor = makeRangeCommentAnchor(playSeconds(start), playSeconds(end), clock) ?? makePointCommentAnchor(filmMomentOf(clock, end));
    draftComment({ ...anchor, on: name });
  };
  const begin = (event: PointerEvent<HTMLButtonElement>, row: Row) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const at = time(row, event.clientX);
    event.currentTarget.setPointerCapture(event.pointerId);
    pause();
    seekTo(at);
    showRange({ row: row.name, start: useRangeMark.getState().from ?? at, end: at });
  };
  const markers = (row: Row, anchor: VideoAnchor, id: string, action?: () => void) => {
    if (anchor.kind === 'film' || anchor.on !== row.name || !shownInView(anchor, view)) return null;
    const mark = timelineMark(id, anchor, clock, total);
    if (!mark) return null;
    const width = root.current?.clientWidth ?? 0;
    const a = Math.min(row.width, Math.max(0, mark.from * width - row.left));
    const b = mark.to === null ? a : Math.min(row.width, mark.to * width - row.left);
    const label = `${id === 'draft' ? uiText('Return to comment here') : uiText('Comment')} \u00b7 ${rowLabel(row.name)} \u00b7 ${formatTenthsTime(mark.from * total)}`;
    return (
      <button
        type="button"
        key={id}
        data-row-comment={row.name}
        aria-label={label}
        title={label}
        className="pointer-events-auto absolute top-0 z-[2] h-full rounded-sm border-l-2 border-chrome-accent bg-chrome-accent/20 focus-visible:ring-2"
        style={{ left: Math.min(a, Math.max(0, row.width - 10)), width: Math.max(10, b - a) }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={action}
      />
    );
  };
  return (
    <div ref={root} data-row-comments="" className="pointer-events-none absolute inset-0 z-[12]">
      {rows.map((row) => {
        const title = rowLabel(row.name);
        const at = (t: number) => Math.min(row.width, Math.max(0, (t / total) * (root.current?.clientWidth ?? 0) - row.left));
        const draftAnchor = paused?.anchor ?? draft;
        return (
          <div key={row.name} className="absolute" style={{ left: row.left, top: row.top, width: row.width, height: row.height }}>
            {on && (
              <button
                type="button"
                data-comment-track={row.name}
                aria-label={uiText('Comment on {0}', title)}
                className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none rounded hover:bg-chrome-accent/10 focus-visible:ring-2"
                onPointerDown={(e) => begin(e, row)}
                onPointerMove={(e) => {
                  const held = e.currentTarget.hasPointerCapture(e.pointerId);
                  const t = time(row, e.clientX);
                  if (held) {
                    showRange((r) => r && { ...r, end: t });
                    seekTo(t);
                  }
                  // The scenes keep their hover preview under the button.
                  if (row.name === 'scenes') useUi.setState({ hoverTime: playSeconds(t) });
                }}
                onPointerLeave={() => {
                  if (row.name === 'scenes') useUi.setState({ hoverTime: null });
                }}
                onPointerUp={(e) => {
                  if (!range || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  showRange(null);
                  submit(row.name, range.start, time(row, e.clientX));
                }}
                onPointerCancel={() => showRange(null)}
                onLostPointerCapture={() => showRange(null)}
                onClick={(e) => {
                  if (e.detail !== 0) return;
                  const play = usePlayback.getState().time,
                    t = time(row, (root.current?.getBoundingClientRect().left ?? 0) + (play / total) * (root.current?.clientWidth ?? 0));
                  submit(row.name, useRangeMark.getState().from ?? t, t);
                }}
              />
            )}
            {range?.row === row.name && (
              <span
                className="absolute inset-y-0 bg-chrome-accent/30 ring-1 ring-chrome-accent"
                data-row-range=""
                style={{ left: at(Math.min(range.start, range.end)), width: Math.max(2, Math.abs(at(range.start) - at(range.end))) }}
              />
            )}
            {threads.map((thread) =>
              // The scenes' comments have their pins and bars over the cards.
              row.name !== 'scenes' && (resolved || thread.status === 'open')
                ? markers(row, filmComments.anchorOf(thread), thread.id, () => filmComments.show(thread))
                : null,
            )}
            {draftAnchor &&
              markers(row, draftAnchor, 'draft', () => {
                seekTo(timelineMark('draft', draftAnchor, clock, total)!.from * total);
                if (paused) useComments.getState().setDraft(paused.anchor);
                document.querySelector<HTMLElement>('[data-comment-card] :is(textarea,[contenteditable=true])')?.focus();
              })}
          </div>
        );
      })}
    </div>
  );
}
