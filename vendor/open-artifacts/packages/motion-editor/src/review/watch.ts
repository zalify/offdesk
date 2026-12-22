/**
 * Watch: the film as a viewer sees it, with the editing tools hidden, until Edit (or opening a panel) brings them
 * back. A link or reload preserves the cut and whether the tab has its tools hidden.
 * An empty or read-only film does not offer Watch.
 */

import { announce } from '@openartifactsai/editor-kit';
import { useVersions } from '../versions/store.ts';
import { readMoment, withinVersion, versionFragment } from '@openartifactsai/motion-core';
import { isInlineDisplay } from '../host/display-mode.ts';
import { maybeSession } from '../host/session.ts';
import { onShellCommand } from '../host/shell.ts';
import { useFilm } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import { readWatchPlace, rememberWatchPlace, WATCH_FRAGMENT } from './watch-place.ts';
import * as words from './words.ts';

const emptyFilm = (): boolean => {
  const { film, hasScript } = useFilm.getState();
  return film !== null && !hasScript;
};

/** Watch can be chosen here: a page that edits the film, not an inline view, with something to play. */
export function watchOffered(): boolean {
  return !isInlineDisplay() && useWorking.getState().readOnlyReason === null && !emptyFilm();
}

/** Turns Watch on or off, and remembers it for the tab; says so unless `quietly` (the page opening that way). */
export function setWatching(on: boolean, quietly = false): void {
  if (on && !watchOffered()) return;
  rememberWatchPlace(on);
  if (useWorking.getState().watching === on) return;
  useWorking.setState({ watching: on });
  if (!quietly) announce(on ? words.EDITING_TOOLS_HIDDEN : words.EDITING_TOOLS_SHOWN);
}

export const toggleWatching = (): void => setWatching(!useWorking.getState().watching);

function reportPlace(): void {
  const shell = maybeSession()?.shell;
  if (isInlineDisplay()) return;
  const version = useVersions.getState().view.version;
  const state = useFilm.getState();
  if (state.stage !== 'ready' && (state.film === null || state.hasScript)) return;
  const hash = versionFragment(version, useWorking.getState().watching ? WATCH_FRAGMENT : '');
  if (shell) shell.currentFilmPlace(hash);
  else if (
    typeof location !== 'undefined' &&
    hash !== location.hash &&
    (!location.hash || /^#(?:page-|version-|watch|t\d)/.test(location.hash))
  ) {
    history.replaceState(history.state, '', location.pathname + location.search + hash);
  }
}

/** Starts Watch: as the address or the tab last had it, as the Shell asks, and off once a panel opens or the film is empty. */
export function startWatch(): () => void {
  if (isInlineDisplay()) return () => undefined;
  const hash = typeof location === 'undefined' ? '' : withinVersion(location.hash);
  const wanted = hash === WATCH_FRAGMENT || readMoment(hash)?.watch === true || (hash === '' && readWatchPlace());
  let arrived = false;
  const settle = (): void => {
    if (arrived || useFilm.getState().film === null || useWorking.getState().sync === 'connecting') return;
    arrived = true;
    if (wanted) setWatching(true, true);
    else rememberWatchPlace(false);
  };
  const stops = [
    useFilm.subscribe(() => {
      settle();
      if (useWorking.getState().watching && emptyFilm()) setWatching(false);
    }),
    useWorking.subscribe((state, previous) => {
      settle();
      if (state.watching !== previous.watching) reportPlace();
      if (state.watching && state.readOnlyReason !== null) setWatching(false);
    }),
    useFilm.subscribe((state, previous) => {
      if (state.stage === 'ready' && previous.stage !== 'ready') reportPlace();
    }),
    useUi.subscribe((state, previous) => {
      if (state.panel !== null && state.panel !== previous.panel && useWorking.getState().watching) setWatching(false);
    }),
    useVersions.subscribe((state, previous) => {
      if (state.view.version !== previous.view.version) reportPlace();
    }),
    onShellCommand((command) => {
      if (command.cmd !== 'goto_moment') return;
      const fragment = withinVersion(command.hash);
      const wasWatching = useWorking.getState().watching;
      setWatching(fragment === WATCH_FRAGMENT || readMoment(fragment)?.watch === true);
      if (wasWatching === useWorking.getState().watching) reportPlace();
    }),
  ];
  settle();
  return () => {
    for (const stop of stops) stop();
  };
}
