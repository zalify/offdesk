import { isModuleDocument, moduleDocumentPath, RECUT_MODULE, SCENES_MODULE } from '@openartifactsai/motion-core';
import { filmSource } from '../host/live-film.ts';
import { useFilm } from '../stores/film.ts';
import { partsBehind } from './when-ready.ts';

/** A module's JSON as the store holds it now, `undefined` when there is none or it does not read. */
function storedJson(name: string): unknown {
  const document = filmSource.documents().get(moduleDocumentPath(name));
  if (!isModuleDocument(document)) return undefined;
  try {
    return JSON.parse(document.text) as unknown;
  } catch {
    return undefined;
  }
}

/** The film on show is behind what the store holds: the stage is still loading it, or it shows other scenes. */
export function filmBehind(): boolean {
  const { stage, clock } = useFilm.getState();
  if (stage !== 'ready' || clock === null) return true;
  return partsBehind(clock, storedJson(SCENES_MODULE), storedJson(RECUT_MODULE));
}
