import { formatKib, formatMib, storeBytes } from './json.ts';
import { MAX_DOC_BYTES, collectionBudget } from './limits.ts';

/** The collection a document path is in: every segment but the last (`modules/scenes` → `modules`). */
export function collectionOfPath(path: string): string {
  const at = path.lastIndexOf('/');
  return at === -1 ? '' : path.slice(0, at);
}

// The page measures on every change; its documents are not changed in place, so each one is measured once.
const measured = new WeakMap<object, number>();

/** {@link storeBytes}, remembered for a document object. */
function bytesOf(value: unknown): number {
  if (typeof value !== 'object' || value === null) return storeBytes(value);
  let bytes = measured.get(value);
  if (bytes === undefined) {
    bytes = storeBytes(value);
    measured.set(value, bytes);
  }
  return bytes;
}

/** One document a write changes: what it holds now and after (`undefined`: none). */
export interface StoreChange {
  path: string;
  before: unknown;
  after: unknown;
}

/** A collection a change would leave over its budget: which, and how much it would hold. */
export interface CollectionOverrun {
  collection: string;
  bytes: number;
  budget: number;
}

/**
 * The first collection these changes grow past its budget (see {@link collectionBudget}), or null. `total` gives a
 * collection's size now, in the store's measure. A collection already over its budget may still shrink or keep its
 * size, so a person can always delete their way back under it.
 */
export function collectionOverrun(changes: Iterable<StoreChange>, total: (collection: string) => number): CollectionOverrun | null {
  const growth = new Map<string, number>();
  for (const { path, before, after } of changes) {
    const collection = collectionOfPath(path);
    const delta = (after === undefined ? 0 : bytesOf(after)) - (before === undefined ? 0 : bytesOf(before));
    growth.set(collection, (growth.get(collection) ?? 0) + delta);
  }
  for (const [collection, delta] of growth) {
    if (delta <= 0) continue;
    const bytes = total(collection) + delta;
    const budget = collectionBudget(collection);
    if (bytes > budget) return { collection, bytes, budget };
  }
  return null;
}

/**
 * Why the store would refuse these changes of the page's documents, or null: a document that grows past
 * {@link MAX_DOC_BYTES}, or a collection that grows past its budget. `null` in `changes` deletes.
 */
export function storeWriteRefusal(documents: ReadonlyMap<string, unknown>, changes: ReadonlyMap<string, unknown>): string | null {
  const list: StoreChange[] = [];
  for (const [path, data] of changes) {
    const before = documents.get(path);
    const after = data === null ? undefined : data;
    if (after !== undefined) {
      const bytes = bytesOf(after);
      if (bytes > MAX_DOC_BYTES && bytes > (before === undefined ? 0 : bytesOf(before))) return `${path} would pass ${MAX_DOC_BYTES / 1024} KiB`;
    }
    list.push({ path, before, after });
  }
  let totals: Map<string, number> | null = null;
  const overrun = collectionOverrun(list, (collection) => {
    if (totals === null) {
      totals = new Map();
      for (const [path, data] of documents) {
        const of = collectionOfPath(path);
        totals.set(of, (totals.get(of) ?? 0) + bytesOf(data));
      }
    }
    return totals.get(collection) ?? 0;
  });
  return overrun === null ? null : `the ${overrun.collection} collection would pass its ${formatMib(overrun.budget)} budget`;
}

/** What an agent is told when its batch would grow a collection past its budget. */
export function collectionOverrunMessage(overrun: CollectionOverrun): string {
  const which = overrun.budget !== collectionBudget('') ? `a ${overrun.collection}` : 'a';
  return (
    `${overrun.collection} would hold ${formatKib(overrun.bytes)}; the store refuses ${which} collection over ${formatMib(overrun.budget)}. ` +
    'Shrink or drop a document; an image or font is an upload, not a data: URI.'
  );
}
