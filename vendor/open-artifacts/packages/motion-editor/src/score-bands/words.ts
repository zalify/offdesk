import { uiText } from '../i18n/labels.ts';
import type { LaidBandName } from '@openartifactsai/motion-core';

export const MUSIC = uiText('Music');
export const musicTake = (take: number): string => uiText('Music {0}', take);
export const EFFECTS = uiText('Sound effects');
export const MUSIC_REMOVED = uiText('Music removed');
export const EFFECTS_REMOVED = uiText('Sound effects removed');
export const MUSIC_MUTED = uiText('Music muted');
export const EFFECTS_MUTED = uiText('Sound effects muted');
export const MUSIC_RESTORED = uiText('Music restored');
export const EFFECTS_RESTORED = uiText('Sound effects restored');
export const bandSpan = (name: string, from: string, to: string): string => uiText('{0}, {1} to {2}', name, from, to);

export const VARIATION = uiText('Variation');
export const VOLUME = uiText('Volume');
export const NEW_VARIATIONS = uiText('New variations');
export const REMOVE = uiText('Remove');
export const RESTORE = uiText('Restore');
export const CLOSE = uiText('Close');
export const REMOVE_MUSIC = uiText('Remove music');
export const REMOVE_EFFECTS = uiText('Remove sound effects');
export const deleteVariation = (take: number): string => uiText('Delete variation {0}', take);
export const variationDeleted = (take: number): string => uiText('Variation {0} deleted', take);
export const variationSelected = (take: number): string => uiText('Variation {0} selected', take);
export const variationBroken = (take: number): string => uiText('Variation {0} can\u2019t play, so variation 1 is playing. Ask the agent to fix it.', take);
export const volumeSaid = (percent: number): string => uiText('Volume {0}%', percent);
export const VARIATIONS_READY = uiText('New variations are ready');
export const NOTHING_SELECTED = uiText('Nothing selected');

/** The names of the steps on the undo list. */
export const UNDO_LABELS = {
  remove: uiText('Remove sound'),
  restore: uiText('Restore sound'),
  take: uiText('Music variation'),
  volume: uiText('Sound volume'),
  drop: uiText('Delete variation'),
} as const;

export const bandName = (band: LaidBandName): string => (band === 'music' ? MUSIC : EFFECTS);
export const bandRemoved = (band: LaidBandName): string => (band === 'music' ? MUSIC_REMOVED : EFFECTS_REMOVED);
export const bandRestored = (band: LaidBandName): string => (band === 'music' ? MUSIC_RESTORED : EFFECTS_RESTORED);
export const bandMuted = (band: LaidBandName): string => (band === 'music' ? MUSIC_MUTED : EFFECTS_MUTED);
export const removeBand = (band: LaidBandName): string => (band === 'music' ? REMOVE_MUSIC : REMOVE_EFFECTS);
