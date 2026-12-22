import { createElement, type ReactElement } from 'react';
import { Eye, SquarePen } from 'lucide-react';
import { MenuItem } from '@openartifactsai/ui';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { useFilm } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';
import { barButtonShown } from '../transport/MorePlaybackRows.tsx';
import { usePopupSide } from '../transport/placement.ts';
import { registerToolbarItem, TOOLBAR_ORDER } from '../transport/slots.ts';
import { toggleWatching, watchOffered } from './watch.ts';
import * as words from './words.ts';

function useWatchOffered(): boolean {
  useWorking((s) => s.readOnlyReason);
  useFilm((s) => s.film !== null && !s.hasScript);
  return watchOffered();
}

export function WatchButton(): ReactElement | null {
  const watching = useWorking((s) => s.watching);
  const ready = useFilm((s) => s.stage === 'ready');
  const tipSide = usePopupSide();
  const fullscreen = useUi((s) => s.fullscreen);
  if (!useWatchOffered() || fullscreen) return null;
  const label = watching ? words.EDIT : words.WATCH;
  return (
    <ToolButton
      label={label}
      tip={watching ? words.EDIT : words.WATCH_TIP}
      size="lg"
      tipSide={tipSide}
      disabled={!watching && !ready}
      data-watch={watching ? 'on' : 'off'}
      icon={watching ? <SquarePen /> : <Eye />}
      onClick={toggleWatching}
    />
  );
}

function WatchRow(): ReactElement {
  const ready = useFilm((s) => s.stage === 'ready');
  return (
    <MenuItem disabled={!ready} onSelect={toggleWatching}>
      {words.WATCH}
    </MenuItem>
  );
}

/** The bar's Watch button, and its More row for when the bar has no room for it. */
export function registerWatch(): () => void {
  const stops = [
    // Last on the bar on top; before the panel toggle when the bar sits at the bottom.
    registerToolbarItem({
      id: 'watch',
      side: 'last',
      order: TOOLBAR_ORDER.watch,
      orderAtBottom: TOOLBAR_ORDER.tweaks - 1,
      render: () => createElement(WatchButton),
    }),
    registerMoreItem({
      id: 'watch',
      group: MORE_GROUP.playback,
      order: 5,
      fold: 1,
      shown: () => watchOffered() && !useWorking.getState().watching && !barButtonShown(words.WATCH),
      render: () => createElement(WatchRow),
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
