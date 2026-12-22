import type { RecutEntry, RecutRecord, ScenePlace } from './recut.ts';

/** Positions count against a list that includes split pieces and hidden scenes.
 * A change in relative source order supersedes a drag. Extra scenes stay with their left
 * neighbor, except for a prefix or suffix, which stays at the corresponding end. */
export function placedSceneIds(keys: readonly string[], record: RecutRecord): string[] {
  const marks = new Map<string, ScenePlace>();
  for (const row of record.scenes) if (row.target.by === 'id' && row.place) marks.set(row.target.id, row.place);
  const known = keys.filter((key) => marks.has(key));
  if (known.length < 2 || known.some((key, i) => i && marks.get(known[i - 1]!)!.was > marks.get(key)!.was)) return [...keys];
  const start = keys.indexOf(known[0]!);
  const end = keys.lastIndexOf(known.at(-1)!);
  const groups = new Map<string, string[]>();
  let current: string[] = [];
  for (const key of keys.slice(start, end + 1)) {
    if (marks.has(key)) {
      current = [];
      groups.set(key, current);
    }
    current.push(key);
  }
  known.sort((a, b) => marks.get(a)!.v - marks.get(b)!.v);
  return [...keys.slice(0, start), ...known.flatMap((k) => groups.get(k)!), ...keys.slice(end + 1)];
}

export function inPlayOrder<T>(items: readonly T[], record: RecutRecord, identify: (item: T) => string | null): T[] {
  if (!record.scenes.some((row) => row.place)) return items.slice();
  const lookup = new Map(items.map((item) => [identify(item), item]));
  if (lookup.size !== items.length || lookup.has(null)) return items.slice();
  const keys = [...lookup.keys()].filter((key): key is string => key !== null);
  return placedSceneIds(keys, record).map((k) => lookup.get(k)!);
}

/** Store a permutation, keeping all independent edits. Moving everything home removes the positions. */
export function setSceneOrder(record: RecutRecord, source: readonly string[], next: readonly string[]): RecutRecord {
  const indices = new Map(next.map((id, i) => [id, i]));
  if (
    source.length !== next.length ||
    indices.size !== next.length ||
    new Set(source).size !== source.length ||
    source.some((k) => !indices.has(k))
  )
    return record;
  const changed = source.some((k, i) => next[i] !== k);
  const marks = new Map<string, ScenePlace>();
  if (changed) source.forEach((key, i) => marks.set(key, { was: i, v: indices.get(key)! }));
  const scenes: RecutEntry[] = [];
  for (const row of record.scenes) {
    const { place: _place, ...original } = row;
    const rest: RecutEntry = original;
    const { target } = rest;
    if (target.by === 'id' && marks.has(target.id)) {
      rest.place = marks.get(target.id)!;
      marks.delete(target.id);
    }
    if (Object.keys(rest).length > 1) scenes.push(rest);
  }
  for (const [id, place] of marks) scenes.push({ target: { by: 'id', id }, place });
  return { ...record, scenes };
}

/** Move a visible piece before another, without discarding the hidden ones between them. */
export function placeScene(record: RecutRecord, source: readonly string[], key: string, before: string | null): RecutRecord {
  const order = placedSceneIds(source, record).filter((id) => id !== key);
  if (!source.includes(key) || (before !== null && !order.includes(before))) return record;
  order.splice(before === null ? order.length : order.indexOf(before), 0, key);
  return setSceneOrder(record, source, order);
}

/** Canonicalize after a split, or when other edits changed the scene list. */
export function alignSceneOrder(record: RecutRecord, source: readonly string[]): RecutRecord {
  if (!record.scenes.some((r) => r.place)) return record;
  return setSceneOrder(record, source, placedSceneIds(source, record));
}
