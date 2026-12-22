import { uiText } from '../i18n/labels.ts';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import {
  assetDocumentPath,
  MAX_ASSETS,
  soundFilename,
  soundStem,
  type LaidItem,
  type FilmAsset,
  type LaidRecord,
  LAID_MODULE,
  newLaidId,
  placeLaidAt,
  serializeLaidRecord,
  upsertLaidItem,
} from '@openartifactsai/motion-core';
import { moduleDocuments, writeStep, type Changes } from '../clips/edits.ts';
import { filmSource } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { addBlock, layOver } from '../laid/add.ts';
import { laidBlock, laidNow, laidParts, selectLaid } from '../laid/state.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { refusesLaterRecord } from '../tweaks/record-documents.ts';
import { useVersions } from '../versions/store.ts';

const suffixes = new Set(['.wav', '.wave', '.mp3', '.m4a', '.aac', '.aif', '.aiff', '.aifc']);
export const soundFormats = ['audio/*', ...suffixes].join(',');
export function isSoundFile({ name, type }: File): boolean {
  if (type.startsWith('audio/')) return true;
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  return suffixes.has(extension);
}
const stale = uiText('The sounds have changed since this edit.');
export const useSoundImport = create<{ active: string | null }>(() => ({ active: null }));

function itemFor(asset: string, dur: number, id: string): LaidItem {
  return { kind: 'sound', asset, dur, id, name: soundStem(asset) ?? asset, scene: '_0', at: 0 };
}
export function placeFile(file: FilmAsset, duration: number): void {
  if (duration >= 0.1 && duration <= 181) layOver((_, id) => itemFor(file.name, duration, id), { label: uiText('Add sound') });
}
export function soundInUse(asset: string, record: LaidRecord): boolean {
  return record.items.some((i) => i.asset === asset) || record.fx?.some((e) => e.as === '@' + soundStem(asset)) === true;
}
export function forgetSound(file: FilmAsset): void {
  if (laidBlock() || soundInUse(file.name, laidNow()) || useFilm.getState().film?.assets.find((a) => a.name === file.name)?.ref !== file.ref)
    return;
  writeStep(new Map([[assetDocumentPath(file.name), null]]), uiText('Remove sound'), stale);
}

type Imported = { name: string; ref: string; dur: number; edge: number };
function saveBatch(rows: Imported[], at: number | null): boolean {
  const parts = laidParts();
  let laid = laidNow();
  const changes: Changes = new Map();
  let selected: string | undefined;
  const library = new Set(useFilm.getState().film?.assets.map((asset) => asset.name));
  let when = at;
  for (const row of rows) {
    const name = soundFilename(row.name, library);
    const path = assetDocumentPath(name);
    if (library.size >= MAX_ASSETS || filmSource.documents().has(path)) throw new Error(uiText('There is no more space in Media.'));
    changes.set(path, { ref: row.ref, mime: 'video/mp4', dur: row.dur, w: row.edge, h: row.edge });
    library.add(name);
    if (when === null || addBlock(laid) || refusesLaterRecord(LAID_MODULE, 'items')) continue;
    const id = newLaidId(laid.items.map((i) => i.id));
    laid = upsertLaidItem(laid, placeLaidAt(itemFor(name, row.dur, id), parts, when));
    selected ??= id;
    when += row.dur;
  }
  if (selected) {
    for (const [path, value] of moduleDocuments(new Map([[LAID_MODULE, serializeLaidRecord(laid)]]))) changes.set(path, value);
  }
  if (!writeStep(changes, uiText('Import sounds'), stale)) return false;
  if (selected) selectLaid(selected);
  return true;
}

export function pickSounds(atPlayhead = true): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = soundFormats;
  input.onchange = () => void importSounds(Array.from(input.files ?? []), atPlayhead);
  input.click();
}

/** Decode and upload one at a time. The time and version are those at selection, even if the playhead moves. */
export async function importSounds(files: File[], atPlayhead = true): Promise<void> {
  if (!files.length) return;
  const session = maybeSession();
  const blocked = laidBlock();
  if (!session?.canEdit || !session.assets || blocked) {
    if (blocked) toast.add({ title: blocked });
    return;
  }
  if (useSoundImport.getState().active !== null) {
    toast.add({ title: uiText('Wait for the current sound import to finish.') });
    return;
  }
  const at = atPlayhead ? usePlayback.getState().time : null;
  const version = JSON.stringify(useVersions.getState().view);
  const limit = Math.min(48, MAX_ASSETS - (useFilm.getState().film?.assets.length ?? 0));
  const warn = (e: BeforeUnloadEvent): void => e.preventDefault();
  window.addEventListener('beforeunload', warn);
  const done: Imported[] = [];
  const failed: string[] = [];
  useSoundImport.setState({ active: files[0]?.name ?? '' });
  try {
    const { encodeSoundFile } = await import('@openartifactsai/motion-export');
    for (const file of files.slice(0, 48)) {
      if (done.length >= limit) break;
      useSoundImport.setState({ active: file.name });
      try {
        const result = await encodeSoundFile(file);
        const upload = await session.assets.upload(new Blob([result.bytes], { type: 'video/mp4' }), {
          name: soundFilename(file.name, new Set()),
        });
        done.push({ name: file.name, edge: result.edge, ref: upload.url, dur: result.duration });
      } catch (e) {
        failed.push(file.name + ' \u00b7 ' + (e instanceof Error ? e.message : uiText('Could not save sound')));
      }
    }
    if (done.length) {
      if (session !== maybeSession() || JSON.stringify(useVersions.getState().view) !== version || laidBlock())
        throw new Error(uiText('The film changed. Return to the original version and add the sounds again.'));
      if (saveBatch(done, at)) toast.add({ title: done.length === 1 ? uiText('Sound added') : uiText('{0} sounds added', done.length) });
    }
    if (failed.length) toast.add({ title: failed.slice(0, 3).join(' \u00b7 ') });
    if (done.length + failed.length < files.length)
      toast.add({
        title:
          done.length >= limit && limit < 48 ? uiText('Media is full. Remove unused files first.') : uiText('Import up to 48 sounds at a time.'),
      });
  } catch (e) {
    toast.add({ title: e instanceof Error ? e.message : uiText('Could not add the sounds.') });
  } finally {
    useSoundImport.setState({ active: null });
    window.removeEventListener('beforeunload', warn);
  }
}
