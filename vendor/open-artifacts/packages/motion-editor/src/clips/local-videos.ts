/** Local videos keep the same film reference when a file is found, replaced by its preview, or disconnected. */
import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { ASSETS_COLLECTION, LOCAL_VIDEO_REF_PATTERN, parseFilmAsset, type FilmAsset } from '@openartifactsai/motion-core';
import { seekTo } from '../engine/actions.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { filmSource } from '../host/live-film.ts';
import {
  findInFolder,
  followLinks,
  forgetHandle,
  linkFile,
  originalFile,
  releaseVideos,
  restoreLinks,
  updateCopies,
  previewFor,
  type Access,
} from '../footage/files.ts';
import { laidNow, laidParts } from '../laid/state.ts';
import { resetTiles } from '../laid/tiles.ts';
import { mediaItems } from '../media/items.ts';
import { useFilm } from '../stores/film.ts';
import { resetClipLength } from './scene-clip.ts';

export interface LocalEntry {
  asset: FilmAsset;
  status: Access | 'opening';
}
interface LocalState {
  rows: LocalEntry[];
  busy: boolean;
  revision: number;
  offer: string[];
  hidden: boolean;
}
export const useLocalVideos = create<LocalState>(() => ({ rows: [], busy: false, revision: 0, offer: [], hidden: false }));
const status = new Map<string, Access>();
const current = (): FilmAsset[] => {
  const prefix = ASSETS_COLLECTION + '/';
  const files: FilmAsset[] = [];
  for (const [path, data] of filmSource.documents()) {
    if (!path.startsWith(prefix) || typeof data.ref !== 'string' || !LOCAL_VIDEO_REF_PATTERN.test(data.ref)) continue;
    const asset = parseFilmAsset(path.slice(prefix.length), data);
    if (asset?.local) files.push(asset);
  }
  return files;
};
export function firstUse(name: string): number | null {
  const { film, clock } = useFilm.getState();
  if (!film) return null;
  const sceneIds = film.scenes?.ok ? film.scenes.file.scenes.map((s) => s.id) : [];
  const media = mediaItems({ ...film, sceneIds }, clock?.parts ?? [], laidParts(), laidNow().items);
  return media.find((m) => m.asset.name === name)?.uses[0]?.at ?? null;
}

function publish(files: FilmAsset[], updated: readonly string[] = []): void {
  updateCopies(files);
  const rows = files.map((asset) => ({
    asset,
    status: originalFile(asset.ref) ? ('ready' as const) : (status.get(asset.ref) ?? ('opening' as const)),
  }));
  const fresh = rows.some((row) => !useLocalVideos.getState().rows.some((r) => r.asset.ref === row.asset.ref));
  useLocalVideos.setState((s) => ({ rows, hidden: s.hidden && !fresh, revision: s.revision + 1 }));
  if (!updated.length) return;
  for (const ref of updated) {
    resetTiles(ref);
    resetClipLength(ref);
  }
  filmEngine()?.reload();
}

function didFind(refs: string[], offer = false): void {
  if (!refs.length) {
    toast.add({ title: uiText('No matching videos found. Choose the original files, even if their names have changed.') });
    return;
  }
  for (const ref of refs) status.set(ref, 'ready');
  const files = current();
  const linked = files.filter((item) => refs.includes(item.ref));
  const starts = linked.flatMap((a) => firstUse(a.name) ?? []);
  publish(files, refs);
  if (offer && refs.length > 0) useLocalVideos.setState({ offer: [...new Set(linked.filter((a) => !a.local?.preview).map((a) => a.ref))] });
  if (starts.length) seekTo(Math.min(...starts));
  toast.add({ title: refs.length === 1 ? uiText('Video reconnected') : uiText('{0} videos reconnected', refs.length) });
}

async function connect(read: () => Promise<string[]>, offer = false): Promise<void> {
  if (useLocalVideos.getState().busy) return;
  useLocalVideos.setState({ busy: true });
  try {
    didFind(await read(), offer);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError'))
      toast.add({ title: uiText('The original videos could not be opened. Choose the files again.') });
  } finally {
    useLocalVideos.setState({ busy: false });
  }
}
export const chooseFolder = (refs: string[]): Promise<void> => connect(() => findInFolder(refs), true);
export function findFiles(files: readonly File[], refs: string[]): Promise<void> {
  return connect(async () => {
    const wanted = new Set(refs);
    const sizes = new Set(refs.map((ref) => Number(LOCAL_VIDEO_REF_PATTERN.exec(ref)?.[1])));
    const found: string[] = [];
    for (const file of files) {
      if (!wanted.size) break;
      if (!sizes.has(file.size)) continue;
      const ref = await linkFile(file, wanted).catch(() => null);
      if (ref) {
        wanted.delete(ref);
        found.push(ref);
      }
    }
    return found;
  });
}
export function askAgain(refs: string[]): Promise<void> {
  return connect(async () => {
    const found: string[] = [];
    for (const [ref, grant] of await restoreLinks(refs, true)) {
      status.set(ref, grant);
      if (grant === 'ready') found.push(ref);
    }
    publish(current());
    return found;
  });
}
export async function disconnect(ref: string): Promise<void> {
  await forgetHandle(ref);
  status.set(ref, 'absent');
  publish(current(), [ref]);
  useLocalVideos.setState({ hidden: false });
}
export function localSummary(): string | null {
  const rows = useLocalVideos.getState().rows;
  const absent = rows.filter((row) => !originalFile(row.asset.ref));
  if (!absent.length) return null;
  const fallback = absent.filter((row) => previewFor(row.asset)).length;
  return [
    absent.length > fallback ? uiText('{0} missing. Reconnect before exporting.', absent.length - fallback) : '',
    fallback ? uiText('{0} using smaller copies. Reconnect for full quality.', fallback) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function watchLocalVideos(): () => void {
  const requests = new AbortController();
  let active = new Set<string>();
  let previous = '';
  const checked = new Set<string>();
  const refresh = (): void => {
    const files = current();
    const snapshot = JSON.stringify(files);
    if (previous === snapshot) return;
    previous = snapshot;
    const refs = [...new Set(files.map((file) => file.ref))];
    active = new Set(refs);
    for (const ref of checked) if (!active.has(ref)) checked.delete(ref);
    const prior = useLocalVideos.getState().rows;
    const changes = files.flatMap((file) => {
      if (originalFile(file.ref)) return [];
      const prev = prior.find((row) => row.asset.name === file.name)?.asset;
      const before = prev && previewFor(prev);
      const after = previewFor(file);
      return before?.ref !== after?.ref || before?.at !== after?.at ? [file.ref] : [];
    });
    publish(files, changes);
    const unknown = refs.filter((ref) => !checked.has(ref) && !originalFile(ref));
    if (!videoFlags().restoreLinks || !unknown.length) return;
    for (const ref of unknown) checked.add(ref);
    void followLinks(
      unknown,
      (ref) => active.has(ref),
      (results) => {
        const connected = [];
        for (const [ref, result] of results) {
          if (!active.has(ref)) continue;
          status.set(ref, result);
          if (result === 'ready') connected.push(ref);
        }
        publish(current(), connected);
      },
      requests.signal,
    );
  };
  refresh();
  const stop = filmSource.subscribe(refresh);
  return () => {
    requests.abort();
    stop();
    releaseVideos();
    status.clear();
    useLocalVideos.getState().rows.length && useLocalVideos.setState({ rows: [], offer: [] });
  };
}
