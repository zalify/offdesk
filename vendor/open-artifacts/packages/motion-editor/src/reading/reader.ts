/**
 * Reads the words each scene puts on screen, one scene at a time, while the page is idle: the film loaded and
 * paused, the side panel's own layer reading not wanted, nothing exported, and no one pressing or typing for a
 * moment. A press, a key or playing ends a reading under way; it is asked again later. What was read holds until the
 * film loads again.
 */

import { uiText } from '../i18n/labels.ts';
import type { LayersReport } from '@openartifactsai/motion-stage/protocol';
import { playSeconds, type RetypedLine } from '@openartifactsai/motion-core';
import { create } from 'zustand';
import { filmEngine } from '../engine/engine-context.ts';
import { useExport } from '../export/store.ts';
import { layersActive, TWEAKS_PANEL } from '../layers/reader.ts';
import { useLayers } from '../layers/store.ts';
import { selectDuration, selectParts, selectSceneReports, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import type { EarlierReading } from './earlier.ts';
import { nextUnread, partKey, readLines, textParts, type ReadLine } from './film-text.ts';

export interface FilmTextState {
  /** The load the readings are of (the stage's meta), and the retyped lines it was made with. */
  load: unknown;
  retyped: readonly RetypedLine[];
  /** By part key: the lines read, or null where the reading failed. */
  read: ReadonlyMap<string, readonly ReadLine[] | null>;
  /** By part key: readings of earlier loads, shown (retyped as now) until the part is read again. */
  earlier: ReadonlyMap<string, EarlierReading>;
}

const NO_LINES: readonly RetypedLine[] = [];


export const useFilmText = create<FilmTextState>()(() => ({ load: null, retyped: NO_LINES, read: new Map(), earlier: new Map() }));

/** How long the page must be left alone before a scene is read. */
export const READ_IDLE_MS = 1200;
/** A reading that came back empty is tried once more after this long. */
export const READ_RETRY_MS = 1000;
/** Between one scene's reading and the next. */
const NEXT_MS = 60;
/** Its questions are told apart from the Tweaks panel's by number. */
const SEQ_FROM = 1_000_000_000;

/** Things that end a reading under way: the person is doing something. */
const STIRS = ['pointerdown', 'keydown', 'wheel'] as const;

/**
 * The layers are read for the side panel, or a reading of them for the picture has not come back yet: their reading
 * goes first. Editing on the picture alone does not hold the words back.
 */
const quickRead = create<{ active: boolean; writing: boolean }>(() => ({ active: false, writing: false }));
const priority = (): boolean => quickRead.getState().active || quickRead.getState().writing;

/** Finish reading the current film before a portable copy freezes its transcript. */
export async function readForFile(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const film = useFilm.getState();
  const parts = textParts(selectParts(film), selectDuration(film));
  const complete = (): boolean => nextUnread(parts, selectSceneReports(film), readNow()) < 0;
  if (!film.meta || complete()) return;
  filmEngine()?.playback.pause();
  quickRead.setState({ writing: true });
  try {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        release();
        unwatch();
        signal.removeEventListener('abort', done);
        resolve();
      };
      const release = useFilmText.subscribe(() => {
        if (complete()) done();
      });
      const unwatch = useFilm.subscribe((now) => {
        if (now.revision !== film.revision) done();
      });
      const timer = setTimeout(done, Math.min(60000, 5000 + parts.length * 500));
      signal.addEventListener('abort', done, { once: true });
    });
    signal.throwIfAborted();
    if (useFilm.getState().revision !== film.revision)
      throw new Error(uiText('The film changed while its transcript was being prepared. Export again.'));
  } finally {
    quickRead.setState({ writing: false });
  }
}
export function readForFind(): () => void {
  quickRead.setState({ active: true });
  return () => quickRead.setState({ active: false });
}
function layersHeld(): boolean {
  return layersActive() && ((!priority() && useUi.getState().panel === TWEAKS_PANEL) || useLayers.getState().state === 'reading');
}

function idle(): boolean {
  return (
    useFilm.getState().stage === 'ready' &&
    useFilm.getState().meta !== null &&
    !usePlayback.getState().playing &&
    (quickRead.getState().writing || (!useUi.getState().fullscreen && !useExport.getState().open)) &&
    !layersHeld()
  );
}

/**
 * A reading draws its scene's moments on the one stage and leaves it at the scene's start. The playhead's moment is
 * asked for again right behind the question: the stage holds that render until the reading lets go of the stage and
 * draws it before the next paint, so another scene never shows. It is asked again when the answer comes, in case the
 * reading had not yet taken the stage.
 */
function showPlayheadAgain(): void {
  const engine = filmEngine();
  if (engine !== null && !usePlayback.getState().playing) engine.playback.show();
}

