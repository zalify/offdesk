import { visibleCaptionIndices } from '@openartifactsai/motion-core';
import { pause, seekTo } from '../engine/actions.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { filmSource } from '../host/live-film.ts';
import { sceneCaptions, takeCaptionList, type SceneCaptions } from './scene-captions.ts';
import { laidNow, laidParts, selectLaid } from '../laid/state.ts';
import { onTimeline } from './timing.ts';

/** Puts the caret in the scene's first caption, or its words field, once the panel shows it: tries for two seconds. */
export function focusCaptions(sceneId: string, tries = 40): void {
  const list = document.querySelector(`[data-captions-of="${CSS.escape(sceneId)}"]`);
  const field = list?.querySelector<HTMLTextAreaElement>('textarea') ?? null;
  if (field !== null) {
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  if (tries > 0) setTimeout(() => focusCaptions(sceneId, tries - 1), 50);
}

/** Pauses in the scene (at its first caption when the playhead is elsewhere) and puts the caret in its captions. */
export function openSceneCaptions(sceneId: string, scene: SceneCaptions): void {
  pause();
  const time = usePlayback.getState().time;
  const part = useFilm.getState().clock?.parts.find((candidate) => candidate.key === sceneId);
  const first = scene.lines[visibleCaptionIndices(scene.lines, scene.clock.span)[0] ?? -1];
  if (part !== undefined && !(time >= part.playStart && time < part.playStart + part.playDur))
    seekTo(first === undefined ? part.playStart : Math.max(part.playStart, onTimeline(scene.clock, first.at)) + 0.02);
  useUi.getState().openPanel(TWEAKS_PANEL);
  focusCaptions(sceneId);
}

/** The scene whose captions Type captions opens: the one at the playhead when it can have captions, else the first that can. */
export function sceneToCaption(): { id: string; scene: SceneCaptions } | null {
  const parts = useFilm.getState().clock?.parts ?? [];
  const time = usePlayback.getState().time;
  const documents = filmSource.documents();
  const here = parts.find((part) => time >= part.playStart && time < part.playStart + part.playDur);
  for (const part of here === undefined ? parts : [here, ...parts]) {
    const scene = part.key === null ? null : sceneCaptions(part.key, part, documents);
    if (scene !== null && part.key !== null) return { id: part.key, scene };
  }
  return null;
}

/**
 * Opens a heard take's words in Tweaks: lets the take go, moves the playhead into the take (to its first caption) when
 * it is elsewhere, and puts the caret in its captions. False when the take is not heard.
 */
export function openTakeCaptions(key: string): boolean {
  const list = takeCaptionList(key, laidNow(), laidParts());
  if (list === null) return false;
  pause();
  selectLaid(null);
  const time = usePlayback.getState().time;
  const start = list.clock.clip.start;
  const end = start + (list.clock.span.to - list.clock.span.from);
  const first = list.lines[visibleCaptionIndices(list.lines, list.clock.span)[0] ?? -1];
  if (!(time >= start && time < end)) seekTo(start + Math.max(0, (first?.at ?? list.clock.span.from) - list.clock.span.from) + 0.02);
  useUi.getState().openPanel(TWEAKS_PANEL);
  focusCaptions(key);
  return true;
}
