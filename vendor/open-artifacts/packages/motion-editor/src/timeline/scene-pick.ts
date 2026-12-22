/**
 * The scene picked on the timeline. A click on a card picks its scene; the pick shows once the playhead is in that
 * scene, and lasts until the playhead leaves it, a press lands elsewhere on the picture or the timeline, Escape is
 * pressed over the timeline, or something else on the page is picked. With no pick, no card shows as picked.
 */

import { isComposingKey } from '@openartifactsai/ui';
import { create } from 'zustand';
import { useLaidUi } from '../laid/state.ts';
import { OPEN_POPUP } from '../layers/press-away.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useTitles } from '../titles/store.ts';
import { pickAfterMove, type PickedScene } from './pick-rules.ts';

interface ScenePick {
  picked: PickedScene;
}

export const useScenePick = create<ScenePick>()(() => ({ picked: null }));

/** Presses here leave the pick as it is: the cards themselves and the clip sound row. */
const KEEPS = '[data-scene-button], [data-laid-row="clip-sound"] button';
/** Presses here, or on anything not a control, end it. */
const CLEARS = '[data-timeline-window], [data-video-stage]';
const CONTROLS = 'button, a, input, select, textarea, [role="slider"], [role="separator"], [role="complementary"], [role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="tooltip"]';

export function pickScene(key: string): void {
  const now = useScenePick.getState().picked;
  if (now?.key !== key) useScenePick.setState({ picked: { key, reached: false } });
}

export const unpickScene = (): void => {
  if (useScenePick.getState().picked !== null) useScenePick.setState({ picked: null });
};

const partAt = (parts: readonly { playStart: number; playDur: number }[], time: number): number => parts.findIndex((part, i) => time < part.playStart + part.playDur || i === parts.length - 1);

export function watchScenePick(): () => void {
  const settle = (): void => {
    const picked = useScenePick.getState().picked;
    if (picked === null || usePlayback.getState().playing) return;
    const parts = useFilm.getState().clock?.parts ?? [];
    const next = pickAfterMove(picked, parts, partAt(parts, usePlayback.getState().time));
    if (next !== picked) useScenePick.setState({ picked: next });
  };
  const stops = [
    usePlayback.subscribe((state, before) => {
      if (state.time !== before.time || state.playing !== before.playing) settle();
    }),
    useFilm.subscribe((state, before) => {
      if (state.clock !== before.clock) settle();
    }),
    useLaidUi.subscribe((state, before) => {
      if (state.selected !== before.selected && state.selected !== null) unpickScene();
    }),
    useTitles.subscribe((state, before) => {
      if (state.picked !== before.picked && state.picked !== null) unpickScene();
    }),
  ];
  const down = (event: PointerEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (useScenePick.getState().picked === null || target === null || event.button !== 0 || document.querySelector(OPEN_POPUP) !== null) return;
    if (target.closest(KEEPS) !== null) return;
    if (target.closest(CLEARS) !== null || target.closest(CONTROLS) === null) unpickScene();
  };
  const key = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isComposingKey(event)) return;
    if (useScenePick.getState().picked === null || document.querySelector(OPEN_POPUP) !== null || document.fullscreenElement !== null) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || (target !== document.body && target.closest('[data-timeline-window]') === null)) return;
    unpickScene();
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('keydown', key);
  return () => {
    for (const stop of stops) stop();
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('keydown', key);
  };
}
