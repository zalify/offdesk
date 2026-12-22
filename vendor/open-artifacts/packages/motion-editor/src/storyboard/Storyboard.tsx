import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from 'react';
import { cn } from '@openartifactsai/ui';
import type { ClockPart } from '@openartifactsai/motion-core';
import type { SceneState } from '@openartifactsai/motion-stage';
import { readFilmRecords } from '../engine/records.ts';
import { partIndexAt } from '../layers/stretch.ts';
import { sceneWords } from '../reading/aloud.ts';
import { selectParts, selectSceneReports, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useCardRevision, useStill } from '../timeline/use-still.ts';
import { formatSceneSeconds } from '../timeline/timeline-math.ts';
import { closeBoard, focusBoardButton, goToScene, openScene, stillMoment, useBoardShown, useStoryboard } from './board.ts';
import { describeWithRetyped } from './described.ts';
import {
  BOARD_GAP,
  BOARD_GAP_BESIDE,
  boardKeyTarget,
  boardLayout,
  boardRatio,
  CAPTION_ROOM,
  CELL_PADDING,
  innerHeight,
  isBoardMoveKey,
  stillWidth,
  type BoardLayout,
} from './layout.ts';
import * as words from './words.ts';

/** The storyboard over the stage, while it is up. */
export function Storyboard(): ReactElement | null {
  return useBoardShown() ? <Board /> : null;
}

interface Measure {
  /** The box's width with no scrollbar, and with one. */
  whole: number;
  inner: number;
  height: number;
  textScale: number;
  caption: number;
  padding: number;
}

const UNMEASURED: Measure = { whole: 0, inner: 0, height: 0, textScale: 1, caption: CAPTION_ROOM, padding: CELL_PADDING };

const px = (value: string | undefined): number => Number.parseFloat(value ?? '');
const orElse = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);

function measureBoard(board: HTMLElement, grid: HTMLElement | null): Measure {
  const cell = grid?.querySelector<HTMLElement>('[data-board-scene]') ?? null;
  const style = cell === null ? null : getComputedStyle(cell);
  const caption = cell?.querySelector('[data-board-caption] > span')?.getBoundingClientRect().height ?? Number.NaN;
  return {
    whole: orElse(board.offsetWidth - 2 * BOARD_GAP, 0),
    inner: orElse(board.clientWidth - 2 * BOARD_GAP, 0),
    height: orElse(innerHeight(board.offsetHeight, board.clientHeight), 0),
    textScale: orElse(px(getComputedStyle(document.documentElement).fontSize) / 16, 1),
    caption: orElse(px(style?.paddingTop) + px(style?.paddingBottom) + px(style?.rowGap) + caption, CAPTION_ROOM),
    padding: orElse(px(style?.paddingLeft) + px(style?.paddingRight), CELL_PADDING),
  };
}

const sameMeasure = (a: Measure, b: Measure): boolean => (Object.keys(a) as (keyof Measure)[]).every((key) => Math.abs(a[key] - b[key]) < 0.5);

/** The board's size, measured as it and its grid change. */
function useMeasure(): { board: RefObject<HTMLDivElement | null>; grid: RefObject<HTMLOListElement | null>; measure: Measure } {
  const board = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLOListElement>(null);
  const [measure, setMeasure] = useState(UNMEASURED);
  const update = useRef(() => {});
  update.current = () => {
    if (board.current === null) return;
    const next = measureBoard(board.current, grid.current);
    setMeasure((was) => (sameMeasure(was, next) ? was : next));
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => update.current());
    if (board.current !== null) observer.observe(board.current);
    if (grid.current !== null) observer.observe(grid.current);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => update.current());
  return { board, grid, measure };
}

/** The layout for the measured box: whole width when every scene fits that way, else beside the scrollbar. */
function layoutFor(measure: Measure, ratio: number, count: number): BoardLayout {
  const box = { height: measure.height, caption: measure.caption, padding: measure.padding, textScale: measure.textScale };
  const whole = boardLayout({ ...box, width: measure.whole }, ratio, count);
  return whole.fits ? whole : boardLayout({ ...box, width: measure.inner }, ratio, count);
}

