import { normalizeTokens, parseTokensFile, type NormalizedTokens } from '@openartifactsai/design-system-core';
import { serializeAnchor, type SystemItem } from './comment-anchors.ts';
import type { SectionId } from '../state/view.ts';

export interface ActivityTarget {
  section: SectionId;
  /** Serialized item identity, not a selector. */
  item?: string;
}

function tokenChanges(before: NormalizedTokens, after: NormalizedTokens): ActivityTarget[] {
  const changes: ActivityTarget[] = [];
  function compare(section: SectionId, family: string, old: { name: string }[], next: { name: string }[]) {
    const previous = new Map(old.map((row) => [row.name, row]));
    for (const row of next) {
      if (JSON.stringify(previous.get(row.name)) !== JSON.stringify(row)) {
        const target: SystemItem = family === 'type' ? { kind: 'style', name: row.name } : { kind: 'token', family, name: row.name };
        changes.push({ section, item: serializeAnchor(target) });
      }
      previous.delete(row.name);
    }
    if (previous.size) changes.push({ section });
  }

  compare('colors', 'color', before.colors, after.colors);
  compare('spacing', 'spacing', before.spacing, after.spacing);
  compare('radius', 'radius', before.radius, after.radius);
  compare('shadow', 'shadow', before.shadows, after.shadows);
  compare('typography', 'type', before.groups.flatMap((group) => group.styles), after.groups.flatMap((group) => group.styles));
  const extras = new Map(before.extras.map(({ key, tokens }) => [key, tokens]));
  for (const { key, tokens } of after.extras) compare(`family:${key}`, key, extras.get(key) ?? [], tokens);
  if (JSON.stringify([before.families, before.fonts]) !== JSON.stringify([after.families, after.fonts])) changes.push({ section: 'typography' });
  return changes;
}

/** Attribute changes to the editing surface. Generated output needs no separate highlight. */
export function activityTargets(path: string, before: string | undefined, after: string | null): ActivityTarget[] {
  if (path === 'tokens.json') {
    const old = parseTokensFile(before);
    const next = parseTokensFile(after ?? undefined);
    if (old.error || next.error) return [{ section: 'files' }];
    return tokenChanges(normalizeTokens(old.raw).tokens, normalizeTokens(next.raw).tokens);
  }
  if (path === 'tokens.css' || path === 'manifest.json' || path.startsWith('api/')) return [];
  const component = /^components\/([^/]+)\//.exec(path)?.[1];
  if (component === 'Cover') return [{ section: 'overview' }];
  if (component && component !== 'lib') return [{ section: 'components', item: serializeAnchor({ kind: 'component', name: component }) }];
  if (path.startsWith('components/')) return [{ section: 'components' }];
  if (path.startsWith('assets/')) return [{ section: 'assets', item: serializeAnchor({ kind: 'asset', name: path.slice(7) }) }];
  if (path.startsWith('fonts/')) return [{ section: 'typography' }];
  if (/\.md$/i.test(path)) return [{ section: 'overview', item: serializeAnchor({ kind: 'section', name: path }) }];
  if (path === 'design-system.json') return [{ section: 'overview' }];
  return [{ section: 'files' }];
}

/** Do not cover an entire grid with highlights when a batch changes a whole family. */
export function groupTargets(changes: ActivityTarget[]): ActivityTarget[] {
  const bySection = new Map<SectionId, Set<string>>();
  for (const { section, item } of changes) {
    const rows = bySection.get(section) ?? new Set<string>();
    if (item) rows.add(item);
    bySection.set(section, rows);
  }
  const result: ActivityTarget[] = [];
  for (const [section, rows] of bySection) {
    if (!rows.size || rows.size > 4) result.push({ section });
    else for (const item of rows) result.push({ section, item });
  }
  return result;
}
