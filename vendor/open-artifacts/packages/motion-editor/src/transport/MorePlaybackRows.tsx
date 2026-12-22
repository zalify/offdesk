/**
 * The More menu's playback rows, for what the bars have no room for as the menu opens: the time at the top when the
 * time on the bar is cut, Restart when there is no Back to start button, Loop when its button is hidden, and the speed.
 */

import { createElement, type ReactElement } from 'react';
import { RotateCcw } from 'lucide-react';
import { MenuCheckboxItem, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSubmenu } from '@openartifactsai/ui';
import { restart } from '../engine/actions.ts';
import { toggleLoop, useLoopButton } from '../review/loop-span.ts';
import { useReviewPrefs } from '../review/prefs.ts';
import { selectDuration, selectFps, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { frameTimecode, speedChoices, speedLabel } from '@openartifactsai/motion-core';
import { MORE_GROUP, registerMoreItem } from './more.ts';
import { chooseSpeed, selectOwnSpeed, useCurrentSpeed } from './speed.ts';
import { formatPosition } from './time-format.ts';
import * as words from './words.ts';

const seen = (element: Element): boolean =>
  element instanceof HTMLElement && (typeof element.checkVisibility === 'function' ? element.checkVisibility({ visibilityProperty: true }) : element.offsetParent !== null);

/** True when some button labelled `label` on the bars can be seen. */
export function barButtonShown(label: string, doc: Document = document): boolean {
  return [...doc.querySelectorAll(`[data-video-transport] button[aria-label="${label}"]`)].some(seen);
}

/** True when the time on a bar shows whole: drawn, the total not hidden, and not cut by its bar. */
export function timeShownWhole(doc: Document = document): boolean {
  return [...doc.querySelectorAll('[data-time-display]')].some((time) => {
    if (!seen(time)) return false;
    const total = time.querySelector('[data-time-total]');
    if (total !== null && !seen(total)) return false;
    const box = time.getBoundingClientRect();
    const bar = time.closest('[data-video-transport]')?.getBoundingClientRect();
    return bar === undefined || (box.left >= bar.left - 0.5 && box.right <= bar.right + 0.5);
  });
}

function TimeRow(): ReactElement {
  const time = usePlayback((s) => s.time);
  const total = useFilm(selectDuration);
  const fps = useFilm(selectFps);
  const timecode = useReviewPrefs((s) => s.timecode);
  return (
    <MenuLabel>
      <span className="tabular-nums" data-more-time="">
        {timecode ? `${frameTimecode(time, fps)} / ${frameTimecode(total, fps)}` : formatPosition(time, total)}
      </span>
    </MenuLabel>
  );
}

function RestartRow(): ReactElement {
  const ready = useFilm((s) => s.stage === 'ready');
  return (
    <MenuItem icon={<RotateCcw />} disabled={!ready} onSelect={restart}>
      {words.RESTART}
    </MenuItem>
  );
}

function LoopRow(): ReactElement {
  const loop = useLoopButton();
  return (
    <>
      <MenuCheckboxItem checked={loop.on} onCheckedChange={toggleLoop}>
        {words.LOOP}
      </MenuCheckboxItem>
      {loop.tip === undefined ? null : (
        <div className="-mt-1 pr-2 pb-1 pl-8 text-xs text-fg-subtle" data-loop-span-description="">
          {loop.tip}
        </div>
      )}
    </>
  );
}

function SpeedRow(): ReactElement {
  const speed = useCurrentSpeed();
  const own = useFilm(selectOwnSpeed);
  return (
    <MenuSubmenu
      label={
        <span className="flex items-center justify-between gap-4" data-more-speed="">
          <span>{words.PLAYBACK_SPEED}</span>
          <span className="text-fg-subtle tabular-nums">{speedLabel(speed)}</span>
        </span>
      }
    >
      <MenuRadioGroup value={String(speed)} onValueChange={(value) => chooseSpeed(Number(value))} label={words.PLAYBACK_SPEED}>
        {speedChoices(own).map((choice) => (
          <MenuRadioItem key={choice} value={String(choice)}>
            {speedLabel(choice)}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </MenuSubmenu>
  );
}

export function registerMorePlaybackRows(): () => void {
  const stops = [
    registerMoreItem({ id: 'time', group: MORE_GROUP.time, order: 0, shown: () => !timeShownWhole(), render: () => createElement(TimeRow) }),
    registerMoreItem({ id: 'restart', group: MORE_GROUP.playback, order: 0, shown: () => !barButtonShown(words.BACK_TO_START), render: () => createElement(RestartRow) }),
    registerMoreItem({ id: 'loop', group: MORE_GROUP.playback, order: 10, fold: 0, shown: () => !barButtonShown(words.LOOP), render: () => createElement(LoopRow) }),
    registerMoreItem({ id: 'speed', group: MORE_GROUP.playback, order: 15, fold: 2, render: () => createElement(SpeedRow) }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
