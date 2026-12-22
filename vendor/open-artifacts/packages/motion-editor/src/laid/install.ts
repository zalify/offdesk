/**
 * What is laid over the picture: the boxes on the stage, the rows on the timeline (each there while it has
 * something), Add shape in the editing tools or on the toolbar, and what the stage says of the clips' sound.
 */

import { videoFlags } from '../host/flags.ts';
import { createElement } from 'react';
import { laidItemsOffTimeline, laidSpan, type LaidItem, type LaidShape } from '@openartifactsai/motion-core';
import { EDIT_TOOL_ORDER, registerEditTool } from '../edit-tools/slots.ts';
import { registerStageOverlay } from '../player/overlays.ts';
import { useFilm } from '../stores/film.ts';
import { filmSource } from '../host/live-film.ts';
import { registerTimelineLane, shareRows, useTimelineSeams, type TimelineLane } from '../timeline/lanes.ts';
import { registerToolbarItem } from '../transport/slots.ts';
import { addShape } from './add.ts';
import { LaidBoxes } from './LaidBoxes.tsx';
import { LaidCardHost } from './LaidCard.tsx';
import { ClipSoundRow, LOST_ROW_HEIGHT, LostRows, PictureRows, SOUND_TRACK_HEIGHT, SoundRow } from './LaidRows.tsx';
import { rowTracks } from './model.ts';
import { LAID_ROWS_LANE, drawnRows, laidRows, rowsLaneHeight, titleIdsNow } from './rows.ts';
import { useStripForm } from '../timeline/strip-fit.ts';
import { ShapeMenu, ShapeToolbarItem } from './ShapeTool.tsx';
import { useClipSound, watchClipSound } from './sound.ts';
import { laidEndNow, laidParts, previewLaid, selectLaid, shownLaid, useLaidUi, watchLaidDraft, watchLaidEnd, watchLaidScenes } from './state.ts';
import { addInFilm } from '../blank/blank-start.ts';

/** Over the words (20), under the text bar (30). */
const BOXES_OVERLAY_ORDER = 25;
/**
 * The pictures with the titles on rows among them where the titles' own lane would be (15), then what lost its
 * scene; the sounds after the voiceover (20).
 */
const LANE_ORDER = { rows: 14, lost: 17, sound: 32, clipSound: 33 } as const;
/** After Add video (90). */
const SHAPE_TOOLBAR_ORDER = 91;

/**
 * Keeps a lane on the timeline `height()` pixels tall while that is above 0, checked whenever the record, the film or
 * the clips' sound change.
 */
function laneWhile(lane: Omit<TimelineLane, 'height'>, height: () => number): () => void {
  if (!videoFlags().timelineRows) return () => {};
  let unregister: (() => void) | null = null;
  let shown = 0;
  const follow = (): void => {
    const want = height();
    if (want === shown) return;
    // Set first: registering changes the seams, which calls this again.
    shown = want;
    unregister?.();
    unregister = want > 0 ? registerTimelineLane({ ...lane, height: want }) : null;
  };
  follow();
  const stops = [useLaidUi.subscribe(follow), useFilm.subscribe(follow), useClipSound.subscribe(follow), useTimelineSeams.subscribe(follow), filmSource.subscribe(follow), useStripForm.subscribe(follow)];
  return () => {
    for (const stop of stops) stop();
    unregister?.();
  };
}

/** How tall the row of `pick`'s items is: one track per bar playing at once, none without items. */
function tracksHeight(pick: (item: LaidItem) => boolean, track: number): number {
  const parts = laidParts();
  const end = laidEndNow(shownLaid(), parts);
  const spans = shownLaid()
    .items.filter(pick)
    .map((item) => laidSpan(item, parts, end))
    .filter((span) => span !== null);
  if (spans.length === 0) return 0;
  return rowTracks(spans).count * track;
}

/** How tall the shared rows are: each row that draws something, a title row a little taller. */
const picturesHeight = (): number =>
  rowsLaneHeight(
    drawnRows(laidRows(shownLaid(), laidParts(), useTimelineSeams.getState().rowTitles?.titles ?? null, titleIdsNow(), useLaidUi.getState().least)),
    useStripForm.getState().rowsRoom,
  ).shown;

const lostHeight = (): number => laidItemsOffTimeline(shownLaid(), laidParts()).length * LOST_ROW_HEIGHT;

/** The letters that add each shape while the editing tools are up. */
const SHAPE_KEYS: readonly { shape: LaidShape; key: string; shift?: boolean }[] = [
  { shape: 'rect', key: 'r' },
  { shape: 'oval', key: 'o' },
  { shape: 'line', key: 'l' },
  { shape: 'arrow', key: 'l', shift: true },
];

export function installLaid(): () => void {
  const stops: (() => void)[] = [
    watchLaidDraft(),
    watchLaidEnd(),
    watchLaidScenes(),
    watchClipSound(),
    registerStageOverlay({ id: 'laid', order: BOXES_OVERLAY_ORDER, render: (context) => createElement(LaidBoxes, { context }) }),
    registerStageOverlay({ id: 'laid-card', order: BOXES_OVERLAY_ORDER, render: () => createElement(LaidCardHost) }),
    ...(videoFlags().timelineRows ? [shareRows()] : []),
    laneWhile({ id: LAID_ROWS_LANE, order: LANE_ORDER.rows, render: (context) => createElement(PictureRows, { context }) }, picturesHeight),
    laneWhile({ id: 'laid-lost', order: LANE_ORDER.lost, render: () => createElement(LostRows) }, lostHeight),
    laneWhile(
      { id: 'laid-sound', order: LANE_ORDER.sound, render: (context) => createElement(SoundRow, { context }) },
      () => tracksHeight((item) => item.kind === 'sound', SOUND_TRACK_HEIGHT),
    ),
    laneWhile(
      { id: 'laid-clip-sound', order: LANE_ORDER.clipSound, render: (context) => createElement(ClipSoundRow, { context }) },
      () => (useClipSound.getState().own.length > 0 ? SOUND_TRACK_HEIGHT : 0),
    ),
    registerEditTool({
      id: 'shape',
      order: EDIT_TOOL_ORDER.shape,
      shown: () => videoFlags().shapes,
      render: ({ off }) => createElement(ShapeMenu, { off }),
      keys: SHAPE_KEYS.map(({ shape, key, shift }) => ({
        key,
        shift,
        press: (off: string | null) => {
          if (off === null) addInFilm(() => void addShape(shape), shape);
          return off;
        },
      })),
    }),
    ...(videoFlags().shapes ? [registerToolbarItem({ id: 'laid-shape', side: 'start', order: SHAPE_TOOLBAR_ORDER, render: () => createElement(ShapeToolbarItem) })] : []),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
    previewLaid(null);
    selectLaid(null);
    useClipSound.setState({ own: [] });
  };
}
