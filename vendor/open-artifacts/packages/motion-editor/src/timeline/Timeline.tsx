import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type RefObject } from 'react';
import { playSeconds } from '@openartifactsai/motion-core';
import { announce } from '@openartifactsai/editor-kit';
import { Tooltip, cn } from '@openartifactsai/ui';
import { pause, play, seekTo } from '../engine/actions.ts';
import { selectChapters, selectDuration, selectFps, selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { formatPlaybackTime, spokenPosition } from '../transport/time-format.ts';
import { KeyLane, useKeyTracks } from '../controls/KeyLane.tsx';
import { snapScrub, type KeyMark } from '../controls/key-time.ts';
import { filmComments, useComments, useRangeMark } from '../comments/comments.ts';
import { useScenesUp } from '../comments/timeline-place.ts';
import { showMarked } from '../comments/TimelineMarks.tsx';
import { TrackNotes } from '../comments/TrackNotes.tsx';
import { CommentLane, STEM_ROOM_PX, useCommentLane } from '../comments/CommentLane.tsx';
import { LoopSpanBand } from '../review/LoopSpanBand.tsx';
import { useFoldRoom } from '../recut/Folds.tsx';
import { useTimelineSeams, type LaneContext } from './lanes.ts';
import { pickSpan, pressedOnSurface, useSceneDrag } from './SceneDrag.ts';
import { SceneStrip } from './SceneStrip.tsx';
import { partSpans, scrubTime, spanAt, timeToX, type PartSpan } from './timeline-math.ts';
import { hoverPlace, hoverStillTime } from './scene-names.ts';
import { dropOffer, offerStretch, useStretch } from './stretch.ts';
import { draggedStretch, sameMoment, stretchBetween, stretchUnder, worthOffering, type Stretch } from './stretch-math.ts';
import { StretchBar, StretchOffer, stretchTimes } from './StretchViews.tsx';
import { useStill } from './use-still.ts';
import { Ruler } from './Ruler.tsx';
import { CARD_NAME_PX, DRAG_SLOP, STRIP_MIN_PX, clampStripHeight, heightAfterClick, heightAfterKey, setStripHeight, stripDefault, stripMost, useLowStrip, useShownStripHeight, useWindowHeight } from './strip-height.ts';
import { OPEN_POPUP } from '../layers/press-away.ts';
import { useFilmStrip } from './strip-fit.ts';
import { useTimelineGestures, useTimelinePinches } from './gestures.ts';
import { ScenePresence, WaitingBars, WaitingTrack } from '../presence/Presence.tsx';
import { Overview } from './Overview.tsx';
import { keepView, revealed, useTimelineView } from './view.ts';
import * as words from './words.ts';

const PREVIEW_WIDTH = 160;
/** The timeline's side padding (px-3, both sides): the strip is this much narrower than the timeline. */
const SIDE_PADDING = 24;

function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = (): void => setWidth(Math.max(0, element.clientWidth - SIDE_PADDING));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** The window follows the playhead while the film plays, a window's width at a time. */
function useFollowPlayhead(total: number): void {
  useEffect(
    () =>
      usePlayback.subscribe((state, previous) => {
        if (!state.playing || state.time === previous.time) return;
        const { zoom, offset, set } = useTimelineView.getState();
        if (zoom <= 1) return;
        const view = keepView({ zoom, offset }, total);
        const next = revealed(view, total, state.time, state.time);
        if (next !== view) set(keepView({ zoom, offset: state.time }, total));
      }),
    [total],
  );
}

/**
 * The timeline's top edge in film mode: drag it, click it to step the height, or use the arrow and page keys on it;
 * Home and End go to the least and most, Enter back to the default.
 */
/** How far sideways a press on the handle may travel and still be a click, in pixels. */
const CLICK_SLOP = 8;

function HeightHandle(): ReactElement {
  const height = useShownStripHeight();
  const low = useLowStrip();
  const most = stripMost(useWindowHeight());
  const drag = useRef<{ x: number; y: number; height: number; moved: boolean; closing: boolean } | null>(null);
  const clicked = useRef(false);
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = heightAfterKey(height, event.key, most);
    if (next === null) return;
    event.preventDefault();
    setStripHeight(next === 'default' ? null : next);
  };
  const grab = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    clicked.current = false;
    // A press that closes an open menu or dialog is not a click on the handle.
    drag.current = { x: event.clientX, y: event.clientY, height, moved: false, closing: document.querySelector(OPEN_POPUP) !== null };
  };
  // A press only becomes a drag once the pointer has gone a few pixels, so a click on the edge changes nothing.
  const pull = (y: number): void => {
    const start = drag.current;
    if (start === null) return;
    const rise = start.y - y;
    if (start.moved || Math.abs(rise) >= DRAG_SLOP) {
      start.moved = true;
      setStripHeight(clampStripHeight(start.height + rise, most));
    }
  };
  const release = (x: number): void => {
    const start = drag.current;
    drag.current = null;
    clicked.current = start !== null && !start.moved && !start.closing && Math.abs(x - start.x) <= CLICK_SLOP;
  };
  const step = (): void => {
    if (!clicked.current || most <= STRIP_MIN_PX) return;
    clicked.current = false;
    const base = stripDefault(low);
    const next = heightAfterClick(height, base, most);
    setStripHeight(next === base ? null : next);
    announce(words.scenesHigh(next + CARD_NAME_PX));
  };
  return (
    <Tooltip label={words.HEIGHT_HANDLE_TIP} side="top">
    <div
      role="separator"
      tabIndex={0}
      aria-label={words.TIMELINE_HEIGHT}
      aria-orientation="horizontal"
      aria-valuemin={STRIP_MIN_PX}
      aria-valuemax={most}
      aria-valuenow={height}
      aria-valuetext={words.stripHeightText(height)}
      className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none outline-none focus-visible:bg-chrome-accent/40 hover:bg-chrome-line"
      data-timeline-height=""
      onKeyDown={keys}
      onPointerDown={(event) => {
        if (event.button === 0) grab(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pull(event.clientY);
      }}
      onPointerUp={(event) => release(event.clientX)}
      onPointerCancel={() => (drag.current = null)}
      onClick={step}
    />
    </Tooltip>
  );
}