/** What has been read of the film on show; a new load reads afresh, keeping what was read before to show meanwhile. */
function readNow(): ReadonlyMap<string, readonly ReadLine[] | null> {
  const film = useFilm.getState();
  const state = useFilmText.getState();
  if (state.load === film.meta) return state.read;
  const keys = new Set(textParts(selectParts(film), selectDuration(film)).map(partKey));
  const earlier = new Map<string, EarlierReading>();
  for (const [key, reading] of state.earlier) if (keys.has(key)) earlier.set(key, reading);
  for (const [key, lines] of state.read) if (keys.has(key)) earlier.set(key, { lines, retyped: state.retyped });
  const read = new Map<string, readonly ReadLine[] | null>();
  useFilmText.setState({ load: film.meta, retyped: film.records.retyped?.lines ?? NO_LINES, read, earlier });
  return read;
}

function keep(key: string, lines: readonly ReadLine[] | null): void {
  const next = new Map(readNow());
  next.set(key, lines);
  useFilmText.setState({ read: next });
}

export function startFilmTextReader(): () => void {
  let seq = SEQ_FROM;
  let asking: { seq: number; key: string; from: number; to: number; scene: string | null } | null = null;
  const retried = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const later = (ms: number): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(ask, ms);
  };

  /** Lets a reading under way go; tells the stage only when no other reading has taken its place. */
  const drop = (): void => {
    if (asking === null) return;
    const was = asking;
    asking = null;
    if (layersHeld()) return;
    seq += 1;
    filmEngine()?.send({ type: 'layers', seq, from: playSeconds(was.from), to: playSeconds(was.to), at: playSeconds(was.from), scene: was.scene, stop: true });
    showPlayheadAgain();
  };

  function ask(): void {
    timer = undefined;
    if (asking !== null || !idle()) return;
    const engine = filmEngine();
    if (engine === null) return;
    const film = useFilm.getState();
    const reports = selectSceneReports(film);
    const parts = textParts(selectParts(film), selectDuration(film));
    const index = nextUnread(parts, reports, readNow());
    if (index < 0) return;
    const part = parts[index]!;
    seq += 1;
    asking = { seq, key: partKey(part, index), from: part.from, to: part.to, scene: reports !== null ? part.key : null };
    engine.send({ type: 'layers', seq, from: playSeconds(part.from), to: playSeconds(part.to), at: playSeconds(part.from), scene: asking.scene, stop: false });
    showPlayheadAgain();
  }

  const received = (report: LayersReport): void => {
    if (asking === null || report.seq !== asking.seq) return;
    const { key, from } = asking;
    asking = null;
    showPlayheadAgain();
    if (useFilmText.getState().load !== useFilm.getState().meta) return later(NEXT_MS);
    if (report.rows === null) {
      if (!retried.has(key)) {
        retried.add(key);
        return later(READ_RETRY_MS);
      }
      keep(key, null);
    } else keep(key, readLines(report.rows, from));
    later(NEXT_MS);
  };

  const follow = (): void => {
    if (idle()) {
      if (asking === null) later(priority() ? NEXT_MS : READ_IDLE_MS);
    } else {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      drop();
    }
  };

  const stir = (event: Event): void => {
    if (event.type === 'pointermove' && (event as PointerEvent).buttons === 0) return;
    drop();
    if (idle()) later(priority() ? NEXT_MS : READ_IDLE_MS);
  };

  let unlisten: (() => void) | null = null;
  const listen = (): void => {
    if (unlisten !== null) return;
    const engine = filmEngine();
    if (engine === null) return;
    unlisten = engine.onStageMessage((message) => {
      if (message.type === 'layers') received(message.report);
    });
  };
  listen();

  const stops = [
    quickRead.subscribe(follow),
    useFilm.subscribe((state, before) => {
      listen();
      if (state.meta !== before.meta) retried.clear();
      if (state.stage !== before.stage || state.meta !== before.meta || state.clock !== before.clock) {
        drop();
        follow();
      }
    }),
    usePlayback.subscribe((state, before) => {
      if (state.playing !== before.playing) follow();
    }),
    useUi.subscribe((state, before) => {
      if (state.panel !== before.panel || state.fullscreen !== before.fullscreen) follow();
    }),
    useExport.subscribe((state, before) => {
      if (state.open !== before.open) follow();
    }),
    useLayers.subscribe((state, before) => {
      if (state.state !== before.state) follow();
    }),
  ];
  for (const type of [...STIRS, 'pointermove'] as const) document.addEventListener(type, stir, { capture: true, passive: true });
  follow();

  return () => {
    for (const type of [...STIRS, 'pointermove'] as const) document.removeEventListener(type, stir, { capture: true });
    if (timer !== undefined) clearTimeout(timer);
    drop();
    unlisten?.();
    for (const stop of stops) stop();
  };
}
