/**
 * The rows of the timeline for what is laid over the film: what is in front of the titles, what is behind them, what
 * lost its scene, the sounds, and the clips' own sound. A bar is pressed to pick it, dragged to move it, and its edges
 * dragged to start later or end sooner. On a picked bar Left and Right move it (Shift: by a second), with Alt they
 * change its length and with Alt and Shift its start; Up and Down draw it over or under the others; Delete deletes it.
 * Presses close together are one undo step.
 */

import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { AudioLines, EyeOff, Lock, Undo2, Volume2, VolumeX } from 'lucide-react';
import { create } from 'zustand';
import { cn } from '@openartifactsai/ui';
import {
  semitoneRate,
  isTitleStackId,
  laidItemsOffTimeline,
  laidLatestStart,
  laidSpan,
  laidVideosLeftOut,
  placeLaidAt,
  removeLaidItem,
  rowDropSpot,
  rowIndexOf,
  rowSpots,
  titleStackId,
  upsertLaidItem,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
  type LaidSpan,
  type RowSpot,
} from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { pause, seekTo } from '../engine/actions.ts';
import { playbackRef, previewFor } from '../footage/files.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useTimelineSeams, type LaneContext, type RowBox } from '../timeline/lanes.ts';
import { keepRowInSight, useMoreRows } from '../timeline/capped-lane.ts';
import { useStripForm } from '../timeline/strip-fit.ts';
import { useTitles } from '../titles/store.ts';
import { formatTenthsTime } from '../transport/time-format.ts';
import {
  LAID_KEY_COMMIT_MS,
  WAVE_BAR_PX,
  barKeyOf,
  clipSoundRow,
  coverCrop,
  draggedItem,
  keyedItem,
  laidInkValue,
  laidTiles,
  plainBar,
  rowTracks,
  soundOutOfStep,
  waveBarCount,
  waveBars,
  wavePath,
  type BarKeyWhat,
  type ClipSoundRowItem,
  type Grip,
} from './model.ts';
import { canRestore, detachDragged, detachSound, muteClipSound, restoreSound, unmuteClipSound, useClipSound } from './sound.ts';
import { MUTE, UNMUTE } from '../objects/words.ts';
import { PICTURE_ROW_HEIGHT, ROW_ROOM_PX, drawnRows, laidRows, rowBands, rowDropMark, rowDropped, rowHeight, rowMoved, rowSaid, rowsLaneHeight, rowsNow, useRowDrop, useTitleIds } from './rows.ts';
import { changeItem, changeLaid, laidEndNow, laidName, laidNow, laidParts, previewItem, pressLaidRow, previewLaid, selectLaid, shownLaid, useLaidEnd, useLaidInks, useLaidParts, useLaidRecord, useLaidUi } from './state.ts';
import { frameIsFlat, tileFrame, tileRatio } from './tiles.ts';
import { useWave } from './waves.ts';
import * as words from './words.ts';
import { holdLocked, nameWithStates, refuseIfLocked } from '../objects/actions.ts';

/** The height of one track of a sound row: a row has as many tracks as sounds playing at once. */
export const SOUND_TRACK_HEIGHT = 26;
/** The height of the row of one item that lost its scene. */
export const LOST_ROW_HEIGHT = 24;
const EDGE_PX = 6;
const DRAG_START_PX = 3;

const spanStyle = (start: number, end: number, total: number): { left: string; width: string } => {
  const across = Math.max(0.001, total);
  return { left: `${(start / across) * 100}%`, width: `max(4px, calc(${((end - start) / across) * 100}% - 2px))` };
};

const nameOf = (item: LaidItem): string => laidName(item);

function useLocked(): boolean {
  const readOnly = useWorking((s) => !editingShown(s));
  const atWork = useWorking((s) => s.activity === 'working');
  const commenting = useComments((s) => s.on);
  return readOnly || atWork || commenting;
}

