/**
 * Links to a moment of the film. The page opens at the moment its address names (`#t12.5`), goes to one the Shell
 * sends, and has the Shell copy a link to the frame at the playhead (More, Review tools, or ⌥⌘L / Ctrl+Alt+L).
 */

import { announce } from '@openartifactsai/editor-kit';
import { useVersions } from '../versions/store.ts';
import { momentFragment, readMoment, withinVersion, versionFragment, type Moment } from '@openartifactsai/motion-core';
import { pause, seekTo } from '../engine/actions.ts';
import { isInlineDisplay } from '../host/display-mode.ts';
import { maybeSession } from '../host/session.ts';
import { onShellCommand } from '../host/shell.ts';
import { selectDuration, selectFps, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import { snapToFrame, spokenPosition } from '../transport/time-format.ts';
import { isMomentLinkKey } from './link-key.ts';

/** Whether this page can say where it is with a link: framed by a Shell, not inline, not full screen. */
export function momentLinksOn(): boolean {
  return maybeSession()?.shell != null && !isInlineDisplay() && !useUi.getState().fullscreen;
}

/** Has the Shell copy a link to the frame at the playhead. */
export function copyMomentLink(watching = useWorking.getState().watching): void {
  const shell = maybeSession()?.shell;
  if (shell == null || !momentLinksOn()) return;
  shell.copyMomentLink(versionFragment(useVersions.getState().view.version, momentFragment(usePlayback.getState().time, selectFps(useFilm.getState()), watching)));
}

/** Goes to a moment: pauses there, on its frame, and says where it is. */
export function goToMoment(moment: Moment, onWatch?: () => void): void {
  const film = useFilm.getState();
  if (film.stage !== 'ready' || film.meta === null) return;
  if (moment.watch) onWatch?.();
  pause();
  const total = selectDuration(film);
  const at = snapToFrame(Math.min(moment.t, total), selectFps(film));
  seekTo(at);
  announce(spokenPosition(at, total, null));
}

/** Follows moment links: the page's own address once the film is ready, and those the Shell sends. */
export function startMoments(onWatch?: () => void): () => void {
  if (isInlineDisplay()) return () => undefined;
  let arrival = readMoment(typeof location === 'undefined' ? '' : withinVersion(location.hash));
  const settle = (): void => {
    const film = useFilm.getState();
    if (arrival === null || film.stage !== 'ready' || film.meta === null) return;
    const moment = arrival;
    arrival = null;
    goToMoment(moment, onWatch);
  };
  const stopFilm = useFilm.subscribe(settle);
  settle();
  const stopCommands = onShellCommand((command) => {
    if (command.cmd !== 'goto_moment') return;
    const moment = readMoment(withinVersion(command.hash));
    if (moment !== null) {
      arrival = moment;
      // A version switch in the same command can start a fresh stage load.
      requestAnimationFrame(settle);
    }
  });
  const onKey = (event: KeyboardEvent): void => {
    if (!isMomentLinkKey(event) || !momentLinksOn()) return;
    event.preventDefault();
    if (!event.repeat) copyMomentLink();
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    stopFilm();
    stopCommands();
    window.removeEventListener('keydown', onKey, true);
  };
}
