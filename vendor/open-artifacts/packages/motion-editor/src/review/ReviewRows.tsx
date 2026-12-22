/**
 * The More menu's Review tools: Copy link to this moment, Save this frame, Show timecode and Show safe zones, in a
 * submenu after the playback rows. When the menu runs long, Loop, Watch and Playback speed go in it too.
 */

import { createElement, Fragment, type ReactElement } from 'react';
import { MenuCheckboxItem, MenuItem, MenuSeparator, MenuSubmenu } from '@openartifactsai/ui';
import { safeZonesFor, type SafeZones } from '@openartifactsai/motion-core';
import { isInlineDisplay } from '../host/display-mode.ts';
import { useFilm } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { MORE_GROUP, registerMoreItem, type MoreItem } from '../transport/more.ts';
import { saveThisFrame, useFrameSave } from './frame-save.ts';
import { copyMomentLink, momentLinksOn } from './moment.ts';
import { setSafeZones, setTimecode, useReviewPrefs } from './prefs.ts';
import * as words from './words.ts';

const SAFE_ZONE_WORDS: Record<SafeZones['kind'], string> = {
  social: words.SAFE_ZONES_SOCIAL,
  grid: words.SAFE_ZONES_GRID,
  tv: words.SAFE_ZONES_TV,
};

const filmReady = (): boolean => {
  const film = useFilm.getState();
  return film.stage === 'ready' && film.meta !== null;
};

/** The frame tools: on the film's own page, not in a frame of another page, not full screen. */
const frameToolsOn = (): boolean => filmReady() && !isInlineDisplay() && !useUi.getState().fullscreen;

/** Whether any review row is in the menu. */
export const reviewRowsShown = (): boolean => momentLinksOn() || frameToolsOn() || (filmReady() && !isInlineDisplay());

function SafeZonesRow(): ReactElement | null {
  const on = useReviewPrefs((s) => s.safeZones);
  const meta = useFilm((s) => s.meta);
  if (meta === null) return null;
  return (
    <>
      <MenuCheckboxItem checked={on} onCheckedChange={setSafeZones}>
        {words.SHOW_SAFE_ZONES}
      </MenuCheckboxItem>
      <div className="-mt-1 pr-2 pb-1 pl-8 text-xs text-fg-subtle" data-safe-zones-description="">
        {SAFE_ZONE_WORDS[safeZonesFor(meta).kind]}
      </div>
    </>
  );
}

function ReviewRows({ folded }: { folded: readonly MoreItem[] }): ReactElement {
  const saving = useFrameSave((s) => s.saving);
  const timecode = useReviewPrefs((s) => s.timecode);
  const frameTools = frameToolsOn();
  const settings = filmReady() && !isInlineDisplay();
  return (
    <MenuSubmenu label={<span data-more-review="">{words.REVIEW_TOOLS}</span>}>
      {folded.length > 0 ? (
        <>
          {folded.map((row) => (
            <Fragment key={row.id}>{row.render()}</Fragment>
          ))}
          <MenuSeparator />
        </>
      ) : null}
      {momentLinksOn() ? (
        <MenuItem keys={{ mod: true, alt: true, key: 'L' }} hintOnly onSelect={() => copyMomentLink()}>
          {words.COPY_MOMENT_LINK}
        </MenuItem>
      ) : null}
      {frameTools ? (
        <MenuItem disabled={saving} onSelect={() => void saveThisFrame()}>
          {words.SAVE_FRAME}
        </MenuItem>
      ) : null}
      {settings ? (
        <MenuCheckboxItem checked={timecode} onCheckedChange={setTimecode}>
          {words.SHOW_TIMECODE}
        </MenuCheckboxItem>
      ) : null}
      {settings ? <SafeZonesRow /> : null}
    </MenuSubmenu>
  );
}

export function registerReviewRows(): () => void {
  return registerMoreItem({
    id: 'review',
    group: MORE_GROUP.playback,
    order: 16,
    shown: reviewRowsShown,
    render: () => createElement(ReviewRows, { folded: [] }),
    renderFolded: (folded) => createElement(ReviewRows, { folded }),
  });
}
