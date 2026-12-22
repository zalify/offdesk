import { videoFlags } from '../host/flags.ts';
import { createElement, type ReactElement } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight } from 'lucide-react';
import { MenuItem } from '@openartifactsai/ui';
import { shortcuts } from '../keyboard/registry.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { partAt } from '../tweaks/scene-place.ts';
import { focusedScenePart, moveScene } from './move-scene.ts';
import { mayMoveToOwnRow, moveToOwnRow } from './own-row.ts';
import { registerSceneMenuItem, type SceneMenuContext } from './scene-menu.ts';
import * as words from './words.ts';

/** After the name, length and speed. */
const MOVE_MENU_ORDER = 40;

/** Moves the scene; once it lands, the playhead goes with it, so the next press moves it again. */
function moveAndFollow(index: number, step: -1 | 1): void {
  const parts = useFilm.getState().clock?.parts ?? [];
  if (parts[index] === undefined || parts[index + step] === undefined) return;
  moveScene(index, step);
}

function MoveItems({ span }: SceneMenuContext): ReactElement | null {
  const count = useFilm((s) => s.clock?.parts.length ?? 0);
  if (span.key === null) return null;
  return (
    <>
      {span.index > 0 ? (
        <MenuItem icon={<ArrowLeft className="size-4" />} shortcut="⌥⇧←" onSelect={() => moveAndFollow(span.index, -1)}>
          {words.MOVE_EARLIER}
        </MenuItem>
      ) : null}
      {span.index < count - 1 ? (
        <MenuItem icon={<ArrowRight className="size-4" />} shortcut="⌥⇧→" onSelect={() => moveAndFollow(span.index, 1)}>
          {words.MOVE_LATER}
        </MenuItem>
      ) : null}
      {mayMoveToOwnRow(span.index) ? (
        <MenuItem icon={<ArrowDown className="size-4" />} onSelect={() => moveToOwnRow(span.index)}>
          {words.MOVE_TO_OWN_ROW}
        </MenuItem>
      ) : null}
    </>
  );
}

/** The scene whose card has focus, else the one at the playhead. */
const movingPart = (): number => focusedScenePart() ?? partAt(useFilm.getState().clock?.parts ?? [], usePlayback.getState().time);
const hasScenes = (): boolean => (useFilm.getState().clock?.parts.length ?? 0) > 1;

/** Move earlier / later in the scene menu and on Alt+Shift+Left / Right, while `timeline.move` is on. */
export function installSceneMoves(): () => void {
  if (!videoFlags().moveScenes) return () => undefined;
  const stops = [
    registerSceneMenuItem({ id: 'scene-move', order: MOVE_MENU_ORDER, writes: true, render: (context) => createElement(MoveItems, context) }),
    shortcuts.register({ id: 'scene-earlier', keys: [{ key: 'ArrowLeft', alt: true, shift: true }], label: words.MOVE_EARLIER, when: hasScenes, run: () => moveAndFollow(movingPart(), -1) }),
    shortcuts.register({ id: 'scene-later', keys: [{ key: 'ArrowRight', alt: true, shift: true }], label: words.MOVE_LATER, when: hasScenes, run: () => moveAndFollow(movingPart(), 1) }),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