/**
 * Under the player: the scene cards, which are the playhead's track, with the comment pins above them and the rows
 * under them, all in one window that zooms and scrolls together (see {@link LaneContext}).
 */
export function Timeline(): ReactElement | null {
  const total = useFilm(selectDuration);
  const fps = useFilm(selectFps);
  const parts = useFilm(selectParts);
  const tracks = useKeyTracks();
  const lanes = useTimelineSeams((s) => s.lanes);
  const zoom = useTimelineView((s) => s.zoom);
  const offset = useTimelineView((s) => s.offset);
  const [ref, viewWidth] = useWidth();
  const windowRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const view = keepView({ zoom, offset }, total);
  const width = viewWidth * view.zoom;
  const spans = useMemo(() => partSpans(parts, total, width, true), [parts, total, width]);
  const context: LaneContext = useMemo(
    () => ({ total, width, spans, pxPerSecond: total > 0 ? width / total : 0, offset: view.offset, seen: total / view.zoom }),
    [total, width, spans, view.offset, view.zoom],
  );
  useFollowPlayhead(total);
  useTimelinePinches(ref, total, windowRef);
  // The rows only mount after the first width measurement.
  useTimelineGestures(windowRef, railRef, viewWidth > 0 ? total : 0);
  const strip = useFilmStrip();
  const shift = total > 0 ? (view.offset / total) * width : 0;
  return (
    <div ref={ref} role="group" aria-label={words.TIMELINE} className="relative flex shrink-0 flex-col px-3 pt-1 pb-3" data-video-timeline="">
      {strip ? <HeightHandle /> : null}
      {total > 0 && viewWidth > 0 ? <Overview total={total} /> : null}
      {total === 0 && strip && viewWidth > 0 ? <BlankColumns width={viewWidth} /> : null}
      {total === 0 && !strip && viewWidth > 0 ? <WaitingTrack width={viewWidth} /> : null}
      {total > 0 && viewWidth > 0 ? (
        <div className="relative">
        {/* Cut a little outside the window, so the playhead, stems and focus rings at its very ends show whole. */}
        <div className="-mx-2 overflow-x-clip px-2">
        <div ref={windowRef} data-timeline-window="">
          <div className="relative flex flex-col gap-1.5" data-timeline-rows="" style={{ width: `${view.zoom * 100}%`, transform: `translateX(${-shift}px)` }}>
            {strip ? <Ruler total={total} width={width} /> : null}
            <ScenesTrack keys={tracks.rows} context={context} fps={fps} rail={railRef} pins={!strip} />
            {tracks.rows.length ? <KeyLane tracks={tracks} context={context} rail={railRef} /> : null}
            {lanes.map((lane) => (
              <div key={lane.id} className="relative" style={{ height: lane.height }} data-timeline-lane={lane.id}>
                {lane.render(context)}
              </div>
            ))}
            <TrackNotes total={total} />
          </div>
        </div>
        </div>
        <HoverPreview total={total} width={width} seen={viewWidth} shift={shift} spans={spans} />
        <StretchOffer x={(t) => timeToX(t, total, width) - shift} seen={viewWidth} onClose={() => railRef.current?.focus({ preventScroll: true })} />
        </div>
      ) : null}
    </div>
  );
}

