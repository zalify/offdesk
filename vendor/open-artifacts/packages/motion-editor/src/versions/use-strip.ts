import { useMemo, useSyncExternalStore } from 'react';
import { filmSource, storedFilmDocuments } from '../host/live-film.ts';
import { videoFlags } from '../host/flags.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { laidOut, stripModel, type StripModel } from './model.ts';
import { useVersions, versionLabel } from './store.ts';
import * as words from './words.ts';

const subscribe = (listener: () => void): (() => void) => filmSource.subscribe(listener);

/** The strip as the stored documents and the open view make it. */
export function useStrip(): StripModel {
  const stored = useSyncExternalStore(subscribe, storedFilmDocuments);
  const versions = useVersions((s) => s.versions);
  const view = useVersions((s) => s.view);
  return useMemo(() => {
    const flags = videoFlags();
    return stripModel(stored, versions, view, { versions: flags.versions, ratios: flags.ratios }, (id) => versionLabel(versions, id, words.ORIGINAL, words.versionNumber));
  }, [stored, versions, view]);
}

/** The viewer can change the film (and so ask for or add versions and ratios). */
export const useCanChange = (): boolean => useWorking(editingShown);

/** The film is laid out in other aspect ratios now. */
export const filmLaidOut = (): boolean => laidOut(storedFilmDocuments(), videoFlags().ratios);

export function useLaidOut(): boolean {
  const stored = useSyncExternalStore(subscribe, storedFilmDocuments);
  return laidOut(stored, videoFlags().ratios);
}
