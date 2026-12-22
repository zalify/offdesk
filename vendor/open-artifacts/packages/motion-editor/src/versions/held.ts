import {useVersions} from './store.ts';
import {isBlankVersion} from '@openartifactsai/motion-core';
import { useExport, isRunning } from '../export/store.ts';
import { useFilm, type StagePhase } from '../stores/film.ts';
import { LOADING } from '../player/words.ts';
import { NO_ANIMATION_TO_PLAY } from '../transport/words.ts';
import * as words from './words.ts';

/**
 * Why another view can't be shown now (the film isn't playing, or an export is running), or `null`. Tiles and boards
 * other than the open one, and the rows that would open another, are held with it as their reason.
 */
export function heldReason(stage: StagePhase, exporting: boolean): string | null {
  if (stage === 'loading') return LOADING;
  if (stage === 'error') return words.CODE_ERROR;
  if (stage !== 'ready') return NO_ANIMATION_TO_PLAY;
  return exporting ? words.EXPORTING : null;
}

export function useHeld(): string | null {
  const stage = useFilm((s) => s.stage);
  const exporting = useExport(isRunning);
  const blank = useVersions((state) => state.view.version !== null && isBlankVersion(state.versions, state.view.version));
  return blank && !exporting ? null : heldReason(stage, exporting);
}