const focusBar = (id: string): void => {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-laid-id="${id}"]`)?.focus({ preventScroll: true }));
};

/** Whether the press now on a bar dragged it (no card then), and whether its card was open when it began. */
let barDragged = false;
let pressedOpen = false;

const cardOpenOn = (id: string): boolean => ((ui) => ui.selected === id && ui.card)(useLaidUi.getState());

function pressBar(event: ReactPointerEvent<HTMLElement>, item: LaidItem, parts: readonly LaidPart[], context: LaneContext, locked: boolean): void {
  if (event.button !== 0) return;
  event.stopPropagation();
  commitHeld();
  barDragged = false;
  pressedOpen = cardOpenOn(item.id);
  selectLaid(item.id);
  const end = laidEndNow();
  const latest = laidLatestStart(parts, shownLaid().items, item);
  const length = useFilm.getState().film?.assets.find((a) => a.name === item.asset)?.dur;
  const span = laidSpan(item, parts, end);
  if (span !== null) {
    const t = usePlayback.getState().time;
    if (t < span.start || t >= span.end) seekTo(span.start);
  }
  if (locked || holdLocked(event, item)) return;
  const target = event.currentTarget;
  const rect = target.getBoundingClientRect();
  const fromLeft = event.clientX - rect.left;
  const grip: Grip = rect.width > EDGE_PX * 3 && fromLeft < EDGE_PX ? 'start' : rect.width > EDGE_PX * 3 && rect.right - event.clientX < EDGE_PX ? 'end' : 'move';
  target.setPointerCapture(event.pointerId);
  const x0 = event.clientX;
  const y0 = event.clientY;
  const perSecond = Math.max(0.001, context.pxPerSecond);
  const carry = grip === 'move' ? rowCarry(target, item, parts, y0) : null;
  let moved = false;
  let last: PointerEvent | null = null;
  const at = (e: PointerEvent): number => (carry === null ? e.clientX - x0 : carry.sideways(e.clientX - x0)) / perSecond;
  const onMove = (e: PointerEvent): void => {
    const dx = e.clientX - x0;
    const dy = e.clientY - y0;
    if (!moved && (carry === null ? Math.abs(dx) : Math.hypot(dx, dy)) < DRAG_START_PX) return;
    if (!moved) {
      pause();
      carry?.begin(Math.abs(dy) > Math.abs(dx));
    }
    moved = true;
    barDragged = true;
    last = e;
    if (useBarTip.getState().id !== item.id) useBarTip.setState({ id: item.id, what: grip });
    const seconds = at(e);
    previewItem(item.id, (now) => draggedItem(now, parts, grip, seconds, end, latest, length));
    carry?.move(e.clientY, laidSpan(draggedItem(item, parts, grip, seconds, end, latest, length), parts, end));
  };
  const stop = (e: PointerEvent): void => {
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerup', stop);
    target.removeEventListener('pointercancel', stop);
    const spot = carry?.end() ?? null;
    useBarTip.setState({ id: null, what: null });
    if (!moved) return;
    if (e.type !== 'pointerup') return previewLaid(null);
    const seconds = at(e);
    if (carry !== null && spot !== null) {
      const make = (record: LaidRecord): LaidRecord =>
        carry.drop(
          {
            ...record,
            items: record.items.map((each) => (each.id === item.id ? draggedItem(each, parts, grip, seconds, end, latest, length) : each)),
          },
          spot,
        );
      changeLaid(seconds === 0 ? words.ORDER_LAID : words.MOVE_LAID, make, rowSaid(make(laidNow()), item.id));
      return;
    }
    const next = draggedItem(item, parts, grip, seconds, end, latest, length);
    const span = laidSpan(next, parts, laidEndNow({ ...shownLaid(), items: [next] }, parts));
    const said = span === null ? undefined : grip === 'move' ? words.startsAt(span.start) : words.span(nameOf(item), span.start, span.end);
    changeItem(
      item.id,
      grip === 'move' ? words.MOVE_LAID : words.TRIM_LAID,
      (now) => draggedItem(now, parts, grip, seconds, end, latest, length),
      said,
    );
  };
  if (carry !== null) carry.onScroll(() => last !== null && onMove(last));
  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', stop);
  target.addEventListener('pointercancel', stop);
}

/** The bar being dragged and by what: its start (the bar's place) or its end (its length), shown on it as it moves. */
const useBarTip = create<{ id: string | null; what: Grip | null }>()(() => ({ id: null, what: null }));

/** A sideways move this many pixels long frees a block dragged up or down to move in time too. */
const UPRIGHT_PX = 8;
/** Within this many pixels of the lanes' top or bottom, a block dragged off its row scrolls them. */
const SCROLL_EDGE_PX = 12;

const scrollingParent = (from: HTMLElement): HTMLElement | null => {
  for (let node = from.parentElement; node !== null; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
};

/**
 * Carries a block up or down to another row while it is dragged: shows where it would land, moves the bar there, and
 * scrolls the lanes when it is held at their edge. A drag that starts upright keeps its time until it goes sideways.
 */
interface RowCarry {
  /** The drag began; `up`: more up or down than sideways. */
  begin(up: boolean): void;
  /** How far sideways the block moves in time, for the pointer `dx` pixels sideways. */
  sideways(dx: number): number;
  move(clientY: number, span: LaidSpan | null): void;
  onScroll(listener: () => void): void;
  /** Where it lands, if anywhere. */
  end(): RowSpot | null;
  drop(record: LaidRecord, to: RowSpot): LaidRecord;
}

function rowCarry(bar: HTMLElement, item: LaidItem, parts: readonly LaidPart[], y0: number): RowCarry {
  const lane = bar.closest<HTMLElement>('[data-laid-rows]');
  const rows = lane === null || item.kind === 'sound' ? [] : rowsNow();
  const bands = rowBands(rows);
  const own = bands.find((band) => band.index === rowIndexOf(rows, item.id));
  const laneTop = (): number => lane?.getBoundingClientRect().top ?? 0;
  const start = y0 - laneTop();
  const scroller = lane === null ? null : scrollingParent(lane);
  let upright = false;
  let loose = false;
  let spot: RowSpot | null = null;
  let pointer = y0;
  let frame = 0;
  let rescroll: (() => void) | null = null;
  const tick = (): void => {
    if (scroller !== null && loose) {
      const box = scroller.getBoundingClientRect();
      const was = scroller.scrollTop;
      const pull = Math.min(0, pointer - box.top - SCROLL_EDGE_PX) / 3 + Math.max(0, pointer - box.bottom + SCROLL_EDGE_PX) / 3;
      scroller.scrollTop += Math.max(-8, Math.min(8, pull));
      if (scroller.scrollTop !== was) rescroll?.();
    }
    frame = requestAnimationFrame(tick);
  };
  return {
    begin(up: boolean): void {
      if (own === undefined) return;
      upright = up;
      loose = up;
      frame = requestAnimationFrame(tick);
    },
    sideways(dx: number): number {
      if (Math.abs(dx) >= UPRIGHT_PX) upright = false;
      return upright ? 0 : dx;
    },
    move(clientY: number, span: LaidSpan | null): void {
      const lastBand = bands.at(-1);
      if (own === undefined || span === null || lastBand === undefined) return;
      pointer = clientY;
      const y = clientY - laneTop();
      spot = rowDropSpot(rows, bands, item.id, [span.start, span.end], item.kind !== 'shape', y, useLaidUi.getState().least);
      loose ||= y < own.top || y >= own.top + own.height;
      const joins = spot !== null && 'join' in spot ? spot.join : -1;
      const joined = bands.find((band) => band.index === joins);
      const dy = joined !== undefined ? joined.top - own.top : loose ? Math.max(-own.top - own.height / 2, Math.min(lastBand.top + lastBand.height - own.top - own.height / 2, y - start)) : 0;
      bar.style.transform = dy === 0 ? '' : `translateY(${dy}px)`;
      useRowDrop.setState({ mark: rowDropMark(bands, spot) });
    },
    onScroll(listener: () => void): void {
      rescroll = listener;
    },
    end(): RowSpot | null {
      cancelAnimationFrame(frame);
      bar.style.transform = '';
      useRowDrop.setState({ mark: null });
      return spot;
    },
    drop(record: LaidRecord, to: RowSpot): LaidRecord {
      return rowDropped(record, rows, item.id, to);
    },
  };
}

/** A run of arrow presses on one bar, shown and not yet written. */
interface Held {
  id: string;
  what: BarKeyWhat;
  /** The item as the time keys left it. */
  item: LaidItem;
  /** Places moved by Up and Down. */
  by: number;
  timer: ReturnType<typeof setTimeout>;
}

let held: Held | null = null;

/** Writes the run of arrow presses on show, as one undo step. */
function commitHeld(): void {
  const now = held;
  held = null;
  if (now === null) return;
  clearTimeout(now.timer);
  const parts = laidParts();
  if (now.what === 'order') {
    const moved = rowMoved(laidNow(), now.id, now.by);
    changeLaid(words.ORDER_LAID, (record) => rowMoved(record, now.id, now.by), rowSaid(moved, now.id));
    return;
  }
  const span = laidSpan(now.item, parts, laidEndNow());
  const said = span === null ? undefined : now.what === 'move' ? words.startsAt(span.start) : words.span(nameOf(now.item), span.start, span.end);
  changeItem(now.id, now.what === 'move' ? words.MOVE_LAID : words.TRIM_LAID, () => now.item, said);
}

function barKeys(event: ReactKeyboardEvent<HTMLElement>, item: LaidItem, parts: readonly LaidPart[], locked: boolean): void {
  if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    commitHeld();
    selectLaid(null);
    return;
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    event.stopPropagation();
    if (locked || refuseIfLocked(item)) return;
    commitHeld();
    if (changeLaid(words.DELETE_LAID, (record) => removeLaidItem(record, item.id), words.deleted(item), words.restored(item)) !== null) selectLaid(null);
    return;
  }
  const key = barKeyOf(event);
  if (key === null) return;
  event.preventDefault();
  event.stopPropagation();
  if (locked || refuseIfLocked(item)) return;
  selectLaid(item.id);
  if (held !== null && (held.id !== item.id || (held.what === 'order') !== (key.what === 'order'))) commitHeld();
  const base = held;
  if (base !== null) clearTimeout(base.timer);
  const record = laidNow();
  const now = record.items.find((entry) => entry.id === item.id) ?? item;
  let next: Omit<Held, 'timer'>;
  if (key.what === 'order') {
    const { spots, now: at } = rowSpots(rowsNow(record), item.id, useLaidUi.getState().least);
    const by = Math.max(-at, Math.min(spots.length - 1 - at, (base?.what === 'order' ? base.by : 0) + key.step));
    next = { id: item.id, what: 'order', item: now, by };
    previewLaid(rowMoved(record, item.id, by));
  } else {
    const length = useFilm.getState().film?.assets.find((a) => a.name === item.asset)?.dur;
    const changed = keyedItem(base?.item ?? now, parts, key.what, key.step, length);
    // Moved and trimmed in one run, it is called a move.
    next = { id: item.id, what: base !== null && base.what !== key.what ? 'move' : key.what, item: changed, by: 0 };
    previewItem(item.id, () => changed);
  }
  held = { ...next, timer: setTimeout(commitHeld, LAID_KEY_COMMIT_MS) };
}

/** Writes a run of arrow presses still on show, before something else changes the record. */
export const flushLaidKeys = (): void => commitHeld();

const Wave = memo(function Wave({
  asset,
  from,
  dur,
  px,
  level,
  original,
}: {
  original?: boolean;
  asset: string | undefined;
  from: number;
  dur: number;
  px: number;
  level: number;
}): ReactElement | null {
  const wave = useWave(asset);
  const file = useFilm((s) => original && s.film?.assets.find((a) => a.name === asset));
  const offset = file ? (previewFor(file)?.at ?? 0) : 0;
  const count = waveBarCount(px);
  const path = useMemo(() => (wave === null || count === 0 ? '' : wavePath(waveBars(wave, from - offset, dur, count, level))), [wave, from, offset, dur, count, level]);
  if (path === '') return null;
  return (
    <svg aria-hidden="true" data-laid-wave="" viewBox={`0 0 ${count * WAVE_BAR_PX} 1`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full opacity-70">
      <path d={path} fill="currentColor" />
    </svg>
  );
});

/** One frame of a video bar, drawn once it is read; frames are not read while the film plays or a bar is dragged. */
function Tile({ asset, second, width, height, read, shown, onFlat }: { asset: string; second: number; width: number; height: number; read: boolean; shown: number; onFlat: (flat: boolean) => void }): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tell = useRef(onFlat);
  tell.current = onFlat;
  useEffect(() => {
    if (!read) return;
    let live = true;
    void tileFrame(asset, second).then((frame) => {
      const target = canvas.current;
      const context = target?.getContext('2d');
      if (!live || frame === null || target === null || context === null || context === undefined) return;
      // Drawn at the screen's pixel density, so the frame stays sharp on fine screens.
      const dense = (css: number): number => Math.max(1, Math.round(css * Math.max(1, window.devicePixelRatio)));
      const w = dense(width);
      const h = dense(height);
      if (target.width !== w) target.width = w;
      if (target.height !== h) target.height = h;
      const { sx, sy, sw, sh } = coverCrop(frame.width, frame.height, w, h);
      context.drawImage(frame, sx, sy, sw, sh, 0, 0, w, h);
      tell.current(frameIsFlat(frame, width / height, shown));
    });
    return () => {
      live = false;
    };
  }, [asset, second, width, height, read, shown]);
  return <canvas ref={canvas} aria-hidden="true" className="h-full shrink-0" style={{ width }} />;
}

const VideoTiles = memo(function VideoTiles({
  asset: name,
  from,
  dur,
  px,
  height,
}: {
  asset: string;
  from: number;
  dur: number;
  px: number;
  height: number;
}): ReactElement | null {
  const playing = usePlayback((s) => s.playing);
  const dragging = useLaidUi((s) => s.draft !== null);
  const file = useFilm((s) => s.film?.assets.find((item) => item.name === name));
  const asset = file ? playbackRef(file) : name;
  const [ratio, setRatio] = useState<number | null>(() => tileRatio(asset));
  useEffect(() => {
    if (ratio !== null) return;
    let live = true;
    void tileFrame(asset, from).then(() => live && setRatio(tileRatio(asset)));
    return () => {
      live = false;
    };
  }, [asset, from, ratio]);
  const tiles = laidTiles(px, height, ratio ?? Number.NaN, from, dur);
  const [flats, setFlats] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const flatKey = (tile: { left: number; second: number }): string => `${asset}@${tile.second}:${Math.round(tile.left)}`;
  if (tiles.length === 0) return null;
  const plain = plainBar(tiles.map((tile) => flats.get(flatKey(tile))));
  return (
    <div
      aria-hidden="true"
      data-laid-tiles=""
      data-flat={plain ? '' : undefined}
      className={cn('pointer-events-none absolute inset-0 flex overflow-hidden opacity-60', plain && 'outline outline-1 -outline-offset-1 outline-chrome-fg/50')}
    >
      {tiles.map((tile) => (
        <Tile
          key={tile.left}
          asset={asset}
          second={tile.second}
          width={tile.width}
          height={height}
          read={!playing && !dragging}
          shown={(px - tile.left) / tile.width}
          onFlat={(flat) => setFlats((was) => (was.get(flatKey(tile)) === flat ? was : new Map(was).set(flatKey(tile), flat)))}
        />
      ))}
    </div>
  );
});

/** Hidden, locked and (a video) muted, as small icons before the name. */
function StateIcons({ item }: { item: LaidItem }): ReactElement | null {
  const states = [item.hidden === true && 'hide', item.locked === true && 'lock', item.kind === 'video' && item.level === 0 && 'mute'].filter((each): each is 'hide' | 'lock' | 'mute' => each !== false);
  if (states.length === 0) return null;
  return (
    <span aria-hidden="true" data-states={states.join(' ')} className="relative inline-flex shrink-0 items-center gap-0.5 [&_svg]:size-3">
      {states.map((state) => (state === 'hide' ? <EyeOff key={state} /> : state === 'lock' ? <Lock key={state} /> : <VolumeX key={state} />))}
    </span>
  );
}

/** The name, its number kept in sight when the rest is cut short ("Rectan… 2"). */
function BarName({ name }: { name: string }): ReactElement {
  const split = /^(.+?)(\s*\d+)$/.exec(name);
  if (split === null) return <span className="min-w-0 truncate">{name}</span>;
  return (
    <>
      <span className="min-w-0 truncate">{split[1]}</span>
      <span className="shrink-0">{split[2]!.replace(/^\s+/, '\u00a0')}</span>
    </>
  );
}

function Bar({
  item,
  parts,
  context,
  locked,
  track = 0,
  tracks = 1,
  box,
  height,
  leftOut = false,
  ink,
  children,
}: {
  item: LaidItem;
  parts: readonly LaidPart[];
  context: LaneContext;
  locked: boolean;
  track?: number;
  tracks?: number;
  /** Where on its lane the bar sits, when not on a track of it. */
  box?: RowBox;
  height: number;
  leftOut?: boolean;
  ink?: string;
  children?: ReactElement | null;
}): ReactElement | null {
  const selected = useLaidUi((s) => s.selected === item.id);
  const tip = useBarTip((s) => (s.id === item.id ? s.what : null));
  const time = usePlayback((s) => s.time);
  const clockParts = useFilm((s) => s.clock?.parts ?? null);
  const driftId = useId();
  const drift = clockParts !== null && soundOutOfStep(item, clockParts);
  const end = useLaidEnd();
  const span = laidSpan(item, parts, end);
  if (span === null) return null;
  const name = nameOf(item);
  const playing = time >= span.start && time < span.end;
  const px = (span.end - span.start) * context.pxPerSecond;
  const label =
    item.kind === 'sound'
      ? words.soundSays(name, span.start, span.end, item.of !== undefined)
      : leftOut
        ? words.spanNotPlaying(name, span.start, span.end)
        : words.span(name, span.start, span.end);
  return (
    <button
      type="button"
      data-laid-id={item.id}
      data-selected={selected ? '' : undefined}
      data-now={playing ? '' : undefined}
      data-left-out={leftOut ? '' : undefined}
      data-drift={drift ? '' : undefined}
      data-hidden={item.hidden === true ? '' : undefined}
      data-locked={item.locked === true ? '' : undefined}
      aria-label={nameWithStates(label, item)}
      aria-describedby={drift ? driftId : undefined}
      aria-pressed={selected}
      aria-keyshortcuts={locked || item.locked === true ? undefined : words.ROW_KEYS}
      className={cn(
        'pointer-events-auto absolute flex touch-none select-none items-center gap-1 overflow-hidden rounded-md border bg-chrome px-1.5 text-left text-[10px] text-chrome-fg outline-none',
        'focus-visible:ring-2 focus-visible:ring-chrome-ring',
        selected ? 'border-chrome-accent' : 'border-chrome-line',
        leftOut && 'border-dashed opacity-60',
        item.hidden === true && 'border-dashed [&_[data-laid-tiles]]:opacity-30 [&_[data-laid-ink]]:opacity-30',
        item.locked === true ? 'cursor-default' : locked ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing',
      )}
      style={{
        ...spanStyle(span.start, span.end, context.total),
        ...(box === undefined
          ? { top: `calc(${(track / tracks) * 100}% + 1px)`, height: `calc(${100 / tracks}% - 2px)` }
          : { top: box.top + 1, height: box.height - 2 }),
      }}
      onPointerDown={(event) => pressBar(event, item, parts, context, locked)}
      onKeyDown={(event) => barKeys(event, item, parts, locked)}
      onBlur={() => {
        if (held?.id === item.id) commitHeld();
      }}
      onClick={(event) => {
        // A keyboard press (detail 0) picks the bar; a pointer press already did, and a drag opens nothing.
        if (event.detail === 0) {
          barDragged = false;
          pressedOpen = cardOpenOn(item.id);
        }
        if (barDragged) {
          barDragged = false;
          return;
        }
        pressLaidRow(item, pressedOpen);
      }}
    >
      {item.kind === 'video' && item.asset !== undefined ? <VideoTiles asset={item.asset} from={item.from ?? 0} dur={span.end - span.start} px={px} height={height - 2} /> : null}
      {children}
      {ink !== undefined ? <span aria-hidden="true" data-laid-ink="" className="relative size-2 shrink-0 rounded-full border border-chrome-line" style={{ background: ink }} /> : null}
      <StateIcons item={item} />
      <span className="relative flex min-w-0 whitespace-nowrap" aria-hidden="true">
        <BarName name={name} />
        {leftOut ? <span className="shrink-0">{` · ${words.NOT_PLAYING_SHOWN}`}</span> : null}
        {tip === null ? null : <span className="shrink-0 tabular-nums" data-laid-tip="">{` · ${formatTenthsTime(tip === 'end' ? span.end - span.start : span.start)}`}</span>}
      </span>
      {drift ? (
        <span id={driftId} hidden>
          {words.OUT_OF_STEP}
        </span>
      ) : null}
    </button>
  );
}

/**
 * The videos, photos and shapes, and the titles among them, on the rows of the stack: those in front of the titles
 * first, then the titles, then those behind.
 */
export function PictureRows({ context }: { context: LaneContext }): ReactElement | null {
  const record = useLaidRecord();
  const parts = useLaidParts();
  const locked = useLocked();
  const inks = useLaidInks();
  const titles = useTimelineSeams((s) => s.rowTitles);
  const mark = useRowDrop((s) => s.mark);
  const titleIds = useTitleIds();
  const least = context.pxPerSecond > 0 ? ROW_ROOM_PX / context.pxPerSecond : 0;
  useLayoutEffect(() => {
    if (useLaidUi.getState().least !== least) useLaidUi.setState({ least });
  }, [least]);
  const rows = useMemo(() => drawnRows(laidRows(record, parts, titles?.titles ?? null, titleIds, least)), [record, parts, titles, titleIds, least]);
  const leftOut = useMemo(() => laidVideosLeftOut(record.items, parts), [record, parts]);
  const lane = useRef<HTMLDivElement | null>(null);
  const room = useStripForm((s) => s.rowsRoom);
  const selected = useLaidUi((s) => s.selected);
  const pickedTitle = useTitles((s) => s.picked);
  const { full, shown } = rowsLaneHeight(rows, room);
  const capped = shown < full;
  const more = useMoreRows(lane, capped, full);
  useLayoutEffect(() => {
    const element = lane.current;
    if (!capped || element === null || useLaidUi.getState().draft !== null) return;
    const active = document.activeElement;
    const row =
      active instanceof HTMLElement && element.contains(active)
        ? active
        : selected !== null
          ? element.querySelector<HTMLElement>(`[data-laid-id="${CSS.escape(selected)}"]`)
          : element.querySelector<HTMLElement>('[data-title-chip][data-on]');
    if (row !== null) keepRowInSight(element, row);
  }, [capped, selected, pickedTitle, rows]);
  if (rows.length === 0 || !(context.total > 0)) return null;
  const heights = rows.map(rowHeight);
  const tops = heights.map((_, i) => heights.slice(0, i).reduce((sum, h) => sum + h, 0));
  const boxes = new Map<string, RowBox>(rows.flatMap((row, i) => row.shown.map((entry): [string, RowBox] => [entry.key, { top: tops[i]!, height: heights[i]! }])));
  const byId = new Map(record.items.map((item) => [item.id, item]));
  const itemsOf = (front: boolean): LaidItem[] =>
    rows
      .filter((row) => row.front === front)
      .flatMap((row) => row.shown.filter((entry) => !isTitleStackId(entry.key)).toSorted((a, b) => a.span[0] - b.span[0]))
      .flatMap((entry) => byId.get(entry.key) ?? []);
  const [front, back] = [itemsOf(true), itemsOf(false)];
  const lastTitleRow = rows.findLastIndex((row) => row.shown.some((entry) => isTitleStackId(entry.key)));
  const mixed = rows.some((row, index) => !row.front && index <= lastTitleRow && row.shown.some((entry) => !isTitleStackId(entry.key)));
  const bar = (item: LaidItem): ReactElement => (
    <Bar
      key={item.id}
      item={item}
      parts={parts}
      context={context}
      locked={locked}
      box={boxes.get(item.id)}
      height={PICTURE_ROW_HEIGHT}
      leftOut={leftOut.has(item.id)}
      ink={item.kind === 'shape' ? laidInkValue(item.ink, inks) : undefined}
    />
  );
  const moreMark = (side: 'above' | 'below'): ReactElement => (
    <span
      aria-hidden="true"
      data-more-rows={side}
      className={cn(
        'pointer-events-none sticky z-20 block h-3 from-chrome-line to-transparent',
        side === 'above' ? 'top-0 -mb-3 bg-gradient-to-b' : 'bottom-0 -mt-3 bg-gradient-to-t',
        !more[side] && 'invisible',
      )}
    />
  );
  return (
    <div
      ref={lane}
      data-capped={capped || undefined}
      tabIndex={capped ? -1 : undefined}
      className={cn('relative h-full min-w-0 outline-none', capped && 'overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden')}
    >
      {capped ? moreMark('above') : null}
      <div data-laid-rows="" className="relative min-w-0" style={{ height: full }}>
        {front.length > 0 ? (
          <div role="group" aria-label={words.FRONT_ROW} data-laid-row="front" className="pointer-events-none absolute inset-0">
            {front.map(bar)}
          </div>
        ) : null}
        {titles === null ? null : titles.render(context, (id) => boxes.get(titleStackId(id)) ?? null)}
        {back.length > 0 ? (
          <div role="group" aria-label={mixed ? words.MIXED_ROW : words.BACK_ROW} data-laid-row="back" className="pointer-events-none absolute inset-0">
            {back.map(bar)}
          </div>
        ) : null}
        {mark === null ? null : (
          <span
            aria-hidden="true"
            data-row-drop={mark.join ? 'join' : 'gap'}
            className={cn('pointer-events-none absolute inset-x-0 z-10', mark.join ? 'rounded-sm bg-chrome-accent/15 ring-1 ring-chrome-accent' : 'h-0.5 bg-chrome-accent')}
            style={mark.join ? { top: mark.top, height: mark.height } : { top: mark.top }}
          />
        )}
      </div>
      {capped ? moreMark('below') : null}
    </div>
  );
}

/** What lost its scene (cut or hidden): each waits in a row of its own, to be put back at the playhead or removed. */
export function LostRows(): ReactElement | null {
  const record = useLaidRecord();
  const parts = useLaidParts();
  const locked = useLocked();
  const lost = laidItemsOffTimeline(record, parts);
  if (lost.length === 0) return null;
  const place = (item: LaidItem): void => {
    const playhead = usePlayback.getState().time;
    const written = changeLaid(words.PLACE_AT_PLAYHEAD, (now) => upsertLaidItem(now, placeLaidAt(item, laidParts(), playhead)), words.PLACED_AT_PLAYHEAD);
    if (written !== null) {
      selectLaid(item.id);
      focusBar(item.id);
    }
  };
  const remove = (item: LaidItem): void => {
    const index = lost.indexOf(item);
    if (changeLaid(words.REMOVE, (now) => removeLaidItem(now, item.id), words.REMOVED) === null) return;
    const next = lost[index + 1] ?? lost[index - 1];
    if (next !== undefined) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-laid-waiting="${next.id}"] button`)?.focus({ preventScroll: true }));
  };
  return (
    <div data-laid-row="lost" className="flex h-full flex-col">
      {lost.map((item) => (
        <div key={item.id} data-laid-waiting={item.id} className="flex items-center gap-1 px-1 text-[10px] text-chrome-muted" style={{ height: LOST_ROW_HEIGHT }}>
          <span className="truncate">{words.lostScene(nameOf(item))}</span>
          <button type="button" disabled={locked} className="shrink-0 rounded border border-chrome-line px-1.5 py-0.5 text-chrome-fg hover:bg-chrome-hover disabled:opacity-40" onClick={() => place(item)}>
            {words.PLACE_AT_PLAYHEAD}
          </button>
          <button type="button" disabled={locked} className="shrink-0 rounded border border-chrome-line px-1.5 py-0.5 text-chrome-fg hover:bg-chrome-hover disabled:opacity-40" onClick={() => remove(item)}>
            {words.REMOVE}
          </button>
        </div>
      ))}
    </div>
  );
}

