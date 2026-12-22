/**
 * Whether a scene move would pull the music away from its pictures: a scene the score times something to (`T.<id>`
 * or `T['<id>']`, in any variation of the score) may not shift. A scene that is gone (a laid video remembers it as
 * `was`) is timed by where its pictures went: the scene that took its place, or the one after it.
 */

import { SCORE_MODULE, isExtraScoreTakeModule, type FilmModule, type LaidItem } from '@openartifactsai/motion-core';
import type { MovedScene } from './move-voice.ts';

const NEAR = 1e-3;

const isWordChar = (char: string | undefined): boolean => char !== undefined && (char === '_' || char === '$' || (char >= '0' && char <= '9') || (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z'));

/** `id` as it can be named after `T.` (only the characters a name may have) and inside `T['…']` (word characters and dashes). */
const dotName = (id: string): string => [...id].filter(isWordChar).join('');
const quotedName = (id: string): string => [...id].filter((char) => char === '-' || (char !== '$' && isWordChar(char))).join('');

/** The score's code names scene `id` (`T.id`, `T['id']` or `T["id"]`). */
export function scoreNamesScene(score: string, id: string): boolean {
  const dot = dotName(id);
  const quoted = quotedName(id);
  for (let at = score.indexOf('T'); at >= 0; at = score.indexOf('T', at + 1)) {
    if (isWordChar(score[at - 1])) continue;
    const next = score[at + 1];
    if (next === '.') {
      const name = score.slice(at + 2, at + 2 + dot.length);
      if (dot !== '' && name === dot && !isWordChar(score[at + 2 + dot.length])) return true;
    } else if (next === '[') {
      const quote = score[at + 2];
      if (quote !== "'" && quote !== '"') continue;
      const end = at + 3 + quoted.length;
      if (score.slice(at + 3, end) === quoted && score[end] === quote && score[end + 1] === ']') return true;
    }
  }
  return false;
}

/** Every variation of the score, as one text. */
export const scoreCode = (modules: readonly FilmModule[]): string =>
  modules
    .filter((module) => module.name === SCORE_MODULE || module.name.startsWith(`${SCORE_MODULE}~`) || isExtraScoreTakeModule(module.name))
    .map((module) => module.text)
    .join('\n');

function startsOf(scenes: readonly MovedScene[]): Map<string, number> {
  const starts = new Map<string, number>();
  let at = 0;
  for (const scene of scenes) {
    starts.set(scene.id, at);
    at += scene.dur;
  }
  return starts;
}

/** The scene whose pictures a laid video that was scene `item.was` follows now. */
function sceneNow(item: LaidItem, scenes: ReadonlySet<string>, gone: readonly LaidItem[]): string {
  let id = item.next ?? item.scene;
  const seen = new Set<string>();
  while (!scenes.has(id) && !seen.has(id)) {
    seen.add(id);
    const further = gone.find((other) => other.was === id);
    if (further === undefined) break;
    id = further.next ?? further.scene;
  }
  return scenes.has(id) ? id : item.scene;
}

/** True when the music is timed to a scene that the move from `before` to `order` would shift. */
export function musicHoldsMove(score: string, before: readonly MovedScene[], order: readonly string[], laid: readonly LaidItem[]): boolean {
  if (score.trim() === '') return false;
  const byId = new Map(before.map((scene) => [scene.id, scene]));
  const was = startsOf(before);
  const now = startsOf(order.flatMap((id) => byId.get(id) ?? []));
  const shifts = (id: string): boolean => now.has(id) && Math.abs((now.get(id) ?? 0) - (was.get(id) ?? 0)) > NEAR;
  if (before.some((scene) => shifts(scene.id) && scoreNamesScene(score, scene.id))) return true;
  const ids = new Set(before.map((scene) => scene.id));
  const gone = laid.filter((item) => item.kind === 'video' && item.was !== undefined && !ids.has(item.was));
  return gone.some((item) => shifts(sceneNow(item, ids, gone)) && scoreNamesScene(score, item.was ?? ''));
}
