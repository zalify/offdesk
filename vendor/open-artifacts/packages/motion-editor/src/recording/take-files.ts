/**
 * Owed stretches of a take's file (cut away, or no longer heard) are made silent in a copy of the file, which then
 * takes the old one's place in the laid items. The old file stays among the assets, so an undo can bring it back.
 */

import { LAID_MODULE, assetDocumentPath, newTakeAssetName, serializeLaidRecord, swapTakeFile } from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import { silenceVideoSpans } from '@openartifactsai/motion-export';
import { assetBytes } from '../host/assets.ts';
import { filmSource, writeFilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { moduleDocuments } from '../clips/edits.ts';
import { laidNow, onOwedTakes } from '../laid/state.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { useVoiceTake } from './voice-take.ts';

interface AssetDocument {
  ref: string;
  mime: string;
  w?: number;
  h?: number;
}

const isAssetDocument = (value: unknown): value is AssetDocument =>
  typeof value === 'object' && value !== null && typeof (value as { ref?: unknown }).ref === 'string';

let running = false;

const calm = (): boolean => useWorking.getState().activity !== 'working' && useWorking.getState().readOnlyReason === null && useVoiceTake.getState().phase.kind === 'idle';

/** Silences what each take owes, one file at a time; stops when the record moves on meanwhile. */
export async function payOwedTakes(): Promise<void> {
  const assets = maybeSession()?.assets ?? null;
  if (running || assets === null) return;
  running = true;
  try {
    for (const [name, spans] of Object.entries(laidNow().owed ?? {})) {
      if (!calm()) return;
      const text = recordText(LAID_MODULE);
      const document = filmSource.documents().get(assetDocumentPath(name));
      if (!isAssetDocument(document)) continue;
      // Uploads may answer with the ref as a path from the root.
      const bytes = await assetBytes(document.ref.replace(/^\//, ''));
      if (bytes === null) continue;
      let silenced: Uint8Array<ArrayBuffer>;
      try {
        silenced = await silenceVideoSpans(new Blob([bytes], { type: document.mime }), spans);
      } catch {
        continue;
      }
      const taken = [...filmSource.documents().keys()].filter((path) => path.startsWith('assets/')).map((path) => path.slice('assets/'.length));
      const next = newTakeAssetName(taken);
      let ref: string;
      try {
        ref = (await assets.upload(new Blob([silenced], { type: 'video/mp4' }), { name: next })).url;
      } catch {
        continue;
      }
      // Something else changed the items meanwhile: leave this file for the next time.
      if (!calm() || recordText(LAID_MODULE) !== text) return;
      const changes = new Map<string, DocumentValue | null>(moduleDocuments(new Map([[LAID_MODULE, serializeLaidRecord(swapTakeFile(laidNow(), name, next))]])));
      changes.set(assetDocumentPath(next), { ...document, ref, mime: 'video/mp4' });
      writeFilmDocuments(changes);
    }
  } finally {
    running = false;
  }
}

/** Pays what is owed after each change, and once when the film first loads with something owed. */
export function installTakeFiles(): () => void {
  const stop = onOwedTakes(() => void payOwedTakes());
  let loaded = false;
  const follow = (): void => {
    if (loaded || useFilm.getState().stage !== 'ready') return;
    loaded = true;
    void payOwedTakes();
  };
  follow();
  const stopFollowing = useFilm.subscribe(follow);
  return () => {
    stopFollowing();
    stop();
  };
}
