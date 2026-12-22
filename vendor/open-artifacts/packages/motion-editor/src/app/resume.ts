import { keepViewRatio, sameFilmView, versionFilmDocuments } from '@openartifactsai/motion-core';
import { play, seekTo, setMuted } from '../engine/actions.ts';
import type { FilmEngine } from '../engine/film-engine.ts';
import { filmSource, storedFilmDocuments } from '../host/live-film.ts';
import { usePanels } from '../panels/registry.ts';
import { selectDuration, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useTimelineView, keepView } from '../timeline/view.ts';
import { showView } from '../versions/lens.ts';
import { useVersions } from '../versions/store.ts';
import { filmLaidOut } from '../versions/use-strip.ts';
import { videoFlags } from '../host/flags.ts';
import { resumePlace, type ResumePlace } from './resume-model.ts';

// A record is consumed by one immediate refresh of this tab and this exact film.
// No input text, credentials, film source or blobs are kept.
const key = () => `motion.resume/${location.pathname}${location.hash}`;
function take(): ResumePlace | null {
  try {
    const raw = sessionStorage.getItem(key());
    sessionStorage.removeItem(key());
    const nav = performance.getEntriesByType('navigation')[0];
    if (!(nav instanceof PerformanceNavigationTiming) || nav.type !== 'reload') return null;
    return resumePlace(raw, Date.now());
  } catch {
    return null;
  }
}
function remember(): void {
  if (useFilm.getState().stage !== 'ready') return;
  const { view, grid } = useVersions.getState();
  const { time, playing, muted } = usePlayback.getState();
  const { zoom, offset } = useTimelineView.getState();
  const { panel } = useUi.getState();
  const el = document.activeElement;
  const focus = el instanceof HTMLButtonElement && !el.closest('[role=dialog],[role=menu],[data-toast]') ? el.getAttribute('aria-label') : null;
  const snapshot: ResumePlace = {
    ...view,
    grid,
    time,
    playing,
    muted,
    zoom,
    offset,
    panel,
    focus: focus?.slice(0, 160) ?? null,
    at: Date.now(),
  };
  try {
    sessionStorage.setItem(key(), JSON.stringify(snapshot));
  } catch {
    /* Private windows can have storage disabled. */
  }
}

export function resumeOnReload(engine: FilmEngine): () => void {
  if (!videoFlags().smoothRestart || location.hash.startsWith('#render') || location.hash.startsWith('#inline')) return () => {};
  let saved = take();
  const drop = () => {
    saved = null;
  };
  let frame = 0;
  const apply = () => {
    if (!saved || !filmSource.loaded()) return;
    const { version, ratio } = saved;
    const { versions } = useVersions.getState();
    const flags = videoFlags();
    if ((version !== null && (!flags.versions || !versions.records.some((item) => item.id === version))) || (ratio !== null && !flags.ratios))
      return drop();
    const next = keepViewRatio(versionFilmDocuments(storedFilmDocuments(), version, versions), { version, ratio });
    if (!sameFilmView(saved, next)) return drop();
    showView(next);
  };
  apply();
  const unsubscribe = filmSource.subscribe(apply);
  const stop = engine.onStageMessage((message) => {
    if (message.type !== 'ready' || !saved) return;
    const previous = saved;
    drop();
    const film = useFilm.getState();
    if (!sameFilmView(useVersions.getState().view, previous)) return;
    const total = selectDuration(film);
    setMuted(previous.muted);
    seekTo(Math.min(total, previous.time));
    useTimelineView.getState().set(keepView(previous, total));
    if (previous.grid && (filmLaidOut() || useVersions.getState().versions.records.length > 0)) useVersions.setState({ grid: true });
    if (previous.panel && usePanels.getState().panels.some((p) => p.id === previous.panel && (!p.when || p.when(film))))
      useUi.getState().openPanel(previous.panel);
    if (previous.playing && previous.time < total) play();
    if (previous.focus)
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== document.body || !document.hasFocus()) return;
        const candidates = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-label]')).filter(
          (b) => b.offsetWidth && b.ariaLabel === previous.focus && !b.disabled,
        );
        if (candidates.length === 1) candidates[0]?.focus({ preventScroll: true });
      });
  });
  window.addEventListener('pagehide', remember);
  window.addEventListener('keydown', drop, true);
  window.addEventListener('pointerdown', drop, true);
  return () => {
    unsubscribe();
    stop();
    cancelAnimationFrame(frame);
    window.removeEventListener('pagehide', remember);
    window.removeEventListener('keydown', drop, true);
    window.removeEventListener('pointerdown', drop, true);
  };
}
