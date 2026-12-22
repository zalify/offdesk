import { BUILT_IN_THEME_MAP, type DocTheme } from '@openartifactsai/docs-core';
import type { DocProject } from '@openartifactsai/runtime/doc-api';

export function initialTheme(
  project: Pick<DocProject, 'head' | 'created' | 'display'>,
  since: number,
  id: string | null,
  saved: readonly DocTheme[],
): DocTheme | null {
  if (!id || id === 'original' || !Number.isFinite(since) || since <= 0) return null;
  // Creating from text writes the first tab after the empty manifest.
  if (project.head > 2 || !project.created || !(Date.parse(project.created) >= since)) return null;
  if (project.display && Object.keys(project.display).length) return null;
  const preset = BUILT_IN_THEME_MAP.get(id);
  return preset ? { id, name: preset.name } : saved.find(theme => theme.id === id) ?? null;
}
