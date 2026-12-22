import type { VideoAgentRequest } from './common.ts';

/** What is said back for new music variations: "Make music variations 2 and 3". */
export const musicVariationsSay = (takes: readonly number[]): string => `${takes.length === 1 ? 'Make music variation' : 'Make music variations'} ${takes.join(' and ')}`;

/** Write music variations `takes` as score-<n>.js, following the sound reference. */
export function musicVariationsRequest(takes: readonly number[]): VideoAgentRequest {
  const say = musicVariationsSay(takes);
  return { title: say, text: `${say}. Read reference/sound.md, "Variations of the music", and follow it.` };
}

/** Said when every variation number already has a module. */
export const VARIATIONS_LIMIT = 'You’ve reached the limit of 9 variations. Delete one to add another.';
