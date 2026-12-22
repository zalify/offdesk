import type { MovFrames, MovPart } from '@openartifactsai/wasm-motion';
import { releaseFrame } from './buffers.ts';

/**
 * A MOV's frames on disk while it is drawn: files in the browser's origin private file system, written a chunk at a
 * time, so a long movie fills neither this page's memory nor the browser's (a 7-minute 720p film is 2.5 GB of frames).
 * The movie is made of slices of these files, so they stay until nothing in the page can read it, and then as long as a
 * download it began may take. A page holds a lock on its frames while it has them: once it is gone, the next page to
 * look removes them.
 */

/** The folder of the origin private file system the frames wait in, a folder of its own for each movie. */
export const DISK_FRAMES_FOLDER = 'open-artifacts-mov-frames';
/**
 * Frames go into one file until it holds this many bytes; it is then closed, and only then sure to be kept. Until
 * then the page keeps its frames too, to keep them should the disk fail: what the page holds of a long movie.
 */
export const DISK_CHUNK_BYTES = 16 * 1_048_576;
/** A frame of fewer bytes stays in the page: one that repeats the frame before is 7. */
export const DISK_LEAST_BYTES = 4096;
/** How long the frames stay once nothing in the page can read the movie: as long as a large file's download link. */
export const DISK_KEEP_MS = 10 * 60_000;
/** Where the browser has no Web Locks, frames this old are taken for left behind by a page now gone. */
export const DISK_LEFT_MS = 6 * 60 * 60_000;

/** What the frames use of a folder of the origin private file system. */
export interface DiskFolder {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DiskFolder>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<DiskFile>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  keys(): AsyncIterable<string>;
}

/** What the frames use of a file of the origin private file system. */
export interface DiskFile {
  createWritable(): Promise<DiskWritable>;
  getFile(): Promise<Blob>;
}

/** A file being written: what is written is kept once it is closed. */
export interface DiskWritable {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** What the frames use of Web Locks. */
export interface DiskLocks {
  request(name: string, hold: () => Promise<void>): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[] }>;
}

/** Where frames can go on disk. */
export interface DiskPlace {
  /** The origin private file system; rejects where the page has none (an opaque origin). */
  root(): Promise<DiskFolder>;
  /** Bytes the page may still store. */
  room(): Promise<number>;
  locks: DiskLocks | null;
  now(): number;
}

/** The browser's own, or null where it has no origin private file system. */
export function browserDisk(): DiskPlace | null {
  const storage = globalThis.navigator?.storage;
  if (typeof storage?.getDirectory !== 'function') return null;
  const locks = globalThis.navigator.locks;
  return {
    root: () => storage.getDirectory() as unknown as Promise<DiskFolder>,
    room: async () => {
      if (typeof storage.estimate !== 'function') return Number.POSITIVE_INFINITY;
      const { quota, usage } = await storage.estimate();
      return quota === undefined ? Number.POSITIVE_INFINITY : quota - (usage ?? 0);
    },
    locks: typeof locks?.request === 'function' && typeof locks.query === 'function' ? (locks as unknown as DiskLocks) : null,
    now: () => Date.now(),
  };
}

const lockName = (folder: string): string => `${DISK_FRAMES_FOLDER}/${folder}`;

/** Takes the lock, resolving with the way to free it. */
const hold = (locks: DiskLocks, name: string): Promise<() => void> =>
  new Promise((granted, refused) => {
    locks.request(name, () => new Promise<void>((free) => granted(free))).catch(refused);
  });

/** Removes the frames no page holds: those of a page that has closed, or (without Web Locks) left long ago. */
export async function sweepDiskFrames(place: DiskPlace | null = browserDisk()): Promise<void> {
  if (place === null) return;
  try {
    const frames = await (await place.root()).getDirectoryHandle(DISK_FRAMES_FOLDER);
    const held = place.locks === null ? null : new Set(((await place.locks.query()).held ?? []).map((lock) => lock.name));
    const left: string[] = [];
    for await (const name of frames.keys()) {
      if (held !== null ? !held.has(lockName(name)) : place.now() - Number.parseInt(name, 10) > DISK_LEFT_MS) left.push(name);
    }
    await Promise.all(left.map((name) => frames.removeEntry(name, { recursive: true }).catch(() => undefined)));
  } catch {
    // No frames were ever written here, or the browser would not say whose they are: nothing to remove.
  }
}

/** Frames on disk. */
export interface DiskFrames extends MovFrames {
  /** The folder they are in, in {@link DISK_FRAMES_FOLDER}. */
  readonly folder: string;
}

/** Where a frame is: a slice of a chunk, or bytes in the page. */
type Spot = { chunk: number; at: number; size: number } | Uint8Array<ArrayBuffer>;

