import { isPlainObject } from '../json.ts';
import { isFilmName } from '../names.ts';
import { wrapUntrusted, type VideoAgentRequest } from './common.ts';

export interface Narrator {
  id: string;
  sample?: string;
}
export interface Narrators {
  voice?: string;
  voices: Narrator[];
}

const valid = (name: unknown): name is string => typeof name === 'string' && /^[\p{L}\p{N}][\p{L}\p{N}._:/ -]{0,63}$/u.test(name);

/** Voice names come from the speech provider. Samples must point to existing audio assets. */
export function narrationChoices(narration: unknown): Narrators {
  const value = isPlainObject(narration) ? narration : {};
  const current = valid(value.voice) ? value.voice : undefined;
  const samples = isPlainObject(value.voiceSamples) ? value.voiceSamples : {};
  const names = new Set<string>();
  if (current) names.add(current);
  const raw = Array.isArray(value.voices) ? value.voices : ['alloy', 'nova', 'onyx'];
  for (const entry of raw.slice(0, 64)) if (valid(entry)) names.add(entry);
  const voices = Array.from(names, (id) => {
    const sample = Object.hasOwn(samples, id) ? samples[id] : null;
    return isFilmName(sample) ? { id, sample } : { id };
  });
  return { ...(current ? { voice: current } : {}), voices };
}

export function changeNarrator(voice: string): VideoAgentRequest | null {
  if (!valid(voice)) return null;
  return {
    title: 'Change the narration voice',
    text: [
      'Re-record every narration line with the selected voice. Keep the words, check the timing and update the voice name in the narration. If this voice is unavailable, tell me before choosing an alternative.',
      wrapUntrusted('voice selection', JSON.stringify({ voice })),
    ].join('\n'),
  };
}
