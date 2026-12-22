/**
 * Following the agent to what it changed: once the film's modules change while the agent works, the scene it changed
 * is the one to show (a scene new to the film first, then the one on show, then the first changed), and the playhead
 * rests where the most of its new words are on screen. Pure; `follow-changes.ts` runs it.
 */

import { SCENES_MODULE, sceneModuleName } from '@openartifactsai/motion-core';

/** How far into the changed scene the playhead rests before its words are read. */
export const REST_FRACTION = 0.6;
/** A moment this close to the ends of a run of words does not count as showing it. */
export const WORDS_EDGE_S = 0.15;

/** Each scene of the list in scenes.json, by id, as its entry's text (so a changed entry reads as changed). */
export function listedScenes(modules: ReadonlyMap<string, string>): Map<string, string> {
  try {
    const parsed: unknown = JSON.parse(modules.get(SCENES_MODULE) ?? '');
    const scenes = typeof parsed === 'object' && parsed !== null && 'scenes' in parsed ? parsed.scenes : null;
    if (!Array.isArray(scenes)) return new Map();
    return new Map(scenes.map((scene: unknown) => [String(typeof scene === 'object' && scene !== null && 'id' in scene ? scene.id : scene), JSON.stringify(scene)]));
  } catch {
    return new Map();
  }
}

/**
 * The scenes a change of modules from `before` to `after` touched: those whose module is new or changed; failing
 * those, the scenes whose list entry changed, or the one whose place alone moved.
 */
export function changedScenes(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const listedBefore = listedScenes(before);
  const listedAfter = listedScenes(after);
  const withModule = [...listedAfter.keys()].filter((id) => after.has(sceneModuleName(id)));
  const touched = withModule.filter((id) => !listedBefore.has(id) || before.get(sceneModuleName(id)) !== after.get(sceneModuleName(id)));
  if (touched.length > 0) return touched;
  const order = (list: ReadonlyMap<string, string>, leaving?: string): string => [...list.keys()].filter((id) => id !== leaving).join('\n');
  const reordered = order(listedBefore) !== order(listedAfter);
  return withModule.filter((id) => listedBefore.get(id) !== listedAfter.get(id) || (reordered && order(listedBefore, id) === order(listedAfter, id)));
}

/** The changed scene to go to: one new to the film, else the one on show, else the first. */
export function sceneToShow(changed: readonly string[], before: ReadonlyMap<string, string>, shown: (id: string) => boolean): string | undefined {
  const listedBefore = listedScenes(before);
  return changed.find((id) => !before.has(sceneModuleName(id)) || !listedBefore.has(id)) ?? changed.find(shown) ?? changed[0];
}

/** True when `text` is in the modules after the change and was in none before it. */
export function mentionedNewly(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, text: string): boolean {
  const mentions = (modules: ReadonlyMap<string, string>): boolean => [...modules.values()].some((code) => code.includes(text));
  return text.trim() !== '' && mentions(after) && !mentions(before);
}

export interface TimedWords {
  from: number;
  to: number;
}

const wellInside = (words: TimedWords, at: number): boolean => at >= words.from + WORDS_EDGE_S && at <= words.to - WORDS_EDGE_S;

/**
 * Where to rest so that the most of `words` are on screen; null when the moment `now` already shows some. Each run
 * of words offers the middle of its start and the soonest end of the runs on with it.
 */
export function wordsRestTime(words: readonly TimedWords[], now: number): number | null {
  const showing = (at: number): number => words.filter((each) => wellInside(each, at)).length;
  if (showing(now) > 0) return null;
  let best: number | null = null;
  for (const run of words) {
    const end = Math.min(...words.filter((each) => each.from <= run.from && each.to > run.from).map((each) => each.to));
    const at = (run.from + end) / 2;
    if (best === null || showing(at) > showing(best)) best = at;
  }
  return best;
}
