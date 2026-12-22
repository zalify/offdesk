import { isComposingKey } from '@openartifactsai/ui';
import { useCallback, useState, useEffect, useId, useMemo, useRef, type KeyboardEvent, type ReactElement } from 'react';
import {
  AnnotateToolbar,
  CommentCapture,
  CommentPins,
  CommentPopover,
  CommentsLayer,
  ThreadCard,
  type AgentBadge,
} from '@openartifactsai/editor-kit/react';
import { announce, toWorldPoint, type Box, type PinPlace, type Point } from '@openartifactsai/editor-kit';
import type { CommentThread } from '@openartifactsai/runtime';
import { useFilmSize } from '../player/StageView.tsx';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import {
  anchorShowsAt,
  anchorWorldBox,
  closesOffMoment,
  boxAnchorAt,
  filmMomentOf,
  movedPointAnchor,
  pinWorldPoint,
  pointAnchorAt,
  stageCamera,
  type VideoAnchor,
} from './anchor-place.ts';
import { maybeSession } from '../host/session.ts';
import { useLetterKeys } from '../keyboard/letter-keys.ts';
import { centerSpot, describeSpot, spotRect, stepSpot, type Spot } from './spot.ts';
import { commentHere, draftComment, filmComments, toggleRangeMark, useComments, useRangeMark } from './comments.ts';
import { focusFrom, focusLater, stageActionLabel, stageKeyHelp, stretchText } from './stage-focus.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import * as words from './words.ts';
import { InkMarks } from './InkMarks.tsx';
import { onTimeline, useScenesUp } from './timeline-place.ts';
import { inCurrentView, shownInView } from './view.ts';
import { useVersions } from '../versions/store.ts';

const NO_CAMERA = { x: 0, y: 0, zoom: 1 };

export function useAgentBadge(): AgentBadge {
  const available = useWorking((s) => s.available);
  const name = useWorking((s) => s.name);
  const wakesIdle = useWorking((s) => s.wakesIdle);
  const unowned = useWorking((s) => s.unowned);
  return useMemo(() => ({ available, name, wakesIdle, ...(unowned ? { unowned: true } : {}) }), [available, name, wakesIdle, unowned]);
}

/**
 * Over the picture: pins at their moment, the composer, and in comment mode clicks that place comments and the
 * annotation tools (the toolbar at the bottom of the player; the marks drawn on the frame on show).
 */
