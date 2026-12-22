import { controlBoard, playControls, SCENES_MODULE, TUNED_MODULE, type ControlPlayer, type ControlValue } from '@openartifactsai/motion-core';
import { usesTime } from '../frame-dependency.ts';
import type { Kit } from './index.ts';
import { clamp01 } from './math.ts';

export interface SceneParameters {
  control(id: string, fallback: ControlValue, at?: number | string): ControlValue;
  controlSum(id: string, fallback: number, at?: number): number;
}

interface Session {
  reader: ControlPlayer;
  active: string;
  revision: number;
  seen: Map<string, Set<string>>;
  times: Map<string, number>;
}
const sessions = new WeakMap<Kit, Session>();

function sceneSession(kit: Kit): Session {
  const previous = sessions.get(kit);
  if (previous) return previous;
  const reader = playControls(controlBoard(kit.module(SCENES_MODULE), kit.module(TUNED_MODULE)), usesTime);
  const session: Session = { reader, revision: 0, seen: new Map(), active: '', times: new Map<string, number>() };
  sessions.set(kit, session);
  return session;
}

export function showTuning(kit: Kit, record: string | null): void {
  sceneSession(kit).revision++;
  sceneSession(kit).reader = playControls(controlBoard(kit.module(SCENES_MODULE), record), usesTime);
}

export const activeScene = (kit: Kit): string => sessions.get(kit)?.active ?? '';

export const tuneRevision = (kit: Kit): number => sessions.get(kit)?.revision ?? 0;

export function controlTime(kit: Kit, scene: string, time: number): void {
  const state = sceneSession(kit);
  state.active = scene;
  state.times.set(scene, time);
}

export function parameters(getKit: () => Kit, scope?: string): SceneParameters {
  return {
    control(id, fallback, at) {
      const session = sceneSession(getKit());
      if (typeof at === 'string') return session.reader.read(at, id, fallback, 0);
      const scene = scope ?? session.active;
      const second = at !== undefined && Number.isFinite(at) ? at : (session.times.get(scene) ?? 0);
      return session.reader.read(scene, id, fallback, second);
    },
    controlSum(id, fallback, at) {
      const session = sceneSession(getKit());
      const scene = scope ?? session.active;
      const second = at !== undefined && Number.isFinite(at) ? at : (session.times.get(scene) ?? 0);
      return session.reader.distance(scene, id, fallback, second);
    },
  };
}

/** Scenes can share the same helpers, so observe each scene independently as it runs. */
export function markEffect(kit: Kit, name: string, scene?: string): void {
  const session = sessions.get(kit);
  if (!session) return;
  const id = scene ?? session.active;
  if (!id) return;
  const seen = session.seen.get(id);
  if (seen) seen.add(name);
  else session.seen.set(id, new Set([name]));
}

export function sceneEffects(kit: Kit, scene: string): string[] {
  return Array.from(sessions.get(kit)?.seen.get(scene) ?? []).sort();
}

export function adjustment(kit: Kit, name: string, scene?: string): number {
  const session = sessions.get(kit);
  return session ? session.reader.amount(scene ?? session.active, name) : 0;
}

export function easeControl(shape: string, progress: number, evaluate: (x: number) => number, sharp: number, bounce = 0): number {
  if (!sharp && !bounce) return evaluate(progress);
  let p = clamp01(progress);
  if (sharp > 0) {
    if (shape === 'out') p = clamp01(p * (1 + sharp * 1.3));
    else if (shape === 'in') p = clamp01(1 - (1 - p) * (1 + sharp * 1.3));
    else if (p > 0) p = 1 / (1 + ((1 - p) / p) ** (1 + 1.6 * sharp));
  }
  let y = evaluate(p);
  if (sharp < 0) y += -sharp * (Math.sin((Math.PI * p) / 2) ** 2 - y);
  if (bounce <= 0) return y;
  const swing = (1 - p) * Math.exp(p * (2.2 * bounce - 5)) * Math.cos(Math.PI * 3.5 * p ** 1.15);
  return Math.max(0, y + Math.min(1, bounce * 1.6) * (1 - swing - y));
}

export function tuneMath(kit: Kit): void {
  for (const key of ['eo', 'ei', 'eio', 'eoq', 'eox', 'eob'] as const) {
    const draw = kit[key];
    const kind = key === 'ei' ? 'in' : key === 'eio' ? 'both' : 'out';
    kit[key] = (x: number, extra?: number) => {
      markEffect(kit, '_ease');
      return easeControl(kind, x, (t) => draw(t, extra), adjustment(kit, '_ease'));
    };
  }
  const spring = kit.spring;
  kit.spring = (x, damping, frequency) => {
    markEffect(kit, '_ease');
    const n = adjustment(kit, '_ease');
    return spring(x * (1 + n * (n < 0 ? 0.4 : 0.8)), damping, frequency);
  };
}
