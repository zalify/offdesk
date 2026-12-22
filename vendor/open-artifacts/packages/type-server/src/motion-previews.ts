import { open } from 'node:fs/promises';
import { previewTag, parseFilmAsset } from '@openartifactsai/motion-core';
import { deleteAsset, blobIdOf } from './artifact-files.ts';
import type { ArtifactStore } from './store.ts';
import type { DbHost } from './db-host.ts';

const suffix = Buffer.from('free' + previewTag);

/** Only temporary, tagged MP4 copies are eligible. Ordinary uploads, even if orphaned, are left alone. */
export async function removePreview(store: ArtifactStore, id: string): Promise<boolean> {
  const blob = await store.findBlob(id);
  if (!blob || blob.size < suffix.length + 4 || blob.contentType !== 'video/mp4') return false;
  const file = await open(blob.file, 'r');
  try {
    const end = Buffer.alloc(suffix.length + 4);
    await file.read(end, 0, end.length, blob.size - end.length);
    if (!end.subarray(4).equals(suffix) || end.readUInt32BE() !== end.length) return false;
  } finally {
    await file.close();
  }
  await deleteAsset(store.root, id);
  return true;
}

/** Track the previous preview per asset, including replacements and stopped shares. Check references again after saves settle. */
export class MotionPreviews {
  readonly #store: ArtifactStore;
  readonly #known = new Map<string, string>();
  readonly #pending = new Map<string, NodeJS.Timeout>();
  constructor(store: ArtifactStore) {
    this.#store = store;
  }
  #later(id: string, ms: number): void {
    clearTimeout(this.#pending.get(id));
    const timer = setTimeout(() => {
      this.#pending.delete(id);
      if ([...this.#known.values()].includes(id)) return;
      void removePreview(this.#store, id).catch(() => undefined);
    }, ms);
    timer.unref();
    this.#pending.set(id, timer);
  }
  uploaded(id: string): void {
    this.#later(id, 90_000);
  }
  changed(host: Pick<DbHost, 'get'>, paths: readonly string[]): void {
    for (const path of paths) {
      if (!path.startsWith('assets/')) continue;
      const previous = this.#known.get(path);
      const data = host.get(path);
      const ref = parseFilmAsset(path.slice(7), data)?.local?.preview?.ref;
      const id = blobIdOf(ref);
      if (previous && id !== previous) this.#later(previous, 5000);
      if (id) {
        this.#known.set(path, id);
        clearTimeout(this.#pending.get(id));
        this.#pending.delete(id);
      } else this.#known.delete(path);
    }
  }
}