const coarsePointer = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

function Board(): ReactElement {
  const id = useId();
  const parts = useFilm(selectParts);
  const reports = useFilm(selectSceneReports);
  const entries = useFilm((s) => s.scenes?.scenes ?? null);
  const film = useFilm((s) => s.film);
  const filmWidth = useFilm((s) => s.meta?.width ?? s.scenes?.width ?? 1920);
  const filmHeight = useFilm((s) => s.meta?.height ?? s.scenes?.height ?? 1080);
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const arriving = useStoryboard((s) => s.arriving);
  const { board, grid, measure } = useMeasure();

  const retyped = useMemo(() => (film === null ? null : readFilmRecords(film).retyped), [film]);
  const ratio = filmWidth > 0 && filmHeight > 0 ? filmWidth / filmHeight : 16 / 9;
  const cellRatio = boardRatio(ratio);
  const layout = layoutFor(measure, cellRatio, parts.length);
  const gap = layout.beside === undefined ? BOARD_GAP : BOARD_GAP_BESIDE;
  const now = Math.max(0, partIndexAt(parts, time));
  const drawWidth = measure.inner > 0 ? stillWidth(layout.beside ?? layout.cell, devicePixelRatio || 1, coarsePointer(), ratio) : stillWidth(0, 1, true, ratio);

  const [focused, setFocused] = useState<number | null>(null);
  const current = Math.max(0, Math.min(focused ?? now, parts.length - 1));
  const sceneButton = (index: number): HTMLElement | null => grid.current?.querySelector<HTMLElement>(`[data-board-scene="${index}"]`) ?? null;
  const inside = useRef(false);

  // The scene last chosen by a click or a key: choosing it again goes back to the film.
  const chosen = useRef<number | null>(null);
  const keys = parts.map((part) => part.key ?? '').join('\n');
  useEffect(() => {
    if (chosen.current === null || now === chosen.current) return;
    const part = parts[chosen.current];
    if (part === undefined || partIndexAt(parts, stillMoment(part)) !== now) chosen.current = null;
  }, [now]);
  useEffect(() => void (chosen.current = null), [keys]);
  useEffect(() => void (playing && (chosen.current = null)), [playing]);

  // Fewer scenes with focus lost to the page: back to the current one.
  const count = useRef(parts.length);
  useLayoutEffect(() => {
    const fewer = parts.length < count.current;
    count.current = parts.length;
    if (fewer && inside.current && document.activeElement === document.body) sceneButton(current)?.focus();
  });

  // Keep the current scene in view (not while the film plays on by itself).
  useEffect(() => {
    const scroller = board.current;
    const item = sceneButton(current)?.parentElement;
    if (scroller === null || item === null || item === undefined || (playing && focused === null)) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top - gap;
    else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight + gap;
  }, [current, layout.columns, playing, focused, gap, measure.height]);

  // Opened from the menu: focus the scene at the playhead.
  useEffect(() => {
    if (!arriving || parts.length === 0) return;
    sceneButton(current)?.focus({ preventScroll: true });
    useStoryboard.setState({ arriving: false });
  }, [arriving]);

  // Closing with focus inside hands it to the board's button.
  useLayoutEffect(
    () => () => {
      if (board.current?.contains(document.activeElement) !== true) return;
      setTimeout(() => {
        if (document.activeElement === document.body) focusBoardButton();
      }, 0);
    },
    [],
  );

  const choose = (index: number): void => {
    chosen.current = index;
    setFocused(index);
    goToScene(index);
  };
  const press = (index: number): void => {
    if (index !== chosen.current && (playing || index !== now)) choose(index);
    else openScene(index);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = Number(event.currentTarget.dataset.boardScene);
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Enter') openScene(index);
      else closeBoard();
      return;
    }
    if (!isBoardMoveKey(event.key)) return;
    event.preventDefault();
    const next = boardKeyTarget(event.key, index, parts.length, layout.columns, getComputedStyle(event.currentTarget).direction === 'rtl');
    if (next === null) return;
    choose(next);
    sceneButton(next)?.focus();
  };

  const stateOf = (part: ClockPart): SceneState | null => (part.key === null ? null : (reports?.find((report) => report.id === part.key)?.state ?? null));
  const failed = reports?.some((report) => report.state === 'failed') === true;

  return (
    <div
      ref={board}
      data-storyboard=""
      data-board-fits={layout.fits ? '' : undefined}
      data-board-beside={layout.beside === undefined ? undefined : String(layout.lines ?? 1)}
      className={cn(
        'absolute inset-0 z-[5] bg-chrome',
        layout.fits ? 'overflow-y-hidden' : 'overflow-y-auto [scrollbar-gutter:stable_both-edges]',
      )}
      style={{ padding: gap }}
    >
      <ol
        ref={grid}
        role="listbox"
        aria-label={words.STORYBOARD}
        aria-describedby={`${id}-keys`}
        aria-orientation={layout.columns > 1 ? 'horizontal' : 'vertical'}
        className={cn('m-0 grid list-none p-0 [place-content:start_center]', layout.fits && 'min-h-full content-center')}
        style={{ gridTemplateColumns: `repeat(${layout.columns}, ${Math.floor(layout.cell)}px)`, gap }}
      >
        {parts.map((part, index) => (
          <Scene
            key={part.key ?? `#${index}`}
            id={id}
            part={part}
            before={parts[index - 1]?.key ?? null}
            index={index}
            count={parts.length}
            now={index === now}
            current={index === current}
            playing={playing}
            time={time}
            state={stateOf(part)}
            failed={failed}
            note={describeWithRetyped(laterPiece(parts, index) ? '' : sceneWords(parts, entries, index), retyped)}
            ratio={cellRatio}
            beside={layout.beside}
            drawWidth={drawWidth}
            onPress={() => press(index)}
            onKeyDown={onKeyDown}
            onFocus={() => {
              inside.current = true;
              setFocused(index);
            }}
            onBlur={(leavingFor) => {
              if (grid.current?.contains(leavingFor) === true) return;
              inside.current = false;
              setFocused(null);
            }}
          />
        ))}
      </ol>
      <p id={`${id}-keys`} hidden>
        {words.STORYBOARD_KEYS}
      </p>
    </div>
  );
}

