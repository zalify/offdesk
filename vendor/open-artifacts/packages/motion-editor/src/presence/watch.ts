/**
 * Sees the agent's changes land, for the effects to show them: while it works, the scenes whose code it changes are
 * the ones it is on (their cards light up), and a change to the scene on show is revealed on the stage, from a still
 * of the picture before it to one after it. Nothing here draws.
 */

import { joinSplitModules, playSeconds } from '@openartifactsai/motion-core';
import { filmEngine } from '../engine/engine-context.ts';
import type { FilmEngine } from '../engine/film-engine.ts';
import { rasterHost } from '../engine/snapshot-pixels.ts';
import { videoFlags } from '../host/flags.ts';
import { filmSource } from '../host/live-film.ts';
import { laidNow } from '../laid/state.ts';
import { changedScenes } from '../player/follow-change.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking, type WorkingState } from '../stores/working.ts';
import { sceneOfPart } from '../timeline/changed-scenes.ts';
import { presenceGpu } from './gpu.ts';
import { lessMotion } from './paint.ts';
import { MAX_LIT_BOXES } from './spots.ts';
import { stageMayLand, aimAfter } from './rules.ts';
import { STAGE_KEY, dropLanding, nowSeconds, setLanding, usePresence } from './state.ts';

/** How long the stage waits for the changed film to load before it shows the change without a reveal, in ms. */
export const STAGE_WAIT_MS = 4000;
/** Something the person is pressing or typing in: the stage is not covered under them. */
const BUSY_HANDS = ':active, :is(input, textarea, select, [contenteditable]):focus';

/** The effects are on in this page. */
export const presenceShown = (): boolean => videoFlags().presenceEffects && !location.hash.startsWith('#render');

/** The agent is at work, and not waiting on the person. */
export const agentAtWork = (state: Pick<WorkingState, 'activity' | 'waitsOnYou'> = useWorking.getState()): boolean =>
  state.activity === 'working' && !state.waitsOnYou;

/** The scene under the playhead. */
export function shownScene(): string | null {
  const parts = useFilm.getState().clock?.parts ?? [];
  const t = usePlayback.getState().time;
  return sceneOfPart(parts.find((part) => t >= part.playStart && t < part.playStart + part.playDur) ?? parts.at(-1));
}

const modulesNow = (): Map<string, string> => new Map(joinSplitModules(useFilm.getState().film?.modules ?? []).map((module) => [module.name, module.text]));

const laysMoving = (): boolean => laidNow().items.some((item) => item.kind === 'video' || item.face !== undefined);

/** Resolves true once `ready` holds after a change to the film store, false after `ms`. */
function filmBecomes(ready: () => boolean, ms: number): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(false);
    }, ms);
    const stop = useFilm.subscribe(() => {
      if (!ready()) return;
      clearTimeout(timer);
      stop();
      resolve(true);
    });
  });
}

/** A still of the picture as it shows now, at about the size it shows. */
async function stageStill(engine: FilmEngine): Promise<ImageBitmap | null> {
  const meta = useFilm.getState().meta;
  const box = useUi.getState().stageBox;
  if (meta === null || box === null || meta.width <= 0 || meta.height <= 0) return null;
  const scale = Math.min((Math.min(devicePixelRatio, 2) * box.width) / meta.width, Math.sqrt(4_000_000 / (meta.width * meta.height)));
  try {
    const frame = await engine.pullFrame(playSeconds(usePlayback.getState().time), scale);
    return await (await rasterHost()).raster(frame.svg, frame.pw, frame.ph);
  } catch {
    return null;
  }
}

export function startPresenceWatch(): () => void {
  let modules = modulesNow();
  let fromAgent = false;
  let turn = 0;

  /** Holds the changed film off the stage while the picture before it is taken, then reveals it once it is up. */
  const revealOnStage = async (engine: FilmEngine, mine: number): Promise<void> => {
    const before = useFilm.getState().revision;
    const release = engine.holdLoads();
    let from: ImageBitmap | null = null;
    try {
      from = await stageStill(engine);
      const loaded = from !== null && (await filmBecomes(() => useFilm.getState().revision > before, STAGE_WAIT_MS));
      if (!loaded || from === null || mine !== turn) {
        from?.close();
        return;
      }
      setLanding({ key: STAGE_KEY, at: null, pictures: [from] });
    } finally {
      release();
    }
    const revision = useFilm.getState().revision;
    const meta = useFilm.getState().meta;
    const up = await filmBecomes(() => {
      const state = useFilm.getState();
      return state.revision === revision && state.stage === 'ready' && state.meta !== meta;
    }, STAGE_WAIT_MS);
    const to = up && mine === turn ? await stageStill(engine) : null;
    if (to === null || mine !== turn) {
      to?.close();
      if (mine === turn) dropLanding(STAGE_KEY);
      return;
    }
    setLanding({ key: STAGE_KEY, at: nowSeconds(), pictures: [from, to] });
  };

  const filmChanged = (): void => {
    const after = modulesNow();
    const was = modules;
    modules = after;
    const agents = fromAgent;
    fromAgent = false;
    if (!agents || !agentAtWork()) return;
    const changed = changedScenes(was, after);
    if (changed.length === 0) return;
    usePresence.setState((state) => ({ aimed: aimAfter(state.aimed, changed) }));
    if (changed.length <= MAX_LIT_BOXES) {
      const at = nowSeconds();
      for (const id of changed) setLanding({ key: id, at, pictures: [] });
    }
    const engine = filmEngine();
    const shown = shownScene();
    const film = useFilm.getState();
    const may = stageMayLand({
      onShow: shown !== null && changed.includes(shown),
      playing: usePlayback.getState().playing,
      ready: film.stage === 'ready',
      hidden: document.hidden,
      busyHands: document.querySelector(BUSY_HANDS) !== null,
      lessMotion: lessMotion(),
      gpu: presenceGpu() !== null,
      moving: laysMoving(),
    });
    if (engine !== null && may) void revealOnStage(engine, ++turn);
  };

  const stops = [
    filmSource.subscribe((remote) => {
      if (remote) fromAgent = true;
    }),
    useFilm.subscribe((now, before) => {
      if (now.film !== before.film) filmChanged();
    }),
    useWorking.subscribe((now, before) => {
      if (agentAtWork(now) !== agentAtWork(before)) usePresence.setState({ aimed: [] });
    }),
  ];
  return () => {
    turn++;
    for (const stop of stops) stop();
    usePresence.setState({ aimed: [] });
    for (const landing of usePresence.getState().landings) dropLanding(landing.key);
  };
}
