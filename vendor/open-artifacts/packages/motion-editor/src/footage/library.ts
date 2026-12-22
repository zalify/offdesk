/** File System Access handles belong to the person and film that chose them. No video bytes enter the library. */
import { maybeSession } from '../host/session.ts';

interface ReadPermission {
  queryPermission?(options: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'read' }): Promise<PermissionState>;
}
export type ReadableFile = Pick<FileSystemFileHandle, 'kind' | 'name' | 'getFile'> & ReadPermission;
export interface Folder extends ReadPermission {
  kind: 'directory';
  values(): AsyncIterable<Folder | ReadableFile>;
  isSameEntry?(other: Folder): Promise<boolean>;
}

type Link = ReadableFile | 'disconnected';
type Saved = Link | Folder[];
const local = new Map<string, Saved>();

function libraryKey(key: string): string {
  const session = maybeSession();
  return JSON.stringify([session?.viewer.id, session?.shell?.artifactId ?? globalThis.location?.pathname, key]);
}

/** The in-memory write is immediate. A folder scan can be in flight when a person disconnects a file. */
export const justDisconnected = (ref: string): boolean => local.get(libraryKey(ref)) === 'disconnected';

/** Retain access for the current tab even if the browser disallows persisting a handle. */
async function storage(key: string, save?: Saved): Promise<Saved | null> {
  const id = libraryKey(key);
  if (save !== undefined) local.set(id, save);
  else if (local.has(id)) return local.get(id) ?? null;
  if (typeof indexedDB === 'undefined') return null;
  return new Promise<Saved | null>((resolve) => {
    const open = indexedDB.open('open-artifacts-video-files', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('file');
    open.onerror = open.onblocked = () => resolve(null);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('file', save === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('file');
        const request = save === undefined ? store.get(id) : store.put(save, id);
        tx.onabort = tx.onerror = () => resolve(null);
        tx.oncomplete = () => resolve(save ?? request.result ?? null);
      } catch {
        resolve(null);
      } finally {
        db.close();
      }
    };
  }).catch(() => null);
}

export function closeLibrary(): void {
  local.clear();
}
export async function fileLink(ref: string, save?: Link): Promise<Link | null> {
  const link = await storage(ref, save);
  return Array.isArray(link) ? null : link;
}
export async function recentFolders(): Promise<Folder[]> {
  const dirs = await storage('folders');
  return Array.isArray(dirs) ? dirs : [];
}
export async function selectFolder(dir: Folder): Promise<void> {
  const list = [dir];
  for (const previous of await recentFolders()) {
    if (list.length === 3) break;
    if (previous === dir || (await dir.isSameEntry?.(previous).catch(() => false))) continue;
    list.push(previous);
  }
  await storage('folders', list);
}
export async function access(entry: ReadPermission, ask: boolean): Promise<PermissionState> {
  const mode = { mode: 'read' } as const;
  const state = await entry.queryPermission?.(mode);
  if (state === 'prompt' && ask && entry.requestPermission) return entry.requestPermission(mode);
  return state ?? 'granted';
}

/** Breadth first, preferring files closest to the chosen folder. The caller stops as soon as all clips match. */
export async function* walkFolder(dir: Folder): AsyncGenerator<ReadableFile> {
  let level = [dir];
  for (let depth = 0; depth <= 3 && level.length; depth++) {
    const next: Folder[] = [];
    for (const parent of level) {
      try {
        for await (const child of parent.values()) {
          if (child.kind === 'file') yield child;
          else if (depth < 3) next.push(child);
        }
      } catch {
        // A single folder may be unreadable even when the rest of the tree is available.
      }
    }
    level = next;
  }
}
