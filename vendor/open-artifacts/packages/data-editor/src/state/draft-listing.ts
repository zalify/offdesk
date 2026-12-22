import type { DbCapability, DbChangeEvent, DbDocument, DbListing, JsonRecord } from '@openartifactsai/runtime';

export interface DraftListing {
  refresh(): void;
  /** Keep a change for the read in progress. Otherwise the caller applies it immediately. */
  buffer(event: DbChangeEvent, path: string): boolean;
  stop(): void;
}

interface Change {
  data: JsonRecord | null;
  event: Pick<DbChangeEvent, 'epoch' | 'seq'>;
}

/** The page can receive a deletion or a later edit before the first response or while reconnecting. */
export function readCollections(
  store: DbCapability,
  paths: readonly string[],
  current: () => object,
  accept: (documents: DbDocument[]) => void,
  delays: readonly number[],
): DraftListing {
  let pending: Map<string, Change> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const seen = new Map<string, { epoch: string; seq: number }>();
  let attempt = 0;
  let stopped = false;

  async function list(path: string): Promise<DbListing> {
    return store.listing ? store.listing(path) : { documents: await store.list(path) };
  }

  function refresh(): void {
    if (stopped) return;
    clearTimeout(timer);
    const before = current();
    const edits = new Map<string, Change>();
    pending = edits;
    void Promise.all(paths.map(list)).then((batches) => {
      if (edits !== pending) return;
      // The store does not echo local writes. If one landed, read back its receipt along with the other edits.
      if (before !== current()) return refresh();
      const documents = new Map<string, JsonRecord>();
      seen.clear();
      batches.forEach(({ epoch, seq, documents: rows }, index) => {
        if (epoch !== undefined && seq !== undefined) seen.set(paths[index]!, { epoch, seq });
        for (const { path, data } of rows) documents.set(path, data);
      });
      for (const [path, { data, event }] of edits) {
        const collection = path.slice(0, path.lastIndexOf('/'));
        const batch = batches[paths.indexOf(collection)];
        if (!batch) continue;
        if (event.epoch && batch.epoch && event.epoch !== batch.epoch) return refresh();
        if (event.epoch && event.epoch === batch.epoch && event.seq !== undefined && batch.seq !== undefined && event.seq <= batch.seq) continue;
        if (data === null) documents.delete(path);
        else documents.set(path, data);
      }
      pending = null;
      attempt = 0;
      accept(Array.from(documents, ([path, data]) => ({ path, data })));
    }, () => {
      if (edits === pending) timer = setTimeout(refresh, delays[Math.min(attempt++, delays.length - 1)]);
    });
  }

  refresh();
  return {
    refresh,
    buffer(event, path) {
      if (!pending) {
        const read = seen.get(path.slice(0, path.lastIndexOf('/')));
        return read !== undefined && event.epoch === read.epoch && event.seq !== undefined && event.seq <= read.seq;
      }
      const { changes, ...order } = event;
      pending.set(path, { data: changes[path] ?? null, event: order });
      return true;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      pending = null;
    },
  };
}
