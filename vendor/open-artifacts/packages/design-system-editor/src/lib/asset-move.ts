/** Plan one batch for tiles picked from any number of groups. */
import { assetGroupKey, isAssetGroupName, pathProblem, type AssetGroup, type AssetItem } from '@openartifactsai/design-system-core';

interface CurrentGroup {
  name: string;
  items: readonly AssetItem[];
}

type SelectionMove = { error: 'name' | 'collision' | 'stale' } | {
  moves: Map<string, string>;
  groups: string[];
  assetGroups: Record<string, AssetGroup>;
};

/** Validate against the current files, including uploads that also have a physical copy.
 * Nothing is published unless every item has a distinct destination. */
export function planSelectionMove(
  entries: Record<string, AssetGroup>, order: readonly string[], current: readonly CurrentGroup[],
  selection: readonly AssetItem[], to: string, create: boolean,
): SelectionMove {
  if (!isAssetGroupName(to) || pathProblem(`assets/${to}/file`)) return { error: 'name' };
  const target = current.find((group) => group.name === to);
  if (target && create) return { error: 'collision' };
  if (!target && !create) return { error: 'stale' };
  const moves = new Map<string, string>();
  const names = new Set(target?.items.map((item) => item.name));
  const items = new Map(current.flatMap((group) => group.items.map((item) => [`${group.name}/${item.name}`, item] as const)));
  const sources = new Map<string, Set<string>>();
  for (const item of selection) {
    const { name, group } = item;
    const now = items.get(`${group}/${name}`);
    if (!now || now.path !== item.path || now.blob !== item.blob) return { error: 'stale' };
    if (group === to) continue;
    if (names.has(name)) return { error: 'collision' };
    const path = `assets/${to}/${name}`;
    if (pathProblem(path)) return { error: 'name' };
    names.add(name);
    if (item.path) moves.set(item.path, path);
    const picked = sources.get(group) ?? new Set<string>();
    sources.set(group, picked.add(name));
  }
  if (!sources.size) return { error: 'stale' };

  const groups = { ...entries };
  const destination = assetGroupKey(groups, to);
  const files = { ...groups[destination]?.files };
  for (const [source, picked] of sources) {
    const key = assetGroupKey(groups, source);
    const original = groups[key];
    const rest = { ...original?.files };
    for (const [id, file] of Object.entries(rest)) {
      if (!picked.has(file.name)) continue;
      if (Object.hasOwn(files, id)) return { error: 'collision' };
      files[id] = file;
      delete rest[id];
    }
    groups[key] = { ...original, name: source, files: rest, order: (original?.order ?? []).filter((entry) => !picked.has(entry)) };
  }
  groups[destination] = { ...groups[destination], name: to, files, order: [...names] };
  return { moves, groups: [...new Set([...order, destination])], assetGroups: groups };
}
