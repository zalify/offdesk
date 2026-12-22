import { renderVisual, type RenderedVisual } from '@openartifactsai/docs-core';
import type { DocStore } from './store.ts';

/** Resolve only a published figure, once per file. The doc on disk may have changed outside the editor. */
export function publishedVisuals(store: DocStore): (ref: string) => RenderedVisual | null {
  const cache = new Map<string, RenderedVisual | null>();
  const visuals = store.manifest.visuals;
  return ref => {
    if (!visuals || !ref.startsWith('node/')) return null;
    const id = ref.slice(5);
    if (!Object.hasOwn(visuals, id)) return null;
    const entry = visuals[id];
    if (entry?.id !== id || !entry.visual || !Number.isSafeInteger(entry.pub) || entry.pub < 1) return null;
    if (!cache.has(id)) {
      try {
        cache.set(id, renderVisual(entry.visual));
      } catch {
        cache.set(id, null);
      }
    }
    return cache.get(id) ?? null;
  };
}
