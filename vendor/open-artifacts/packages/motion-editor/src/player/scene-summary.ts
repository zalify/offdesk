import { useMemo } from 'react';
import { partSceneId, sceneBuildSummary, type SceneBuildSummary } from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';

/** What the working bar shows of a film written scene by scene, or `null` when it is done (or not made of scenes). */
export function useSceneSummary(): SceneBuildSummary | null {
  const scenes = useFilm((s) => s.scenes);
  const reports = useFilm((s) => s.meta?.scenes ?? null);
  const working = useWorking((s) => s.activity === 'working');
  const readOnly = useWorking((s) => !s.canAsk);
  const parts = useFilm((s) => s.clock?.parts ?? null);
  // Scenes hidden or cut away by hand are not played, so they do not count.
  const played = useMemo(() => (parts === null ? null : new Set(parts.flatMap((part) => partSceneId(part) ?? []))), [parts]);
  return useMemo(() => sceneBuildSummary(scenes, reports, working, readOnly, played), [scenes, reports, working, readOnly, played]);
}
