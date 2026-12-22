import { readRecordInput } from './json.ts';

/** Tools that need an explicit preference. Existing film data remains playable without these tools. */
const optional = [
  'versions', 'pages', 'ratios', 'shapeMenu',
  'layers', 'titles', 'shapes', 'sceneCopy', 'hideScenes', 'trimScenes', 'splitScenes', 'moveScenes', 'transitions',
  'timelineRows', 'musicRows', 'captionRows', 'workingCursor',
  'addClips', 'trimClips', 'clipCaptions', 'soundFiles', 'restoreLinks', 'musicCheck',
  'media', 'controls', 'script', 'recording', 'voiceCleanup', 'voiceover',
  'fontSlots', 'fetchFonts', 'colorRows',
  'storyboard', 'firstLooks', 'answerLooks', 'lookFlashes', 'undoAgent', 'smoothRestart', 'phoneEditing', 'presenceEffects',
  'movExport', 'sceneExport', 'sourceExport',
] as const;

const player = { midiExport: true, stageSameOrigin: true };

export type VideoFlags = Record<keyof typeof player | typeof optional[number], boolean>;

export const DEFAULT_VIDEO_FLAGS = {
  ...player,
  ...Object.fromEntries(optional.map((key) => [key, false])),
} as VideoFlags;

const FLAG_NAMES = Object.keys(DEFAULT_VIDEO_FLAGS) as (keyof VideoFlags)[];

/** The defaults with every boolean `input` names in place of its own. */
export function readVideoFlags(input: unknown): VideoFlags {
  const record = readRecordInput(input);
  const flags = { ...DEFAULT_VIDEO_FLAGS };
  if (record === null) return flags;
  for (const name of FLAG_NAMES) {
    const value = record[name];
    if (typeof value === 'boolean') flags[name] = value;
  }
  return flags;
}
