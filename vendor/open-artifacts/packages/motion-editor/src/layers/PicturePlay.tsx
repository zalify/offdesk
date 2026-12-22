/**
 * The play button in the middle of the picture while presses on the picture pick its layers and the film stands at
 * its start: it grows with the picture, and a picture too small for it shows none.
 */

import type { ReactElement } from 'react';
import { Play } from 'lucide-react';
import { create } from 'zustand';
import { togglePlay } from '../engine/actions.ts';
import { useLaidUi } from '../laid/state.ts';
import { usePlayback } from '../stores/playback.ts';
import { useTitles } from '../titles/store.ts';
import { useLayers } from './store.ts';
import * as words from './words.ts';

/** Once the film has played, or anything on the picture was picked, the button is not shown again. */
export const usePicturePlay = create<{ spent: boolean }>()(() => ({ spent: false }));

/** Spends the button on the first play or pick. */
export function watchPicturePlay(): () => void {
  const spend = (): void => {
    if (!usePicturePlay.getState().spent) usePicturePlay.setState({ spent: true });
  };
  const stops = [
    usePlayback.subscribe((state) => void (state.playing && spend())),
    useLayers.subscribe((state) => void (state.pickedId !== null && spend())),
    useLaidUi.subscribe((state) => void (state.selected !== null && spend())),
    useTitles.subscribe((state) => void (state.picked !== null && spend())),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

/** A picture whose short side is at least this many pixels shows the largest button. */
const LARGEST_FROM = 256;
/** Button and icon sizes in pixels by the picture's short side, largest first; below the last, no button. */
const SIZES: ReadonlyArray<{ from: number; button: number; icon: number }> = [
  { from: 160, button: 48, icon: 24 },
  { from: 96, button: 36, icon: 18 },
  { from: 48, button: 28, icon: 14 },
  { from: 32, button: 24, icon: 14 },
];

export function playButtonSize(shortSide: number): { button: number; icon: number } | null {
  if (shortSide >= LARGEST_FROM) return { button: 64, icon: 32 };
  const size = SIZES.find((each) => shortSide >= each.from);
  return size === undefined ? null : { button: size.button, icon: size.icon };
}

export function PicturePlay({ width, height }: { width: number; height: number }): ReactElement | null {
  const spent = usePicturePlay((s) => s.spent);
  const size = playButtonSize(Math.min(width, height));
  if (spent || size === null) return null;
  return (
    <div data-picture-play="" className="pointer-events-none absolute inset-0 z-[9] flex items-center justify-center">
      <button
        type="button"
        aria-label={words.PLAY_VIDEO}
        className="pointer-events-auto flex items-center justify-center rounded-full bg-black/45 text-white outline-none ring-white/35 backdrop-blur-sm transition-opacity hover:bg-black/55 focus-visible:ring-2"
        style={{ width: size.button, height: size.button }}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          togglePlay();
        }}
      >
        <Play aria-hidden="true" fill="currentColor" style={{ width: size.icon, height: size.icon }} />
      </button>
    </div>
  );
}
