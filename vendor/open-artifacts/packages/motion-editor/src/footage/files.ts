import {
  access,
  closeLibrary,
  fileLink,
  justDisconnected,
  recentFolders,
  selectFolder,
  walkFolder,
  type ReadableFile,
  type Folder,
} from './library.ts';
import { uiText } from '../i18n/labels.ts';
import { sharedCopy, LOCAL_VIDEO_REF_PATTERN, MAX_ASSETS, type FilmAsset, type FootagePreview } from '@openartifactsai/motion-core';

const megabyte = 1 << 20;
export const maximumLocalBytes = 4 * 1024 * megabyte;
export const keepAbove = 32 * megabyte;

interface FilePickers {
  showOpenFilePicker?(options: { multiple: true; types: { description: string; accept: Record<string, string[]> }[] }): Promise<ReadableFile[]>;
  showDirectoryPicker?(options: { mode: 'read'; startIn?: ReadableFile }): Promise<Folder>;
}
const pickers = (): FilePickers => globalThis as FilePickers;
export const canPickLocal = (): boolean => typeof pickers().showOpenFilePicker === 'function' && !!globalThis.crypto?.subtle;
export const canFindFolder = (): boolean => typeof pickers().showDirectoryPicker === 'function' && !!globalThis.crypto?.subtle;

export async function footageRef(file: Blob): Promise<string> {
  if (!file.size || file.size > maximumLocalBytes) throw new Error(uiText('Choose a non-empty video up to 4 GB.'));
  const sample = file.size <= 2 * megabyte ? file : new Blob([file.slice(0, megabyte), file.slice(file.size - megabyte)]);
  const bytes = await sample.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return ['local:v1', file.size, hex].join('-');
}

const handles = new WeakMap<File, ReadableFile>();
const originals = new Map<string, { file: File; url: string }>();
const copies = new Map<string, FootagePreview>();

export async function pickLocalVideos(): Promise<File[]> {
  if (!canPickLocal()) return [];
  const picked = await pickers().showOpenFilePicker!({
    multiple: true,
    types: [{ description: uiText('Videos'), accept: { 'video/*': ['.mp4', '.mov', '.webm', '.m4v', '.mkv'] } }],
  });
  const files: File[] = [];
  for (const h of picked.slice(0, MAX_ASSETS)) {
    const file = await h.getFile().catch(() => null);
    if (file) {
      handles.set(file, h);
      files.push(file);
    }
  }
  return files;
}

export const hasHandle = (file: File): boolean => handles.has(file);

function mount(ref: string, file: File): void {
  const old = originals.get(ref);
  if (old?.file === file) return;
  if (old) URL.revokeObjectURL(old.url);
  originals.set(ref, { file, url: URL.createObjectURL(file) });
}
type Relevant = (ref: string) => boolean;
export async function linkFile(file: File, wanted?: ReadonlySet<string>, relevant?: Relevant): Promise<string | null> {
  const ref = await footageRef(file);
  if ((wanted && !wanted.has(ref)) || (relevant && !relevant(ref))) return null;
  const h = handles.get(file);
  mount(ref, file);
  if (h) await fileLink(ref, h);
  return ref;
}

export type Access = 'ready' | 'ask' | 'denied' | 'moved' | 'absent';
async function tryHandle(ref: string, handle: ReadableFile, ask: boolean, active: Relevant): Promise<Access> {
  try {
    const answer = await access(handle, ask);
    if (answer === 'granted') {
      const file = await handle.getFile();
      if ((await footageRef(file)) === ref && active(ref)) {
        handles.set(file, handle);
        mount(ref, file);
        return 'ready';
      }
    }
    if (active(ref)) unmount(ref);
    return answer === 'prompt' ? 'ask' : answer === 'denied' ? 'denied' : 'moved';
  } catch {
    if (active(ref)) unmount(ref);
    return 'moved';
  }
}

async function matchClips(dir: Folder, pending: Set<string>, active?: Relevant): Promise<string[]> {
  const found: string[] = [];
  const sizes = new Set(Array.from(pending, (ref) => Number(LOCAL_VIDEO_REF_PATTERN.exec(ref)?.[1])));
  for await (const entry of walkFolder(dir)) {
    try {
      if (active && !Array.from(pending).some(active)) break;
      const candidate = await entry.getFile();
      if (!sizes.has(candidate.size)) continue;
      handles.set(candidate, entry);
      const ref = await linkFile(candidate, pending, active);
      if (ref) {
        found.push(ref);
        pending.delete(ref);
        if (!pending.size) break;
      }
    } catch {
      // A file can change while the folder is open.
    }
  }
  return found;
}

