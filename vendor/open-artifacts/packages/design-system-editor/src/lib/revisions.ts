/** One outstanding revision per path. Two requests for the same hash can
 * still refer to different file contents if the file was changed back. */
interface Revision {
  hash: string | null;
  failed: boolean;
  retries: number;
  timer?: ReturnType<typeof setTimeout>;
}

type Read = (path: string, hash: string | null, current: () => boolean) => Promise<void>;
const waits = [300, 600, 1000, 2000, 4000];

export class Revisions {
  private readonly paths = new Map<string, Revision>();
  private readonly read: Read;
  private readonly report: (state: 'idle' | 'reading' | 'failed') => void;

  constructor(read: Read, report: (state: 'idle' | 'reading' | 'failed') => void) {
    this.read = read;
    this.report = report;
  }

  has(path: string): boolean { return this.paths.has(path); }
  get pending(): boolean { return this.paths.size > 0; }

  /** Register the whole batch before any of its reads can trigger a save. */
  async update(changes: Record<string, string | null>): Promise<void> {
    const incoming = Object.entries(changes).map(([path, hash]) => {
      clearTimeout(this.paths.get(path)?.timer);
      const revision: Revision = { hash, failed: false, retries: 0 };
      this.paths.set(path, revision);
      return [path, revision] as const;
    });
    this.publish();
    await Promise.all(incoming.map(([path, revision]) => this.run(path, revision)));
  }

  async retry(): Promise<void> {
    await Promise.all([...this.paths].filter(([, r]) => r.failed).map(([path, r]) => {
      clearTimeout(r.timer);
      r.retries = 0;
      return this.run(path, r);
    }));
  }

  /** Invalidate callbacks, saving the latest revision for when preview ends. */
  take(): Record<string, string | null> {
    const held: Record<string, string | null> = {};
    for (const [path, revision] of this.paths) {
      clearTimeout(revision.timer);
      held[path] = revision.hash;
    }
    this.paths.clear();
    this.publish();
    return held;
  }

  private async run(path: string, revision: Revision): Promise<void> {
    const current = () => this.paths.get(path) === revision;
    if (!current()) return;
    const retrying = revision.failed;
    revision.failed = false;
    try {
      await this.read(path, revision.hash, current);
      if (current()) this.paths.delete(path);
    } catch {
      if (!current()) return;
      revision.failed = true;
      const delay = waits[revision.retries++];
      if (delay !== undefined) revision.timer = setTimeout(() => void this.run(path, revision), delay);
    }
    if (current() || retrying || !this.paths.size) this.publish();
  }

  private publish(): void {
    this.report(!this.paths.size ? 'idle' : [...this.paths.values()].some((r) => r.failed) ? 'failed' : 'reading');
  }
}
