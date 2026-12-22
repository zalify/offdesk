/**
 * What the agent learns of this viewer's screen: the view context in room presence (the mode, the playhead and its
 * scene, the records holding changes by hand). Published at most every {@link VIEW_CONTEXT_EVERY_MS}, and only
 * when it changed.
 */

import { videoFlags } from '../host/flags.ts';
import { recordingOffer } from '../recording/capture.ts';
import { filmPending, filmSource } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { versionContext } from '../versions/context.ts';
import { useVersions } from '../versions/store.ts';
import { useLaidUi } from '../laid/state.ts';
import { useLayers } from '../layers/store.ts';
import { useTitles } from '../titles/store.ts';
import { useText } from '../text/text-store.ts';
import { FETCHED_FONTS_MODULE, isPageOnlyRecord, moduleDocumentPath, playSeconds } from '@openartifactsai/motion-core';
import { currentPicks } from './view-picks.ts';
import { videoViewContext, type ViewInputs } from './view-shape.ts';

export const VIEW_CONTEXT_EVERY_MS = 750;

function currentInputs(): ViewInputs {
  const { clock, film } = useFilm.getState();
  const flags = videoFlags();
  const current = maybeSession();
  const editing = current?.canEdit && !current.inline;
  const changes = film?.modules.flatMap(({ name }) =>
    name !== FETCHED_FONTS_MODULE && isPageOnlyRecord(name) ? [moduleDocumentPath(name)] : [],
  ) ?? [];
  const { time, playing } = usePlayback.getState();
  const index = clock ? clock.partAtPlay(playSeconds(time)) : -1;
  const part = clock?.parts[index];
  return {
    panel: useUi.getState().panel,
    time,
    playing,
    sceneKey: part?.key ?? null,
    place: clock && part ? { number: index + 1, count: clock.parts.length } : null,
    filmTime: clock ? clock.toFilm(playSeconds(time)) : null,
    picks: currentPicks(),
    dirty: filmPending() > 0,
    music: flags.timelineRows && flags.musicRows,
    pages: flags.pages,
    ...versionContext(changes, flags),
    ...(editing ? { editing: {
      controls: flags.controls,
      looks: flags.firstLooks,
      record: flags.recording && current.viewer.role === 'owner' && current.assets !== null && recordingOffer()?.microphone === true,
    } } : {}),
  };
}

export function motionContext(): ReturnType<typeof videoViewContext> {
  return videoViewContext(currentInputs());
}

/** Starts publishing; the stop function clears what was published. */
export function startViewContext(): () => void {
  const room = maybeSession()?.room ?? null;
  if (room === null) return () => undefined;
  let published = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const publish = (): void => {
    timer = undefined;
    if (stopped) return;
    const context = motionContext();
    const json = JSON.stringify(context);
    if (json === published) return;
    published = json;
    room.presence({ viewContext: context }).catch(() => {
      published = '';
    });
  };
  const schedule = (): void => {
    if (timer === undefined) timer = setTimeout(publish, VIEW_CONTEXT_EVERY_MS);
  };
  const stops = [
    useFilm.subscribe(schedule),
    usePlayback.subscribe(schedule),
    useUi.subscribe(schedule),
    filmSource.subscribe(schedule),
    useVersions.subscribe(schedule),
    useLayers.subscribe(schedule),
    useLaidUi.subscribe(schedule),
    useTitles.subscribe(schedule),
    useText.subscribe(schedule),
  ];
  document.addEventListener('selectionchange', schedule);
  stops.push(() => document.removeEventListener('selectionchange', schedule));
  schedule();
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    for (const stop of stops) stop();
    if (published !== '') room.presence({ viewContext: null }).catch(() => undefined);
  };
}