/** How tall the empty timeline's tracks are. */
const BLANK_TRACKS_PX = 48;
/** How far apart the empty timeline's time columns are, and what time each further one says. */
const BLANK_COLUMN_REM = 5.5;
const BLANK_COLUMN_SECONDS = 5;

/** A timeline with no film yet: empty columns marked every few seconds. */
function BlankColumns({ width }: { width: number }): ReactElement {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const count = Math.ceil(width / (BLANK_COLUMN_REM * rem)) + 2;
  return (
    <div aria-hidden="true" data-blank-tracks="" className="pointer-events-none relative h-12 overflow-hidden">
      <WaitingBars width={width} height={BLANK_TRACKS_PX} />
      <div className="absolute inset-y-0 left-0 flex whitespace-nowrap tabular-nums">
        {Array.from({ length: count }, (_, index) => (
          <span
            key={index}
            className="h-full shrink-0 border-l border-chrome-line pt-0.5 pl-1.5 text-[10px] text-chrome-muted"
            style={{ width: `${BLANK_COLUMN_REM}rem` }}
          >
            {formatPlaybackTime(index * BLANK_COLUMN_SECONDS)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A press that moves less than this is a click. */
const CLICK_PX = 3;

/** A click on the cards: its moment, where the playhead may rest after it, and the comment it opened. */
interface Click {
  at: number;
  rests: readonly number[];
  opened: string | null;
}

/**
 * The scene cards as the playhead's track: a press on them, or on the line of the playhead, puts the playhead there and
 * drags it; one that does not move also picks its scene, and opens the comment whose stretch is there. For someone who
 * can comment, on a paused film, the drag also selects the stretch it goes over, offered to comment on or loop once the
 * pointer lets go; so do two clicks one after the other. A card that can be moved keeps its own drag, and controls on
 * the cards their presses. Above them is the room for the comment pins and their stems. A film without scene cards has
 * a thin line for a track.
 */
function ScenesTrack({ keys, context, fps, rail, pins }: { keys: KeyMark[][]; context: LaneContext; fps: number; rail: RefObject<HTMLDivElement | null>; pins: boolean }): ReactElement {
  const { total, width, spans } = context;
  const time = usePlayback((s) => s.time);
  const chapters = useFilm(selectChapters);
  const parts = useFilm(selectParts);
  const commenting = useComments((s) => s.on);
  const keyed = useUi((s) => s.playheadKeys);
  const foldRoom = useFoldRoom();
  const comments = useCommentLane(total);
  const scrubbing = useRef<{ resume: boolean; x: number; at: number; moved: boolean; card: boolean; after: Click | null } | null>(null);
  const clicked = useRef<Click | null>(null);
  useLayoutEffect(() => {
    useScenesUp.setState({ up: true });
    return () => useScenesUp.setState({ up: false });
  }, []);
  const timeAt = (event: ReactPointerEvent): number => {
    const rect = rail.current?.getBoundingClientRect();
    if (!rect) return 0;
    const at = scrubTime(event.clientX - rect.left, total, rect.width, fps);
    return event.ctrlKey ? at : snapScrub(keys, at, rect.width / total);
  };
  const down = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || rail.current === null || !pressedOnSurface(event, rail.current)) return;
    const target = event.target as Element;
    if (target.closest('[data-scene-drag]') !== null) return;
    rail.current.setPointerCapture(event.pointerId);
    const { playing, time: rested } = usePlayback.getState();
    const before = clicked.current;
    clicked.current = null;
    const at = timeAt(event);
    // A click before this one starts a stretch, unless the playhead has moved since.
    const after = before !== null && !playing && before.rests.some((t) => sameMoment(t, rested, fps)) ? before : null;
    scrubbing.current = { resume: playing, x: event.clientX, at, moved: false, card: target.closest('[data-scene-button]') !== null, after };
    useUi.setState({ hoverTime: null, playheadKeys: false });
    dropOffer();
    useRangeMark.setState({ from: null });
    pause();
    seekTo(at);
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const held = scrubbing.current;
    if (held !== null) {
      held.moved ||= Math.abs(event.clientX - held.x) >= CLICK_PX;
      const at = timeAt(event);
      seekTo(at);
      const selecting = selects() ? draggedStretch(held.at, at, event.clientX - held.x) : null;
      useStretch.setState({ selecting });
      useUi.setState({ hoverTime: selecting === null ? null : playSeconds(at) });
      return;
    }
    // The moment under the pointer, for the hover preview: none while a button is down (a drag) or outside the cards.
    const over = event.target instanceof Element && event.currentTarget.contains(event.target) && event.buttons === 0 && useSceneDrag.getState().drag === null;
    const t = over ? playSeconds(timeAt(event)) : null;
    if (useUi.getState().hoverTime !== t) useUi.setState({ hoverTime: t });
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const held = scrubbing.current;
    if (held === null) return;
    scrubbing.current = null;
    const { selecting } = useStretch.getState();
    useStretch.setState({ selecting: null });
    useUi.setState({ hoverTime: null });
    const done = event.type === 'pointerup';
    const now = usePlayback.getState().time;
    if (held.card && !held.moved && done) {
      const span = spanAt(spans, now);
      if (span !== null) pickSpan(span);
    }
    if (held.resume) play();
    if (!done) return;
    const worth = (span: Stretch): boolean => selects() && worthOffering(span, width / total, useFilm.getState().clock);
    if (selecting !== null) {
      if (!held.resume && worth(selecting)) offerStretch(selecting, [now]);
      return;
    }
    if (!held.moved) click(now, held);
  };
  /** A press that stayed where it was: the comment there opens, and the stretch since the click before is offered. */
  const click = (now: number, { after, resume }: { after: Click | null; resume: boolean }): void => {
    const { threads, active } = useComments.getState();
    const open = new Set(threads.filter((thread) => thread.status === 'open').map((thread) => thread.id));
    const under = stretchUnder(comments.marks, now / total, active, open);
    const since = after === null ? null : stretchBetween(after.at, now);
    const offer = since !== null && selects() && worthOffering(since, width / total, useFilm.getState().clock) ? since : null;
    const rests = under === null ? [now] : [now, under.from * total];
    // The comment the first click of a pair opened is open already: opening it again would move the playhead off this click.
    const again = under !== null && under.id === after?.opened && under.id === active;
    if (under !== null && !(offer !== null && again)) showMarked(under.id);
    if (offer !== null) offerStretch(offer, rests);
    else if (!resume && selects()) clicked.current = { at: now, rests, opened: under?.id ?? null };
  };
  /** Stretches can be selected here: for someone who can comment. */
  const selects = (): boolean => useComments.getState().available && filmComments.canComment();
  const bare = spans.length === 0;
  const chapter = spanAt(partSpans(parts, total, width), time)?.label ?? chapterAt(chapters, time);
  const paged = chapters.length > 0 ? 'chapter' : parts.length > 1 ? 'scene' : null;
  const pinRow = pins ? comments.pinRow : 0;
  const room = pinRow + STEM_ROOM_PX + foldRoom;
  const x = `${(Math.min(time, total) / total) * 100}%`;
  return (
    <div className="relative" style={{ paddingTop: room }}>
      {pins ? <CommentLane total={total} width={width} height={room} lane={comments} /> : null}
      <LoopSpanBand total={total} top={pinRow + 3} />
      <StretchBar total={total} top={pinRow + 3} />
      {paged !== null ? (
        <span id="video-page-keys" hidden>
          {words.pageKeysHint(paged)}
        </span>
      ) : null}
      <div
        data-comment-scenes=""
        className={cn('relative cursor-pointer touch-none select-none', bare && 'h-5')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => useUi.setState({ hoverTime: null })}
        onMouseDown={(event) => {
          // The track takes the focus of a press that scrubs, not the card under it.
          if (scrubbing.current === null) return;
          event.preventDefault();
          rail.current?.focus({ preventScroll: true });
        }}
      >
        <div
          ref={rail}
          role="slider"
          tabIndex={0}
          aria-label={words.PLAYHEAD}
          aria-valuemin={0}
          aria-valuemax={Math.floor(total)}
          aria-valuenow={Math.floor(time)}
          aria-valuetext={spokenPosition(time, total, chapter)}
          aria-describedby={paged !== null ? 'video-page-keys' : undefined}
          className="absolute inset-0 outline-none"
          onFocus={(event) => useUi.setState({ playheadKeys: scrubbing.current === null && event.currentTarget.matches(':focus-visible') })}
          // A press takes the focus without its ring; a key brings it.
          onKeyDown={() => useUi.setState({ playheadKeys: true })}
          onBlur={() => useUi.setState({ playheadKeys: false })}
        >
          {bare ? <BareTrack chapters={chapters} total={total} played={x} /> : null}
        </div>
        <SceneStrip context={context} />
        <ScenePresence />
        <HoverLine total={total} />
        <div
          aria-hidden="true"
          data-playhead=""
          className={cn(
            'absolute -top-1 -bottom-1 flex w-3 -translate-x-1/2 justify-center',
            // Over the tracks' comment buttons in comment mode, so the playhead can still be dragged.
            commenting ? 'z-[13]' : 'z-[8]',
            keyed && '[&>span]:shadow-[0_0_0_2px_var(--vid-card),0_0_0_4px_var(--vid-played)]',
          )}
          style={{ left: x }}
        >
          <span className="h-full w-0.5 rounded-full bg-[var(--vid-played)]" />
        </div>
      </div>
    </div>
  );
}

/** Where the pointer is on the cards. */
function HoverLine({ total }: { total: number }): ReactElement | null {
  const t = useUi((s) => s.hoverTime);
  if (t === null) return null;
  return <span aria-hidden="true" data-hover-line="" className="pointer-events-none absolute inset-y-0 z-[7] -ml-px w-px bg-chrome-fg/35" style={{ left: `${(Math.min(t, total) / total) * 100}%` }} />;
}

/** The track of a film without scene cards: a thin line, filled as far as it has played, with its chapters. */
function BareTrack({ chapters, total, played }: { chapters: readonly { t: number; label: string }[]; total: number; played: string }): ReactElement {
  return (
    <>
      <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--vid-track)]">
        <div className="h-full rounded-full bg-[var(--vid-played)]" style={{ width: played }} />
      </div>
      {chapters.map((mark) => (
        <span
          key={`${mark.t}:${mark.label}`}
          title={mark.label}
          className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-chrome-muted"
          style={{ left: `${(mark.t / total) * 100}%` }}
        />
      ))}
    </>
  );
}

function chapterAt(chapters: readonly { t: number; label: string }[], time: number): string | null {
  let label: string | null = null;
  for (const mark of chapters) if (mark.t <= time + 1e-6) label = mark.label;
  return label;
}

/**
 * The still and the time under the pointer while it is over the scene cards, with the scene (or
 * chapter) it is in; while a stretch is being selected, the stretch. Out of the way once it is offered. Drawn above
 * the timeline's window, which clips what it holds, within the part in view.
 */
function HoverPreview({ total, width, seen, shift, spans }: { total: number; width: number; seen: number; shift: number; spans: readonly PartSpan[] }): ReactElement | null {
  const t = useUi((s) => s.hoverTime);
  const selecting = useStretch((s) => s.selecting);
  const offered = useStretch((s) => s.offered !== null);
  const chapters = useFilm(selectChapters);
  const filmWidth = useFilm((s) => s.meta?.width ?? 1920);
  const filmHeight = useFilm((s) => s.meta?.height ?? 1080);
  const url = useStill(t === null ? null : hoverStillTime(t), PREVIEW_WIDTH);
  if (t === null || offered) return null;
  const height = Math.round((PREVIEW_WIDTH * filmHeight) / Math.max(1, filmWidth));
  const left = Math.min(Math.max(0, timeToX(t, total, width) - shift - PREVIEW_WIDTH / 2), Math.max(0, seen - PREVIEW_WIDTH));
  const place = hoverPlace(spans, chapters, t);
  return (
    <div aria-hidden="true" data-hover-preview="" className="pointer-events-none absolute bottom-full z-40 mb-1 flex flex-col overflow-hidden rounded-md border border-chrome-line bg-chrome shadow-chrome" style={{ left, width: PREVIEW_WIDTH }}>
      <div className="bg-[var(--vid-track)]" style={{ height }}>
        {url === null ? null : <img src={url} alt="" draggable={false} className="block h-full w-full object-cover" />}
      </div>
      <span className="truncate bg-[var(--vid-tip)] px-1.5 py-0.5 text-center text-[11px] tabular-nums text-[var(--vid-tip-fg)]">
        {selecting !== null ? (
          stretchTimes(selecting)
        ) : (
          <>
            {place === null ? null : <span className="opacity-70">{place} · </span>}
            {formatPlaybackTime(t)}
          </>
        )}
      </span>
    </div>
  );
}
