import { type ReactElement } from 'react';
import { MenuItem, MenuSubmenu } from '@openartifactsai/ui';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { useVersions } from '../versions/store.ts';
import { coverTime, useCover, chooseOriginal, chooseThisFrame } from './cover.ts';
import * as words from './words.ts';

/** Whether the rows belong in the menu now: the film is ready and the viewer may change it. */
export function thumbnailRowsShown(): boolean {
  return useFilm.getState().stage === 'ready' && useFilm.getState().clock !== null && useWorking.getState().readOnlyReason === null;
}

/**
 * "Set as thumbnail" for the frame at the playhead; once a frame is chosen, "Thumbnail" with its time, and in it
 * "Use this frame" and "Use original". Only the first version's frames can be chosen.
 */
export function ThumbnailRow(): ReactElement {
  const cover = useCover();
  useFilm((s) => s.clock);
  const first = useVersions((s) => s.view.version === null);
  const at = first ? coverTime(cover) : null;
  const off = first ? undefined : words.OPEN_FIRST_VERSION;
  if (at === null) {
    return (
      <MenuItem disabled={off !== undefined} title={off} onSelect={chooseThisFrame}>
        <span data-more-thumbnail="">{words.SET_AS_THUMBNAIL}</span>
      </MenuItem>
    );
  }
  return (
    <MenuSubmenu
      label={
        <span className="flex items-center justify-between gap-4" data-more-thumbnail="">
          <span>{words.THUMBNAIL}</span>
          <span className="tabular-nums text-fg-subtle">{formatPlaybackTime(at)}</span>
        </span>
      }
    >
      <MenuItem onSelect={chooseThisFrame}>{words.USE_THIS_FRAME}</MenuItem>
      <MenuItem onSelect={chooseOriginal}>{words.USE_ORIGINAL}</MenuItem>
    </MenuSubmenu>
  );
}