/** The sounds: each with its wave. */
export function SoundRow({ context }: { context: LaneContext }): ReactElement | null {
  const record = useLaidRecord();
  const parts = useLaidParts();
  const locked = useLocked();
  const items = record.items.filter((item) => item.kind === 'sound');
  const end = useLaidEnd();
  const { track, count } = rowTracks(items.map((item) => laidSpan(item, parts, end)));
  if (items.length === 0 || !(context.total > 0)) return null;
  return (
    <div role="group" aria-label={words.SOUND_ROW} data-laid-row="sound" className="relative h-full min-w-0">
      {items.map((item, index) => {
        const span = laidSpan(item, parts, end);
        const px = span === null ? 0 : (span.end - span.start) * context.pxPerSecond;
        return (
          <Bar
            key={item.id}
            item={item}
            parts={parts}
            context={context}
            locked={locked}
            track={track[index]}
            tracks={count}
            height={SOUND_TRACK_HEIGHT}
          >
            <Wave
              original
              asset={item.asset}
              from={item.from ?? 0}
              dur={span === null ? 0 : (span.end - span.start) * semitoneRate(item.pitch)}
              px={px}
              level={item.level ?? 1}
            />
          </Bar>
        );
      })}
    </div>
  );
}

/** A press on a clip's own sound: dragged, it is split off its clip and moved in one step. */
function pressClipSound(event: ReactPointerEvent<HTMLElement>, row: ClipSoundRowItem, context: LaneContext, locked: boolean, shift: (px: number) => void): void {
  if (event.button !== 0 || locked || row.off) return;
  if (event.target instanceof Element && event.target.closest('button') !== null) return;
  event.stopPropagation();
  const target = event.currentTarget;
  target.setPointerCapture(event.pointerId);
  const x0 = event.clientX;
  let moved = false;
  const onMove = (e: PointerEvent): void => {
    if (!moved && Math.abs(e.clientX - x0) < DRAG_START_PX) return;
    if (!moved) pause();
    moved = true;
    shift(e.clientX - x0);
  };
  const stop = (e: PointerEvent): void => {
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerup', stop);
    target.removeEventListener('pointercancel', stop);
    shift(0);
    if (!moved || e.type !== 'pointerup') return;
    detachDragged(row, (e.clientX - x0) / Math.max(0.001, context.pxPerSecond));
  };
  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', stop);
  target.addEventListener('pointercancel', stop);
}