/** One pass per authorized folder, including when a batch of clips arrives while the film is open. */
export async function restoreLinks(refs: readonly string[], ask = false, relevant: Relevant = () => true): Promise<Map<string, Access>> {
  const active = (ref: string) => relevant(ref) && !justDisconnected(ref);
  const matches = new Map<string, Access>();
  const search = new Set<string>();
  for (const ref of new Set(refs)) {
    if (!LOCAL_VIDEO_REF_PATTERN.test(ref) || !relevant(ref)) continue;
    const link = await fileLink(ref);
    if (link === 'disconnected' || !active(ref)) {
      matches.set(ref, 'absent');
      continue;
    }
    const state = link ? await tryHandle(ref, link, ask, active) : originals.has(ref) ? 'ready' : 'absent';
    matches.set(ref, state);
    if (state === 'absent' || state === 'moved') search.add(ref);
  }
  if (!search.size) return matches;
  for (const dir of await recentFolders()) {
    const permission = await access(dir, ask).catch(() => 'denied');
    if (permission === 'prompt') {
      for (const ref of search) matches.set(ref, 'ask');
    }
    if (permission !== 'granted') continue;
    for (const ref of await matchClips(dir, search, active)) matches.set(ref, 'ready');
    if (!search.size) break;
  }
  return matches;
}

/** The reference may reach the editor just before a sync client finishes writing its file.
 * Check missing originals one more time without requesting permission or delaying the first report. */
export async function followLinks(
  refs: readonly string[],
  live: Relevant,
  report: (results: ReadonlyMap<string, Access>) => void,
  signal: AbortSignal,
): Promise<void> {
  const interested = (ref: string) => !signal.aborted && live(ref) && !originals.has(ref) && !justDisconnected(ref);
  const scan = async (pending: string[]) => {
    const found = await restoreLinks(pending, false, interested);
    if (!signal.aborted) report(found);
    return found;
  };
  const initial = await scan([...refs]);
  const missing = [...initial].flatMap(([ref, state]) => ((state === 'absent' || state === 'moved') && interested(ref) ? [ref] : []));
  if (!missing.length) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 5000);
    signal.addEventListener('abort', finish, { once: true });
  });
  const again = missing.filter(interested);
  if (again.length) await scan(again);
}

export async function findInFolder(refs: readonly string[]): Promise<string[]> {
  const wanted = new Set(refs.filter((ref) => LOCAL_VIDEO_REF_PATTERN.test(ref)));
  if (!canFindFolder() || !wanted.size) return [];
  const startIn = Array.from(originals.values(), ({ file }) => handles.get(file)).find((handle) => handle !== undefined);
  const dir = await pickers().showDirectoryPicker!({ mode: 'read', ...(startIn ? { startIn } : {}) });
  await selectFolder(dir);
  return matchClips(dir, wanted);
}

export function fileAtUrl(url: string): File | undefined {
  for (const original of originals.values()) if (original.url === url) return original.file;
  return undefined;
}

export const originalFile = (ref: string): File | undefined => originals.get(ref)?.file;
/** Two asset records may name the same original but share different excerpts, or only one may be shared. */
export { sharedCopy };
export const previewFor = (asset: FilmAsset): FootagePreview | undefined => (originals.has(asset.ref) ? undefined : sharedCopy(asset));
export const playbackRef = (asset: FilmAsset): string => previewFor(asset)?.ref ?? asset.ref;
export const usingPreview = (ref: string): FootagePreview | undefined => (originals.has(ref) ? undefined : copies.get(ref));
export function playableUrl(ref: string): string | null {
  const first = originals.get(ref);
  if (first) return first.url;
  const copy = copies.get(ref);
  return copy ? new URL('/' + copy.ref, location.href).href : null;
}
function unmount(ref: string): void {
  const previous = originals.get(ref);
  if (previous) URL.revokeObjectURL(previous.url);
  originals.delete(ref);
}
export async function forgetHandle(ref: string): Promise<void> {
  unmount(ref);
  await fileLink(ref, 'disconnected');
}
export function updateCopies(files: readonly FilmAsset[]): void {
  copies.clear();
  const byOriginal = new Map<string, FootagePreview | undefined>();
  for (const asset of files) {
    const preview = sharedCopy(asset);
    if (preview) copies.set(preview.ref, preview);
    if (!byOriginal.has(asset.ref)) byOriginal.set(asset.ref, preview);
    else if (byOriginal.get(asset.ref)?.ref !== preview?.ref) byOriginal.set(asset.ref, undefined);
  }
  // Ref-only readers may use a preview when there is exactly one choice.
  for (const [ref, copy] of byOriginal) if (copy) copies.set(ref, copy);
}
export function releaseVideos(): void {
  for (const ref of originals.keys()) unmount(ref);
  copies.clear();
  closeLibrary();
}
