import { readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { BLOB_ID_PATTERN, PICTURE_TAG } from '@openartifactsai/motion-core';
import { deleteAsset } from './artifact-files.ts';
import type { DbHost } from './db-host.ts';
import { sha256, writeAtomic, type ArtifactStore } from './store.ts';

const folder = '_agent/motion-pictures';
const limit = 600000;
const header = Buffer.from(PICTURE_TAG);
type Host = Pick<DbHost, 'get' | 'write'>;

function isSheet(bytes: Buffer): boolean {
  return (
    bytes.length > 6 + header.length &&
    bytes.length <= 900 * 1024 &&
    bytes.readUInt32BE() === 0xffd8fffe &&
    bytes.readUInt16BE(4) === header.length + 2 + 32 &&
    bytes.subarray(6, 6 + header.length).equals(header)
  );
}

/** A file uploaded again as an ordinary asset, or adopted by a film document, outlives its contact sheet. */
export function keepMotionPicture(store: ArtifactStore, id: string): void {
  if (!BLOB_ID_PATTERN.test(id)) return;
  try {
    unlinkSync(store.resolve(`${folder}/${id}`, false));
  } catch {
    /* No active lease. */
  }
}

/** Leases survive a restart. Only a tagged, unmodified JPEG with a matching lease can expire. */
export class MotionPictures {
  readonly #store: ArtifactStore;
  readonly #host: Host;
  readonly #pending = new Map<string, NodeJS.Timeout>();
  constructor(store: ArtifactStore, host: Host) {
    this.#store = store;
    this.#host = host;
  }

  start(): void {
    let ids: string[];
    try {
      ids = readdirSync(this.#store.resolve(folder));
    } catch {
      return;
    }
    for (const id of ids) {
      if (!BLOB_ID_PATTERN.test(id)) continue;
      const expires = this.#deadline(id);
      if (expires !== null) this.#watch(id, Math.max(0, Math.min(limit, expires - Date.now())));
    }
  }
  stop(): void {
    for (const timer of this.#pending.values()) clearTimeout(timer);
    this.#pending.clear();
  }
  #deadline(id: string): number | null {
    try {
      const end = Number(readFileSync(this.#store.resolve(`${folder}/${id}`), 'utf8'));
      return Number.isSafeInteger(end) ? end : null;
    } catch {
      return null;
    }
  }
  #watch(id: string, ms: number): void {
    clearTimeout(this.#pending.get(id));
    const timer = setTimeout(() => {
      void this.expire(id).catch(() => {});
    }, ms);
    timer.unref();
    this.#pending.set(id, timer);
  }
  async uploaded(id: string, bytes: Buffer): Promise<void> {
    if (!isSheet(bytes) || sha256(bytes).slice(0, 32) !== id) return;
    await writeAtomic(this.#store.resolve(`${folder}/${id}`, false), String(Date.now() + limit));
    this.#watch(id, limit);
  }
  changed(paths: readonly string[]): void {
    if (!this.#pending.size) return;
    for (const path of paths) {
      if (path.startsWith('look/')) continue;
      const data = JSON.stringify(this.#host.get(path));
      for (const id of this.#pending.keys())
        if (data.includes(id)) {
          clearTimeout(this.#pending.get(id));
          this.#pending.delete(id);
          keepMotionPicture(this.#store, id);
        }
    }
  }
  async expire(id: string, now = Date.now()): Promise<boolean> {
    if (!BLOB_ID_PATTERN.test(id)) return false;
    const deadline = this.#deadline(id);
    if (deadline === null || deadline > now) return false;
    clearTimeout(this.#pending.get(id));
    this.#pending.delete(id);
    const blob = await this.#store.findBlob(id);
    if (!blob || blob.size > 900 * 1024 || blob.contentType !== 'image/jpeg') {
      keepMotionPicture(this.#store, id);
      return false;
    }
    const data = await readFile(blob.file);
    if (!isSheet(data) || sha256(data).slice(0, 32) !== id || deadline !== this.#deadline(id)) return false;
    const seen = this.#host.get('look/seen');
    if (seen && (seen.picture === id || (Array.isArray(seen.pictures) && seen.pictures.includes(id)))) {
      const others = Array.isArray(seen.pictures) ? seen.pictures.filter((n) => n !== id) : [];
      this.#host.write(
        [{ op: 'set', path: 'look/seen', data: { ...seen, picture: others[0] ?? null, pictures: others, expired: true } }],
        'owner',
      );
    }
    try {
      await deleteAsset(this.#store.root, id);
      return true;
    } finally {
      keepMotionPicture(this.#store, id);
    }
  }
}