/** A later piece of a scene split by hand: only the first piece describes the scene. */
const laterPiece = (parts: readonly ClockPart[], index: number): boolean => index > 0 && parts[index]!.key !== null && parts[index - 1]!.key === parts[index]!.key;

interface SceneProps {
  id: string;
  part: ClockPart;
  before: string | null;
  index: number;
  count: number;
  now: boolean;
  current: boolean;
  playing: boolean;
  time: number;
  state: SceneState | null;
  failed: boolean;
  note: string;
  ratio: number;
  beside: number | undefined;
  drawWidth: number;
  onPress: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onFocus: () => void;
  onBlur: (leavingFor: Element | null) => void;
}

function Scene({ id, part, before, index, count, now, current, playing, time, state, failed, note, ratio, beside, drawWidth, onPress, onKeyDown, onFocus, onBlur }: SceneProps): ReactElement {
  const todo = state === 'todo';
  const name = part.label === '' ? words.sceneNumbered(index + 1) : part.label;
  const length = formatSceneSeconds(part.playDur);
  const status = todo ? words.NOT_READY_YET : null;
  const statusId = `${id}-s${index}`;
  const noteId = `${id}-n${index}`;
  const describedBy = [status === null ? '' : statusId, note === '' ? '' : noteId].filter(Boolean).join(' ');
  const resting = !playing;
  const { url, coming } = useSceneStill(part, before, todo ? null : drawWidth, resting, failed);
  return (
    <li role="none" className="flex min-w-0 flex-col">
      <button
        type="button"
        role="option"
        aria-posinset={index + 1}
        aria-setsize={count}
        aria-label={words.sceneOption(index + 1, name, length)}
        aria-selected={now}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        data-board-scene={index}
        data-board-now={now ? '' : undefined}
        tabIndex={current ? 0 : -1}
        className={cn(
          'group relative flex min-w-0 cursor-pointer touch-manipulation flex-col gap-1.5 rounded-lg p-1 text-start text-chrome-fg outline-none',
          'focus-visible:ring-2 focus-visible:ring-chrome-focus focus-visible:ring-offset-2 focus-visible:ring-offset-chrome',
          beside !== undefined && 'flex-row items-center',
        )}
        onClick={onPress}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={(event) => onBlur(event.relatedTarget instanceof Element ? event.relatedTarget : null)}
      >
        <span aria-hidden="true" className={cn('relative block w-full', beside !== undefined && 'flex-none')} style={beside === undefined ? undefined : { width: beside }}>
          <span
            className={cn(
              'relative flex w-full items-center justify-center overflow-hidden rounded-md bg-chrome-hover outline',
              now ? 'outline-2 outline-offset-2 outline-chrome-accent' : 'outline-1 -outline-offset-1 outline-chrome-line group-hover:outline-chrome-muted',
            )}
            style={{ aspectRatio: String(ratio) }}
            data-still={url !== null ? 'shown' : !resting || todo ? 'held' : undefined}
          >
            {url !== null ? (
              <img src={url} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />
            ) : status !== null ? (
              <span className="px-2 text-center text-[12px] leading-[1.3] text-chrome-muted">{status}</span>
            ) : coming ? (
              <span className="absolute inset-0 animate-pulse bg-chrome-line/40" />
            ) : null}
          </span>
          {now && playing && part.playDur > 0 ? <PlayLine start={part.playStart} dur={part.playDur} time={time} /> : null}
        </span>
        <span aria-hidden="true" data-board-caption="" className={cn('flex min-w-0 items-baseline gap-2 text-[12px]', beside !== undefined && 'flex-1')}>
          <span className="shrink-0 tabular-nums text-chrome-muted">{index + 1}</span>{' '}
          <span dir="auto" title={name} className="min-w-0 flex-1 truncate font-medium text-chrome-fg">
            {name}
          </span>{' '}
          <span className="shrink-0 tabular-nums text-chrome-muted">{length}</span>
        </span>
      </button>
      {status === null ? null : (
        <span id={statusId} hidden>
          {status}
        </span>
      )}
      {note === '' ? null : (
        <span id={noteId} dir="auto" hidden>
          {note}
        </span>
      )}
    </li>
  );
}

