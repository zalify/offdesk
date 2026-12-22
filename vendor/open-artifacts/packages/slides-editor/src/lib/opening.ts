/**
 * A small, single-use cache filled while the view is being downloaded.
 * The host still authorizes every read. Only a second listing and a digest
 * of the bytes can confirm a hit.
 */
import type { ArtifactCapability, FileEntry, FileListing } from '@openartifactsai/runtime';

type ReadAhead = Pick<ArtifactCapability, 'id' | 'list' | 'readBytes'>;
type Reader = Pick<ArtifactCapability, 'id' | 'list' | 'title' | 'readText'>;
interface Candidate {
  meta: FileEntry;
  value: Promise<string | undefined>;
}
const INDEX = 'project/deck.json';
const SHEET = 'project/deck.css';

export function smallFiles(files: FileListing): string[] {
  if (!Object.hasOwn(files, INDEX)) return [];
  const pages = Object.keys(files).filter(path => /^project\/slides\/[\w-]{1,64}\.html$/.test(path));
  pages.sort((a, b) => files[a]!.size - files[b]!.size);
  let room = 64 * 1024;
  const selected: string[] = [];
  for (const path of [INDEX, SHEET, ...pages]) {
    if (selected.length === 64) break;
    const entry = files[path];
    if (!entry || !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > room || !/^[a-f\d]{64}$/.test(entry.sha256)) continue;
    room -= entry.size;
    selected.push(path);
  }
  return selected;
}

export class OpeningFiles {
  private files = new Map<string, Candidate>();
  private stopped = false;
  private owner?: string;
  private lifetime?: ReturnType<typeof setTimeout>;
  private cancel = new Set<() => void>();

  async start(host: ReadAhead, deadline = 4000): Promise<void> {
    if (this.stopped || this.owner || !globalThis.crypto?.subtle) return;
    this.owner = host.id;
    this.lifetime = setTimeout(this.close, 30_000);
    const files = await host.list().catch(() => undefined);
    if (!files || this.stopped) return;
    for (const path of smallFiles(files)) {
      const meta = { ...files[path]! };
      const value = new Promise<string | undefined>(resolve => {
        let settled = false;
        const done = (text?: string) => {
          if (settled) return;
          settled = true;
          this.cancel.delete(drop);
          clearTimeout(timeout);
          resolve(text);
        };
        const drop = () => done();
        const timeout = setTimeout(drop, deadline);
        this.cancel.add(drop);
        void (async () => {
          const bytes = await host.readBytes(path);
          if (settled || bytes.byteLength !== meta.size) return drop();
          const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes));
          const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
          if (settled || hex !== meta.sha256) return drop();
          done(new TextDecoder().decode(bytes));
        })().catch(drop);
      });
      this.files.set(path, { meta, value });
    }
  }

  close = (): void => {
    this.stopped = true;
    clearTimeout(this.lifetime);
    this.files.clear();
    for (const drop of this.cancel) drop();
  };

  /** Use ordinary reads for renamed or changed files, failed digests, expiry and subsequent attempts. */
  reader(host: Reader, hooks?: { listing(files: FileListing): void; file(path: string, text: string): void }): Omit<Reader, 'id'> {
    let listing: FileListing = {};
    return {
      title: () => host.title(),
      list: async () => {
        listing = await host.list();
        hooks?.listing(listing);
        return listing;
      },
      readText: async path => {
        const item = this.files.get(path);
        this.files.delete(path);
        const fresh = listing[path];
        const hit = item && fresh && this.owner === host.id && fresh.size === item.meta.size && fresh.sha256 === item.meta.sha256 ? await item.value : undefined;
        const text = hit ?? await host.readText(path);
        hooks?.file(path, text);
        return text;
      },
    };
  }
}

export const openingFiles = new OpeningFiles();