/** The chunk being written, with the frames in it that are not yet sure to be kept. */
interface Chunk {
  file: DiskFile;
  writable: DiskWritable;
  size: number;
  unsure: { index: number; bytes: Uint8Array<ArrayBuffer>; owned: boolean }[];
}

const openChunk = async (folder: DiskFolder, chunk: number): Promise<Chunk> => {
  const file = await folder.getFileHandle(`${chunk}.bin`, { create: true });
  return { file, writable: await file.createWritable(), size: 0, unsure: [] };
};

/**
 * Frames written to disk as they come, or null where the browser cannot take them (no origin private file system, an
 * opaque origin, no room): they then stay in the page. Should the disk fail on the way (full), the frames not yet sure
 * to be kept there, and every later one, stay in the page: no frame is lost.
 */
export async function framesOnDisk(place: DiskPlace | null = browserDisk(), chunkBytes = DISK_CHUNK_BYTES): Promise<DiskFrames | null> {
  if (place === null) return null;
  const folder = `${place.now()}-${Math.random().toString(36).slice(2, 10)}`;
  let free: () => void = () => undefined;
  let all: DiskFolder | null = null;
  try {
    if ((await place.room()) < 2 * chunkBytes) return null;
    // Held before the folder is made, so that a sweep in another page never takes it for left behind.
    if (place.locks !== null) free = await hold(place.locks, lockName(folder));
    await sweepDiskFrames(place);
    all = await (await place.root()).getDirectoryHandle(DISK_FRAMES_FOLDER, { create: true });
    const mine = await all.getDirectoryHandle(folder, { create: true });
    return diskFrames(folder, all, mine, await openChunk(mine, 0), free, chunkBytes);
  } catch {
    await all?.removeEntry(folder, { recursive: true }).catch(() => undefined);
    free();
    return null;
  }
}

function diskFrames(folder: string, all: DiskFolder, mine: DiskFolder, first: Chunk, free: () => void, chunkBytes: number): DiskFrames {
  let spots: Spot[] = [];
  /** The closed chunks, each at its number. */
  const closed: DiskFile[] = [];
  let open: Chunk | null = first;
  let onDisk = true;
  let released = false;

  const close = async (chunk: Chunk): Promise<void> => {
    await chunk.writable.close();
    closed.push(chunk.file);
    open = null;
    // Until close succeeds, even a completed write may have to fall back to the page.
    for (const { bytes, owned } of chunk.unsure) if (owned) releaseFrame(bytes);
    chunk.unsure.length = 0;
  };
  /** Gives up the chunk being written: its frames that were not sure to be kept go back to the page. */
  const drop = async (): Promise<void> => {
    const chunk = open;
    open = null;
    if (chunk === null) return;
    for (const { index, bytes } of chunk.unsure) spots[index] = bytes;
    await chunk.writable.abort().catch(() => undefined);
    await mine.removeEntry(`${closed.length}.bin`).catch(() => undefined);
  };

  return {
    folder,
    keep: async (bytes, ownership) => {
      if (released) return;
      const index = spots.length;
      if (onDisk && bytes.byteLength >= DISK_LEAST_BYTES) {
        try {
          const chunk = open ?? (open = await openChunk(mine, closed.length));
          await chunk.writable.write(bytes);
          spots.push({ chunk: closed.length, at: chunk.size, size: bytes.byteLength });
          chunk.unsure.push({ index, bytes, owned: ownership === 'transfer' });
          chunk.size += bytes.byteLength;
          if (chunk.size >= chunkBytes) await close(chunk);
          return;
        } catch {
          // The disk is full or gone: from here on the frames stay in the page.
          onDisk = false;
          await drop();
        }
      }
      if (spots.length === index) spots.push(bytes);
    },
    parts: async () => {
      if (open !== null) {
        try {
          if (open.size > 0) await close(open);
          else await drop();
        } catch {
          await drop();
        }
      }
      const files = await Promise.all(closed.map((file) => file.getFile()));
      const parts: MovPart[] = spots.map((spot) => (spot instanceof Uint8Array ? spot : files[spot.chunk]!.slice(spot.at, spot.at + spot.size)));
      spots = [];
      return parts;
    },
    release: () => {
      if (released) return;
      released = true;
      spots = [];
      const chunk = open;
      open = null;
      void (async () => {
        await chunk?.writable.abort().catch(() => undefined);
        await all.removeEntry(folder, { recursive: true }).catch(() => undefined);
        free();
      })();
    },
  };
}

const unread =
  typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry<() => void>((release) => {
        setTimeout(release, DISK_KEEP_MS);
      })
    : null;

/**
 * Lets the frames go once the page has let go of the movie made of them, and a download it began has had the time a
 * large file's download link is kept. Where the browser cannot say, they stay until the page is gone and a sweep.
 */
export function releaseWhenUnread(movie: Blob, release: () => void): void {
  unread?.register(movie, release);
}