function ClipSoundBar({ row, context, locked }: { row: ClipSoundRowItem; context: LaneContext; locked: boolean }): ReactElement {
  const record = useLaidRecord();
  const [dx, setDx] = useState(0);
  const detached = row.off ? record.items.find((item) => canRestore(item) && item.of === row.source.scene && item.asset === row.source.asset) : undefined;
  const label = words.clipSoundSays(row.source.label, row.start, row.end, row.off);
  const px = (row.end - row.start) * context.pxPerSecond;
  return (
    <div
      role="group"
      aria-label={label}
      data-clip-sound={row.source.scene}
      data-off={row.off ? '' : undefined}
      className={cn(
        'absolute inset-y-0.5 flex touch-none items-center gap-1 overflow-hidden rounded-md border border-chrome-line bg-chrome px-1 text-[10px] text-chrome-muted',
        row.off && 'border-dashed opacity-60',
        !row.off && !locked && 'cursor-grab active:cursor-grabbing',
      )}
      style={{ ...spanStyle(row.start, row.end, context.total), transform: dx === 0 ? undefined : `translateX(${dx}px)` }}
      onPointerDown={(event) => pressClipSound(event, row, context, locked, setDx)}
    >
      {row.off ? null : <Wave asset={row.source.asset} from={row.source.from} dur={row.end - row.start} px={px} level={row.source.level} />}
      <span className="relative truncate">{row.off ? words.NOT_PLAYING : words.soundOf(row.source.label)}</span>
      {locked ? null : row.off ? (
        detached === undefined ? (
          <button
            type="button"
            data-laid-unmute=""
            aria-label={`${UNMUTE}: ${words.soundOf(row.source.label)}`}
            title={UNMUTE}
            className="relative ml-auto shrink-0 rounded p-0.5 hover:bg-chrome-hover"
            onClick={() => unmuteClipSound(row)}
          >
            <Volume2 className="size-3" />
          </button>
        ) : (
          <button
            type="button"
            data-laid-restore=""
            aria-label={`${words.RESTORE_AUDIO}: ${words.soundOf(row.source.label)}`}
            title={words.RESTORE_AUDIO}
            className="relative ml-auto shrink-0 rounded p-0.5 hover:bg-chrome-hover"
            onClick={() => restoreSound(detached.id)}
          >
            <Undo2 className="size-3" />
          </button>
        )
      ) : (
        <>
          <button
            type="button"
            data-laid-mute=""
            aria-label={`${MUTE}: ${words.soundOf(row.source.label)}`}
            title={MUTE}
            className="relative ml-auto shrink-0 rounded p-0.5 hover:bg-chrome-hover"
            onClick={(event) => {
              const bar = event.currentTarget.closest('[data-clip-sound]');
              if (!muteClipSound(row)) return;
              // The bar comes back silent: Unmute takes the focus Mute had.
              requestAnimationFrame(() => bar?.querySelector<HTMLElement>('[data-laid-unmute]')?.focus());
            }}
          >
            <VolumeX className="size-3" />
          </button>
          <button
            type="button"
            data-laid-detach=""
            aria-label={`${words.DETACH}: ${words.soundOf(row.source.label)}`}
            title={words.DETACH}
            className="relative shrink-0 rounded p-0.5 hover:bg-chrome-hover"
            onClick={() => void detachSound(row)}
          >
            <AudioLines className="size-3" />
          </button>
        </>
      )}
    </div>
  );
}

/** The clips' own sound, where it plays: Detach, or a drag, splits it off into the sound row. */
export function ClipSoundRow({ context }: { context: LaneContext }): ReactElement | null {
  const own = useClipSound((s) => s.own);
  const record = useLaidRecord();
  const parts = useLaidParts();
  const locked = useLocked();
  const rows = useMemo(() => clipSoundRow(own, parts, record), [own, parts, record]);
  if (rows.length === 0 || !(context.total > 0)) return null;
  return (
    <div role="group" aria-label={words.CLIP_SOUND_ROW} data-laid-row="clip-sound" className="relative h-full min-w-0">
      {rows.map((row, index) => (
        <ClipSoundBar key={`${row.source.scene}\u0000${row.source.asset}\u0000${index}`} row={row} context={context} locked={locked} />
      ))}
    </div>
  );
}
