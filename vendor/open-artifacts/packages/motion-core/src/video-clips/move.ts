/**
 * Moving a video scene to another place in `scenes.json` (the timeline's Move earlier / later, Alt+Shift+arrows).
 * Only scenes made from a video on the page move: their pictures follow their own clock, so a new place changes
 * nothing but when they play. The scenes they pass shift by the moved scene's length.
 */

import { isVideoSceneId } from './add.ts';
import { readRawScenes, writeRawScenes } from './film.ts';

/** Why a scene does not move: `form` the scenes do not read, `video` it is not a video scene, `place` no such place. */
export type SceneMoveBlock = 'form' | 'video' | 'place';

export interface SceneMove {
  /** The new `scenes.json`. */
  scenes: string;
  /** Where the scene was and is now, from 0. */
  from: number;
  to: number;
  /** The scene it now plays before; `null`: it is last. */
  before: string | null;
  /** The seconds of the film's own clock whose pictures change place: from the earlier start to the later end. */
  span: { start: number; end: number };
}

const durOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

export function moveSceneTo(scenesText: string, sceneId: string, to: number): SceneMove | SceneMoveBlock {
  const raw = readRawScenes(scenesText);
  if (raw === null) return 'form';
  const from = raw.scenes.findIndex((scene) => scene.id === sceneId);
  if (from < 0) return 'place';
  if (!isVideoSceneId(sceneId)) return 'video';
  if (!Number.isInteger(to) || to < 0 || to >= raw.scenes.length || to === from) return 'place';
  const order = raw.scenes.filter((_, index) => index !== from);
  const moved = raw.scenes[from];
  if (moved === undefined) return 'place';
  order.splice(to, 0, moved);
  const startOf = (index: number): number => raw.scenes.slice(0, index).reduce((sum, scene) => sum + durOf(scene.dur), 0);
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  const next = order[to + 1]?.id;
  return {
    scenes: writeRawScenes(raw, order),
    from,
    to,
    before: typeof next === 'string' ? next : null,
    span: { start: startOf(low), end: startOf(high + 1) },
  };
}