/** The line under the playing scene's still, as far along as the playhead is. */
function PlayLine({ start, dur, time }: { start: number; dur: number; time: number }): ReactElement {
  const share = Math.min(1, Math.max(0, (time - start) / dur));
  return (
    <span
      aria-hidden="true"
      data-board-line=""
      className="absolute inset-x-0 -bottom-1 h-0.5 origin-left rounded-[1px] bg-chrome-accent rtl:origin-right"
      style={{ transform: `scaleX(${share})` }}
    />
  );
}

/**
 * A scene's still, drawn while the film rests (a still already drawn stays while it plays); `coming` while one is
 * on its way.
 */
function useSceneStill(part: ClockPart, before: string | null, width: number | null, resting: boolean, failed: boolean): { url: string | null; coming: boolean } {
  const revision = useCardRevision({ key: part.key, before, start: part.playStart, dur: part.playDur });
  const [wait, setWait] = useState(true);
  useEffect(() => {
    // A short wait, so scrolling past or closing at once draws nothing.
    setWait(true);
    const timer = setTimeout(() => setWait(false), 200);
    return () => clearTimeout(timer);
  }, [revision]);
  const asked = width !== null && resting && !wait;
  const fresh = useStill(asked ? stillMoment(part) : null, width ?? 0, revision);
  const [kept, setKept] = useState<{ revision: string | undefined; url: string } | null>(null);
  useEffect(() => {
    if (fresh !== null) setKept({ revision, url: fresh });
  }, [fresh, revision]);
  const url = fresh ?? (kept !== null && (kept.revision === revision || !resting) ? kept.url : null);
  return { url: width === null ? null : url, coming: width !== null && url === null && resting && !failed };
}
