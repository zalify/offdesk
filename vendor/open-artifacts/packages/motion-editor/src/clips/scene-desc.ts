/**
 * An added scene's description from the scene panel: one undo step; typed while the agent works, it is held (the field
 * keeps showing it) and written once the agent is done. Leaving the page with words held drops them, and says so.
 */

import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { SCENES_MODULE, cleanPhotoDesc, mediaSceneDesc, withMediaSceneDesc } from '@openartifactsai/motion-core';
import { filmSource } from '../host/live-film.ts';
import { useWorking } from '../stores/working.ts';
import { moduleDocuments, writeStep } from './edits.ts';
import { HeldWords } from './held-words.ts';
import { moduleText } from './scene-clip.ts';
import * as words from './words.ts';

const held = new HeldWords();
/** Bumped when what is held changes, so fields show it. */
export const useHeldDescs = create<{ revision: number }>()(() => ({ revision: 0 }));
const changed = (): void => useHeldDescs.setState((state) => ({ revision: state.revision + 1 }));

const busy = (): boolean => useWorking.getState().activity === 'working';

/** Writes scene `sceneId`'s description as one undoable step: `false` when the agent works or the page can't write. */
export function saveSceneDesc(sceneId: string, desc: string): boolean {
  const documents = filmSource.documents();
  const scenes = moduleText(documents, SCENES_MODULE);
  const was = scenes === null ? null : mediaSceneDesc(scenes, sceneId);
  if (scenes === null || was === null) {
    if (cleanPhotoDesc(desc) !== '') toast.add({ title: words.DESCRIPTION_STALE });
    return true;
  }
  if (was === cleanPhotoDesc(desc)) return true;
  if (busy() || useWorking.getState().readOnlyReason !== null) {
    toast.add({ title: words.DESCRIPTION_HELD });
    return false;
  }
  const next = withMediaSceneDesc(scenes, sceneId, desc);
  if (next === null) return true;
  if (writeStep(moduleDocuments(new Map([[SCENES_MODULE, next]]), documents), words.DESCRIPTION, words.DESCRIPTION_STALE, words.DESCRIPTION_STEP_SAYS)) announce(words.DESCRIPTION_SAVED);
  return true;
}

/** The description held for scene `sceneId` while the agent works. */
export const heldSceneDesc = (sceneId: string): string | undefined => held.of(sceneId);

let leaving = false;

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    leaving = true;
    if (held.drop()) toast.add({ title: words.DESCRIPTION_HELD });
  });
  window.addEventListener('pageshow', () => void (leaving = false));
}

useWorking.subscribe((state) => {
  if (state.activity === 'working' || held.size === 0) return;
  held.release((id, text) => void saveSceneDesc(id, text));
  changed();
});

/** Keeps a description left in the field: written now, or held until the agent is done (also when something already is). */
export function keepSceneDesc(sceneId: string, desc: string): void {
  if (!busy() && held.of(sceneId) === undefined) {
    saveSceneDesc(sceneId, desc);
    return;
  }
  if (leaving) {
    toast.add({ title: words.DESCRIPTION_HELD });
    return;
  }
  held.hold(sceneId, desc);
  changed();
}
