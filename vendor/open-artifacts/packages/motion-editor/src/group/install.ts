import { createElement } from 'react';
import { registerStageOverlay } from '../player/overlays.ts';
import { useLaidUi } from '../laid/state.ts';
import { useLayers } from '../layers/store.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useStoryboard } from '../storyboard/board.ts';
import { useTitles } from '../titles/store.ts';
import { clearGroup, groupWorld } from './actions.ts';
import { collect } from './members.ts';
import { NO_PICKS } from './store.ts';
import { startGroupController } from './controller.ts';
import { GroupBox } from './GroupBox.tsx';
import { useGroup } from './store.ts';

/** Over titles and laid things, under the snap lines. */
const GROUP_OVERLAY_ORDER = 27;

export function installGroups(): () => void {
  const held = (): boolean => useGroup.getState().members.length > 0 && useGroup.getState().sweep === null;
  const stops = [
    startGroupController(),
    registerStageOverlay({ id: 'group', order: GROUP_OVERLAY_ORDER, render: (context) => createElement(GroupBox, { context }) }),
    // One thing picked on its own (from the layers, a title chip, a row) ends the group; so do playing and the storyboard.
    useLayers.subscribe((now, before) => void (now.pickedId !== null && now.pickedId !== before.pickedId && held() && clearGroup())),
    // Undo can take away every thing in the group (copies undone): the group goes with them, without a word.
    useLayers.subscribe((now, before) => {
      const group = useGroup.getState();
      if (now.report === before.report || now.revision !== useFilm.getState().revision || group.members.length === 0 || group.live !== null || group.sweep !== null) return;
      const world = groupWorld();
      if (world.rows !== null && collect(group.members, world).length === 0) useGroup.setState({ members: NO_PICKS, menu: null });
    }),
    useTitles.subscribe((now, before) => void (now.picked !== null && now.picked !== before.picked && held() && clearGroup())),
    useLaidUi.subscribe((now, before) => void (now.selected !== null && now.selected !== before.selected && held() && clearGroup())),
    usePlayback.subscribe((now, before) => void (now.playing && !before.playing && clearGroup())),
    useStoryboard.subscribe((now, before) => void (now.open && !before.open && clearGroup())),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
    clearGroup();
  };
}