export function CommentLayer(): ReactElement | null {
  const available = useComments((s) => s.available);
  const on = useComments((s) => s.on);
  const active = useComments((s) => s.active);
  const draft = useComments((s) => s.draft);
  const parked = useComments((s) => s.parked);
  const listOpen = useComments((s) => s.listOpen);
  const threads = useComments((s) => s.threads);
  const box = useUi((s) => s.stageBox);
  const viewport = useUi((s) => s.playerSize);
  const clock = useFilm((s) => s.clock);
  const time = usePlayback((s) => s.time);
  const film = useFilmSize();
  const agent = useAgentBadge();
  const view = useVersions((s) => s.view);
  const scenesUp = useScenesUp((s) => s.up);
  const camera = useMemo(() => (box === null ? NO_CAMERA : stageCamera(box, film)), [box, film]);
  const activeAnchor = useMemo(() => {
    const thread = active === null ? undefined : threads.find((t) => t.id === active);
    return thread === undefined ? null : filmComments.anchorOf(thread);
  }, [active, threads]);
  const place = useCallback(
    (anchor: VideoAnchor): PinPlace | null => {
      const world = pinWorldPoint(anchor, film);
      // A comment on a stretch, or on a row, has its pin and its card by the scene cards (TimelineCard.tsx).
      if (world === null || (scenesUp && onTimeline(anchor))) return null;
      const open =
        anchor === draft || anchor === parked?.anchor || anchor === activeAnchor || (activeAnchor !== null && sameAnchor(anchor, activeAnchor));
      if (!open && (!shownInView(anchor, view) || (anchor.kind !== 'film' && anchor.on))) return null;
      if (anchor.kind !== 'film' && anchor.on) return { world: { x: film.width * 0.5, y: film.height * 0.9 }, state: 'ok' };
      return open || anchorShowsAt(anchor, time, clock) ? { world, state: 'ok' } : null;
    },
    [film, draft, parked, activeAnchor, time, clock, view, scenesUp],
  );
  // An open card goes once the playhead leaves its comment's moment, and its pin with it. Until the playhead has been
  // there it stays: opening a thread goes to its moment, and the playhead gets there a moment later.
  const metActive = useRef<string | null>(null);
  useEffect(() => {
    if (active === null || activeAnchor === null || !closesOffMoment(activeAnchor)) {
      metActive.current = null;
      return;
    }
    if (anchorShowsAt(activeAnchor, time, clock)) {
      metActive.current = active;
      return;
    }
    if (metActive.current !== active) return;
    metActive.current = null;
    const state = useComments.getState();
    // Changes being made to one of its messages keep it open.
    if (state.active === active && !state.editing?.changed) state.setActive(null);
  }, [active, activeAnchor, time, clock]);
  // A comment drawn with the old pen shows its drawing, not its box.
  const highlight = useCallback(
    (anchor: VideoAnchor): Box | null => (anchor.kind === 'point' && anchor.ink !== undefined ? null : anchorWorldBox(anchor, film)),
    [film],
  );
  const anchorAt = useCallback(
    (world: Point): VideoAnchor => inCurrentView(pointAnchorAt(world, film, filmMomentOf(clock, usePlayback.getState().time))),
    [film, clock],
  );
  const areaAnchor = useCallback(
    (a: Point, b: Point): VideoAnchor => inCurrentView(boxAnchorAt(a, b, film, filmMomentOf(clock, usePlayback.getState().time))),
    [film, clock],
  );
  const move = useCallback(
    (id: string, screen: Point): void => {
      const thread = useComments.getState().threads.find((t) => t.id === id);
      if (thread === undefined) return;
      const moved = movedPointAnchor(filmComments.anchorOf(thread), toWorldPoint(camera, screen), film);
      // Checked: a thread someone else moved, resolved or removed first stays where they left it.
      if (moved !== null) void filmComments.move(id, moved, { checked: true });
    },
    [camera, film],
  );
  const surface = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const playing = usePlayback((s) => s.playing);
  const from = useRangeMark((s) => s.from);
  const fullscreen = useUi((s) => s.fullscreen);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [keyed, setKeyed] = useState(false);
  const rect = spot ? spotRect(spot) : null;
  useEffect(() => {
    if (playing || !on || draft || active || from !== null) setSpot(null);
  }, [on, playing, draft, active, from]);
  const wasOn = useRef(on);
  useEffect(() => {
    const turnedOn = on && !wasOn.current;
    wasOn.current = on;
    if (!turnedOn) return;
    const leaving = focusFrom(document);
    if (leaving === undefined) return;
    return focusLater(
      () => surface.current,
      () => useComments.getState().on,
      leaving,
    );
  }, [on]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (on && event.target === event.currentTarget) setKeyed(true);
    if (!on || event.target !== event.currentTarget || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (isComposingKey(event.nativeEvent) || active || draft) return;
    const key = event.key;
    if (
      !playing &&
      !event.shiftKey &&
      ((key.toLowerCase() === 'p' && useLetterKeys.getState().on) || (key === 'Escape' && spot && !fullscreen))
    ) {
      event.preventDefault();
      if (event.repeat) return;
      useRangeMark.setState({ from: null });
      setSpot(spot ? null : centerSpot);
      announce(spot ? words.BACK_TO_WHOLE_PICTURE : describeSpot(centerSpot));
      return;
    }
    if (spot && rect) {
      const next = stepSpot(spot, key, event.shiftKey);
      if (next) {
        event.preventDefault();
        setSpot(next);
        announce(describeSpot(next));
        return;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        if (event.repeat) return;
        const a = { x: rect.x * film.width, y: rect.y * film.height };
        const b = { x: (rect.x + rect.w) * film.width, y: (rect.y + rect.h) * film.height };
        draftComment(boxAnchorAt(a, b, film, filmMomentOf(clock, time)));
        return;
      }
    }
    const marks = !playing && ((event.key.toLowerCase() === 'r' && !event.shiftKey) || (event.key === 'Enter' && event.shiftKey));
    if (!marks && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (event.repeat) return;
    if (marks) toggleRangeMark();
    else commentHere();
  };
  if (!available || box === null) return null;
  const found = active === null ? undefined : threads.find((t) => t.id === active);
  // One on the whole animation opens by the list (`AllComments`).
  const unplaced =
    found !== undefined && !filmComments.isWhole(found) && pinWorldPoint(filmComments.anchorOf(found), film) === null && !listOpen
      ? found
      : undefined;
  const close = (): void => {
    const state = useComments.getState();
    state.setDraft(null);
    state.setActive(null);
  };
  const tools = on && filmComments.annotate !== undefined && filmComments.canComment();
  return (
    <>
      {/* Out of comment mode only the pins and an open thread take presses: the rest reach the words and the picture. */}
      <div
        ref={surface}
        className="absolute inset-0 z-[5] focus-visible:outline-none"
        style={on ? undefined : { pointerEvents: 'none' }}
        data-uncommentable=""
        data-comment-surface=""
        onPointerDownCapture={() => {
          setSpot(null);
          setKeyed(false);
        }}
        {...(on
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': rect ? (rect.w ? words.commentOnAreaAt(formatPlaybackTime(time)) : words.commentOnSpotAt(formatPlaybackTime(time))) : stageActionLabel(time, playing, from),
              'aria-describedby': helpId,
            }
          : {})}
        onKeyDown={onKeyDown}
        onFocus={(event) => setKeyed(event.target === event.currentTarget && event.currentTarget.matches(':focus-visible'))}
        onBlur={() => setKeyed(false)}
      >
        {on ? (
          <span id={helpId} className="sr-only">
            {spot ? (fullscreen ? words.SPOT_HELP_NO_ESCAPE : words.SPOT_HELP) : stageKeyHelp(playing, from !== null, !fullscreen)}
          </span>
        ) : null}
        {on && keyed ? <KeyChip spot={rect} playing={playing} from={from} time={time} fullscreen={fullscreen} /> : null}
        {rect && (
          <div
            aria-hidden="true"
            data-comment-spot=""
            className="pointer-events-none absolute z-[3] border-2 border-chrome-accent bg-chrome-accent/20 shadow-[0_0_0_1px_white]"
            style={{
              left: box.left + box.width * rect.x,
              top: box.top + box.height * rect.y,
              width: rect.w ? box.width * rect.w : 14,
              height: rect.h ? box.height * rect.h : 14,
              borderRadius: rect.w ? 3 : 100,
              transform: rect.w ? undefined : 'translate(-50%,-50%)',
            }}
          >
          </div>
        )}
        <InkMarks camera={camera} film={film} place={place} />
        <CommentCapture
          comments={filmComments}
          enabled
          camera={() => camera}
          anchorAt={anchorAt}
          areaAnchor={areaAnchor}
          highlight={highlight}
          revision={time}
        />
        <CommentPins
          comments={filmComments}
          camera={camera}
          viewport={viewport}
          place={place}
          highlight={highlight}
          agent={agent}
          revision={time}
          movable={canMoveThread}
          onMove={move}
          piles={false}
        />
        <RangeMarkNote />
        {unplaced === undefined ? null : (
          <CommentsLayer mark="data-comment-layer" onEscape={() => (close(), true)}>
            <CommentPopover key={unplaced.id} corner={{ x: viewport.width / 2 - 165, y: 48 }} viewport={viewport} onEscape={close}>
              {(maxHeight) => <ThreadCard comments={filmComments} agent={agent} thread={unplaced} maxHeight={maxHeight} />}
            </CommentPopover>
          </CommentsLayer>
        )}
      </div>
      {tools ? <AnnotateToolbar comments={filmComments} fixedPicture className="pointer-events-none absolute inset-x-3 bottom-3 z-[7] flex justify-center" /> : null}
    </>
  );
}

/** An open point comment moves by dragging its pin, for whoever started it or owns the animation (as the host checks). */
function canMoveThread(thread: CommentThread): boolean {
  const first = thread.messages[0];
  if (thread.status !== 'open' || filmComments.anchorOf(thread).kind !== 'point') return false;
  return maybeSession()?.viewer.role === 'owner' || (first !== undefined && filmComments.canEdit(first.author));
}

function sameAnchor(a: VideoAnchor, b: VideoAnchor): boolean {
  return filmComments.adapter.serialize(a) === filmComments.adapter.serialize(b);
}

/** While R has marked a stretch's start: where it starts, and how to comment on it. */
function RangeMarkNote(): ReactElement | null {
  const from = useRangeMark((s) => s.from);
  const on = useComments((s) => s.on);
  if (from === null || !on) return null;
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
      <span className="rounded-md bg-chrome px-2.5 py-1 text-[12px] shadow-chrome">{words.rangeFrom(formatPlaybackTime(from))}</span>
    </div>
  );
}

