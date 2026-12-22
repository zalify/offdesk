/**
 * Where the presence effects show: the light and reveal on the picture and on the timeline's scene cards while the
 * agent changes the film, and the placeholders while it makes a new one. Each part draws nothing when the effects
 * are off or the browser cannot draw them.
 */

import { useCallback, useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { selectSceneReports, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { barsAt, paintBars } from './bars.ts';
import { presenceGpu } from './gpu.ts';
import { LitBox } from './LitBox.tsx';
import { accentInk, lessMotion, nextFrame, onDarkGround, STILL_MOMENT_S, STILL_REDRAW_MS } from './paint.ts';
import { ease } from './spots.ts';
import { STAGE_KEY, nowSeconds, usePresence } from './state.ts';
import { agentAtWork, presenceShown, shownScene, startPresenceWatch } from './watch.ts';

/** How long a placeholder takes to come and go, in seconds. */
export const PLACEHOLDER_EASE_S = 0.7;
/** How fast the placeholder's waves flow against the clock. */
const GRAIN_SPEED = 1.75;

/** Follows the agent's changes for the effects while the page shows them. */
export function usePresenceWatch(): void {
  useEffect(() => (presenceShown() ? startPresenceWatch() : undefined), []);
}

/** The light on the picture: over the stage's frames, in the player's area. */
export function StagePresence(): ReactElement | null {
  const layer = useRef<HTMLDivElement>(null);
  const target = useCallback(() => layer.current?.parentElement?.querySelector<HTMLElement>('[data-video-stage]') ?? null, []);
  const wanted = useCallback(() => {
    const shown = shownScene();
    const working = agentAtWork() && useFilm.getState().stage === 'ready' && !usePlayback.getState().playing;
    return { wanted: working && shown !== null && usePresence.getState().aimed.includes(shown), coming: false };
  }, []);
  const gpu = usePresence((state) => state.gpu);
  if (!presenceShown()) return null;
  return (
    <div ref={layer} aria-hidden="true" className="pointer-events-none absolute inset-0 z-[3] print:hidden" data-presence-layer="stage" data-gpu={gpu}>
      <LitBox name={STAGE_KEY} kind="stage" target={target} wanted={wanted} />
    </div>
  );
}

/** Scenes not made yet, in order: the first is the one the agent makes next. */
const todoScenes = (reports: ReturnType<typeof selectSceneReports>): string[] => (reports ?? []).filter((scene) => scene.state === 'todo').map((scene) => scene.id);

/** The light on the scene cards the agent is on, and on the cards it will make next. */
export function ScenePresence(): ReactElement | null {
  const layer = useRef<HTMLDivElement>(null);
  const reports = useFilm(selectSceneReports);
  const todo = useMemo(() => todoScenes(reports), [reports]);
  const keys = usePresence(useShallow((state) => [...new Set([...state.aimed, ...state.landings.map((landing) => landing.key).filter((key) => key !== STAGE_KEY)])]));
  const working = useWorking((state) => agentAtWork(state));
  const shown = [...new Set([...keys, ...(working ? todo : [])])];
  if (!presenceShown()) return null;
  return (
    <div ref={layer} aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 print:hidden" data-presence-layer="scenes">
      {shown.map((id) => (
        <SceneLight key={id} id={id} layer={layer} />
      ))}
    </div>
  );
}

function SceneLight({ id, layer }: { id: string; layer: { current: HTMLDivElement | null } }): ReactElement {
  const target = useCallback(() => layer.current?.parentElement?.querySelector<HTMLElement>(`[data-scene-key="${CSS.escape(id)}"]`) ?? null, [id, layer]);
  const wanted = useCallback(() => {
    const working = agentAtWork();
    const todo = todoScenes(selectSceneReports(useFilm.getState()));
    const making = working && todo[0] === id;
    const next = working && !making && todo.includes(id);
    return { wanted: next || (working && (making || usePresence.getState().aimed.includes(id))), coming: next };
  }, [id]);
  return <LitBox name={id} kind="scene" target={target} wanted={wanted} />;
}

/**
 * Runs `draw` each frame while `on`, with how far it has come in (0 to 1, easing both ways) and its own clock; with
 * less motion wanted the clock stands still and frames are few.
 */
function useWaitingFrames(on: boolean, draw: (shown: number, time: number) => boolean): void {
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const onRef = useRef(on);
  onRef.current = on;
  const loop = useRef<{ running: boolean; wake: () => void } | null>(null);
  useEffect(() => {
    let cancel: (() => void) | null = null;
    let shown = 0;
    let time = 0;
    let last = nowSeconds();
    let redraw: ReturnType<typeof setTimeout> | undefined;
    const state = { running: false, wake: () => {} };
    const frame = (): void => {
      cancel = null;
      const now = nowSeconds();
      const still = lessMotion();
      const linking = presenceGpu()?.linking === true;
      const step = linking ? 0 : Math.min(0.05, now - last);
      last = now;
      shown = Math.min(1, Math.max(0, shown + (onRef.current ? step : -step) / PLACEHOLDER_EASE_S));
      time = still ? STILL_MOMENT_S : time + step * ease(shown);
      const drawn = drawRef.current(shown, time);
      if (!drawn || (!onRef.current && shown === 0)) {
        state.running = false;
        return;
      }
      if (still) redraw = setTimeout(() => void (cancel = nextFrame(frame, true)), STILL_REDRAW_MS);
      else cancel = nextFrame(frame);
    };
    state.wake = () => {
      if (state.running) return;
      state.running = true;
      last = nowSeconds();
      cancel = nextFrame(frame, true);
    };
    loop.current = state;
    if (onRef.current) state.wake();
    return () => {
      cancel?.();
      clearTimeout(redraw);
      loop.current = null;
    };
  }, []);
  useEffect(() => {
    if (on) loop.current?.wake();
  }, [on]);
}

const sizeCanvas = (canvas: HTMLCanvasElement, width: number, height: number): number => {
  const scale = Math.min(devicePixelRatio, 2);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  return scale;
};

/**
 * Where the picture will be while the agent makes a new film: a box the film's shape, filled with slow waves under a
 * fine grain. Its parent is the box.
 */
export function WaitingPicture(): ReactElement | null {
  const canvas = useRef<HTMLCanvasElement>(null);
  const working = useWorking((state) => agentAtWork(state));
  const seed = useMemo(() => Math.random() * 40, []);
  const on = presenceShown() && working;
  useWaitingFrames(on, (shown, time) => {
    const own = canvas.current;
    const box = own?.parentElement;
    const gpu = presenceGpu();
    if (own === null || box === null || box === undefined || gpu === null) return false;
    own.style.opacity = String(ease(shown));
    if (gpu.linking) return true;
    const { width, height } = box.getBoundingClientRect();
    if (width === 0 || height === 0) return true;
    sizeCanvas(own, width, height);
    gpu.grains(own, { width, height, ink: accentInk(), dark: onDarkGround(box), time: time * GRAIN_SPEED, seed });
    return true;
  });
  if (!presenceShown()) return null;
  return <canvas ref={canvas} aria-hidden="true" data-presence="placeholder" className="pointer-events-none absolute inset-0 size-full print:hidden" style={{ opacity: 0 }} />;
}

/** Over the empty timeline while the agent makes a new film: a swell of colour that crosses a row of bars. */
export function WaitingBars({ width, height }: { width: number; height: number }): ReactElement | null {
  const canvas = useRef<HTMLCanvasElement>(null);
  const working = useWorking((state) => agentAtWork(state));
  const gpu = usePresence((state) => state.gpu);
  const on = presenceShown() && working && gpu !== 'none';
  useWaitingFrames(on, (shown, time) => {
    const own = canvas.current;
    if (own === null || presenceGpu() === null) return false;
    const scale = sizeCanvas(own, width, height);
    const context = own.getContext('2d');
    if (context === null) return false;
    context.reset();
    context.scale(scale, scale);
    context.globalAlpha = ease(shown);
    paintBars(context, barsAt(width, time), height, accentInk());
    return true;
  });
  if (!presenceShown()) return null;
  return <canvas ref={canvas} aria-hidden="true" data-presence="bars" className="pointer-events-none absolute inset-0 print:hidden" style={{ width, height }} />;
}

/** How tall the timeline's track is while the film is still empty and the agent is making it, in pixels. */
export const WAITING_TRACK_PX = 48;

/**
 * The timeline's track while the agent makes a film that has no scenes yet: the room the scenes will take, with the
 * swell of bars across it. Nothing when the effects are off, the agent is not at work, or there is no GPU to draw with.
 */
export function WaitingTrack({ width }: { width: number }): ReactElement | null {
  const working = useWorking((state) => agentAtWork(state));
  const gpu = usePresence((state) => state.gpu);
  if (!presenceShown() || !working || gpu === 'none') return null;
  return (
    <div aria-hidden="true" data-presence-waiting-track="" className="pointer-events-none relative overflow-hidden rounded-lg" style={{ height: WAITING_TRACK_PX }}>
      <WaitingBars width={width} height={WAITING_TRACK_PX} />
    </div>
  );
}
