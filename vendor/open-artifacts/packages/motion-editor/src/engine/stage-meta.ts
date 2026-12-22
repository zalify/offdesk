import { LOOK_CONTROLS, MOVEMENT_CONTROLS, parseSceneBuilds } from '@openartifactsai/motion-core';
import type { StageMeta } from '@openartifactsai/motion-stage';

const known = new Set([...MOVEMENT_CONTROLS, ...LOOK_CONTROLS].map(({ id }) => id));

/**
 * The stage's meta as the editor keeps it. A scene report that does not read (past the most parts a film's scenes
 * can be split into, or not `{id, state}` each) is dropped, and the film is shown as one not made of scenes.
 */
export function readStageMeta(meta: StageMeta): StageMeta {
  const source = meta.scenes;
  const scenes = parseSceneBuilds(source)?.map((entry, index) => {
    const used = source?.[index]?.effects;
    if (!Array.isArray(used) || entry.state === 'todo' || entry.state === 'failed') return entry;
    const effects = [...new Set(used.filter((id) => known.has(id)))];
    return effects.length ? { ...entry, effects } : entry;
  });
  return { ...meta, scenes: scenes ?? null };
}