/** The keys the picture answers to, shown at its top while it has the keyboard's focus in comment mode. */
function KeyChip({ spot, playing, from, time, fullscreen }: { spot: { w: number } | null; playing: boolean; from: number | null; time: number; fullscreen: boolean }): ReactElement {
  const at = formatPlaybackTime(time);
  let lead: string;
  let keys: string[];
  if (from !== null) {
    const stretch = stretchText(from, time);
    lead = stretch !== null ? words.chipOnStretch(stretch) : playing ? words.CHIP_ON_MOMENT : words.chipAt(at);
    keys = [stretch !== null ? words.CHIP_MOVE_END : words.CHIP_GIVE_LENGTH, fullscreen ? words.CHIP_R_AGAIN : words.CHIP_ESC_MOMENT];
  } else if (spot !== null) {
    lead = spot.w ? words.CHIP_ON_AREA : words.CHIP_ON_SPOT;
    keys = [words.CHIP_ARROWS, words.CHIP_SHIFT, fullscreen ? words.CHIP_P_AGAIN : words.CHIP_ESC_WHOLE];
  } else {
    lead = playing ? words.CHIP_ON_MOMENT : words.chipAt(at);
    keys = playing ? [] : [words.CHIP_R_MARKS, words.CHIP_P_PICKS];
  }
  return (
    <div
      aria-hidden="true"
      data-comment-key-chip=""
      className="pointer-events-none absolute left-1/2 top-3 z-[6] w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-md bg-chrome px-2 py-1 text-center text-xs text-chrome-fg shadow-chrome"
    >
      {lead}
      {keys.map((key) => (
        <span key={key} className="text-chrome-muted">
          {' \u00b7 '}
          {key}
        </span>
      ))}
    </div>
  );
}
