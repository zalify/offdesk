/**
 * The titles' part of the page: handles over the picture, the sizes the stage tells of, the lane under the scene
 * strip, Add title among the editing tools, and a note when a title's scene goes.
 */

import { videoFlags } from '../host/flags.ts';
import { createElement } from 'react';
import { Type } from 'lucide-react';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { toast } from '@openartifactsai/ui';
import { HAND_TITLES_MODULE, newTitleTimes, titleParts, titleSpan, titlesOnScene } from '@openartifactsai/motion-core';
import type { TitleBox } from '@openartifactsai/motion-stage';
import { pause, seekTo } from '../engine/actions.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { EDIT_TOOL_ORDER, registerEditTool } from '../edit-tools/slots.ts';
import { filmSource } from '../host/live-film.ts';
import { registerStageOverlay } from '../player/overlays.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import { registerTimelineLane, setRowTitles, useTimelineSeams, type LaneContext, type RowBox, type RowTitle, type SharedRowTitles } from '../timeline/lanes.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { addTitle, forgetTitleChange, goneTitleIds, settleTitle, takeCoverPending } from './actions.ts';
import { allTitlesNow, titleSceneAt, titlesOffered, useTitles, useTitlesOffered, useTitleScene } from './store.ts';
import { TitleHandles } from './TitleHandles.tsx';
import { titleRect } from './title-rect.ts';
import { directEditing } from '../layers/reader.ts';
import { filmSizeNow } from '../layers/layer-actions.ts';
import { startTitleTyping } from '../text/typing.ts';
import { TITLE_LANE_HEIGHT, TitleLane, laneHasTitles } from './TitleLane.tsx';
import * as words from './words.ts';
import { EARLY_TITLE, earlyTitle, addInFilm, blankStartOffered, useBlankStartOffered } from '../blank/blank-start.ts';

const OVERLAY_ORDER = 25;
const LANE_ORDER = 15;

/** A title added while a scene comes on over the last one's picture is seen once it is on: the playhead moves there. */
function pastEntrance(): void {
  const { meta } = useFilm.getState();
  if (meta === null) return;
  const time = usePlayback.getState().time;
  const index = meta.parts.findIndex((part) => time >= part.p0 && time < part.p0 + part.dur);
  const part = meta.parts[index];
  if (part === undefined) return;
  const entrance = part.key === null ? undefined : meta.entrances?.find((each) => each.to === part.key);
  const settled = part.p0 + Math.min(part.dur * 0.999, (entrance?.dur ?? 0) + 0.05);
  if (settled > time) seekTo(settled);
}

function takeBoxes(boxes: readonly TitleBox[] | null): void {
  useTitles.setState({ boxes: new Map((boxes ?? []).map((box) => [box.id, box])) });
  if (boxes === null && takeCoverPending()) pastEntrance();
}

/** What the stage says of the titles it draws. */
function listenToStage(): () => void {
  const engine = filmEngine();
  if (engine === null) return () => undefined;
  return engine.onStageMessage((message) => {
    if (message.type === 'titles') takeBoxes(message.boxes);
  });
}

function AddTitleTool({ off }: { off: string | null }) {
  const offered = useTitlesOffered();
  const blank = useBlankStartOffered();
  const scene = useTitleScene();
  const why = off ?? (scene === null && !blank ? words.TITLE_NEEDS_SCENE : null);
  if (!offered && !blank) return null;
  return createElement(ToolButton, {
    label: words.ADD_TITLE,
    tip: why === null ? words.ADD_TITLE : `${words.ADD_TITLE}. ${why}`,
    size: 'lg',
    'aria-disabled': why !== null || undefined,
    className: 'aria-disabled:opacity-40',
    icon: createElement(Type),
    onClick: () => {
      if (why === null) addInFilm(pressAddTitle, 'title');
    },
  });
}

function pressAddTitle(): void {
  pause();
  // A title typed on the veil while the film came up takes its words, and its typing goes on on the picture.
  const early = earlyTitle();
  const placed = document.activeElement?.matches(EARLY_TITLE) === true && !early.typing && document.hasFocus();
  // On the picture itself a new title is typed where it stands; elsewhere its words are typed in Tweaks.
  const onPicture = directEditing() && (early.typing || !placed);
  if (!onPicture && useUi.getState().panel !== TWEAKS_PANEL) useUi.getState().openPanel(TWEAKS_PANEL);
  const time = usePlayback.getState().time;
  const meta = useFilm.getState().meta;
  const scene = titleSceneAt(time);
  let times: { from: number; to: number } | undefined;
  if (videoFlags().timelineRows && meta !== null && scene !== null) {
    const part = titleParts(meta.parts).find((each) => each.scene === scene && time >= each.p0 && time < each.p0 + each.dur);
    if (part !== undefined) times = newTitleTimes(part, time);
  }
  if (!addTitle(times, early.text, !placed && !onPicture)) return;
  if (onPicture) typeNewTitle(early.typing ? 'end' : undefined);
  else if (placed) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-title-handle]')?.focus({ preventScroll: true }));
}

/** Types into the title just added, where the stage will draw it. */
function typeNewTitle(from: 'end' | undefined): void {
  const id = useTitles.getState().picked;
  const title = id === null ? undefined : allTitlesNow().find((each) => each.id === id);
  if (title === undefined) return;
  const size = filmSizeNow();
  const box = useTitles.getState().boxes.get(title.id);
  startTitleTyping(title, box !== undefined ? titleRect(title, box, size) : { x: title.x * size.width, y: title.y * size.height, w: 0, h: 0 }, from);
}

const sameRowTitles = (a: readonly RowTitle[], b: readonly RowTitle[]): boolean =>
  a.length === b.length && a.every((title, index) => title.id === b[index]!.id && title.at === b[index]!.at && title.end === b[index]!.end);

const titlesOnRows = (context: LaneContext, place: (id: string) => RowBox | null) => createElement(TitleLane, { context, place });

/**
 * The titles show while the scene strip has rows and there are titles it places: on the rows of what is laid over the
 * picture when a lane draws those, else in a lane of their own.
 */
function laneWhileTitles(): () => void {
  let unregister: (() => void) | null = null;
  let shared: SharedRowTitles | null = null;
  let following = false;
  const follow = (): void => {
    // Registering a lane or the titles changes the seams, which calls this again: that call has nothing to add.
    if (following) return;
    following = true;
    try {
      place();
    } finally {
      following = false;
    }
  };
  const place = (): void => {
    const meta = useFilm.getState().meta;
    const text = recordText(HAND_TITLES_MODULE);
    const parts = meta === null ? [] : titleParts(meta.parts);
    const titles = allTitlesNow(text);
    const wanted = videoFlags().timelineRows && meta !== null && titlesOffered(text) && laneHasTitles(titles, parts);
    const onRows = wanted && useTimelineSeams.getState().sharedRows;
    if (wanted && !onRows && unregister === null) {
      unregister = registerTimelineLane({ id: 'titles', order: LANE_ORDER, height: TITLE_LANE_HEIGHT, render: (context) => createElement(TitleLane, { context }) });
    } else if (!(wanted && !onRows) && unregister !== null) {
      unregister();
      unregister = null;
    }
    if (!onRows) {
      if (shared !== null) setRowTitles((shared = null));
      return;
    }
    const spans = titles.flatMap((title): RowTitle[] => {
      const span = titleSpan(title, parts, titlesOnScene(titles, title));
      return span === null ? [] : [{ id: title.id, at: span.at, end: span.end }];
    });
    if (shared === null || !sameRowTitles(shared.titles, spans)) setRowTitles((shared = { titles: spans, render: titlesOnRows }));
  };
  follow();
  const stops = [filmSource.subscribe(follow), useFilm.subscribe(follow), useWorking.subscribe(follow), useTitles.subscribe(follow), useTimelineSeams.subscribe(follow)];
  return () => {
    for (const stop of stops) stop();
    unregister?.();
    if (shared !== null) setRowTitles(null);
  };
}

/** When the film loses a scene that has titles (and not while the agent is at work on it), the page says so once. */
function noteGoneScenes(): () => void {
  let known = new Set<string>();
  let primed = false;
  const follow = (): void => {
    if (useFilm.getState().meta === null || useWorking.getState().activity === 'working') return;
    const gone = goneTitleIds();
    if (primed && [...gone].some((id) => !known.has(id))) toast.add({ title: words.TITLE_SCENE_GONE });
    known = gone;
    primed = true;
  };
  const stops = [useFilm.subscribe((state, previous) => state.meta !== previous.meta && follow()), useWorking.subscribe(follow)];
  return () => {
    for (const stop of stops) stop();
  };
}

/** A different scene at the playhead leaves nothing picked. */
function unpickOnSceneChange(): () => void {
  let scene = titleSceneAt(usePlayback.getState().time);
  const follow = (): void => {
    const next = titleSceneAt(usePlayback.getState().time);
    if (next === scene) return;
    scene = next;
    settleTitle();
    useTitles.setState({ picked: null, asked: null });
  };
  const stops = [usePlayback.subscribe(follow), useFilm.subscribe(follow)];
  return () => {
    for (const stop of stops) stop();
  };
}

export function installTitles(): () => void {
  const stops: (() => void)[] = [
    registerStageOverlay({ id: 'titles', order: OVERLAY_ORDER, render: (context) => createElement(TitleHandles, context) }),
    listenToStage(),
    laneWhileTitles(),
    registerEditTool({
      id: 'title',
      order: EDIT_TOOL_ORDER.title,
      shown: () => titlesOffered() || blankStartOffered(),
      render: ({ off }) => createElement(AddTitleTool, { off }),
      keys: [
        {
          key: 't',
          press: (off) => {
            const blank = blankStartOffered();
            const why = off ?? (titleSceneAt(usePlayback.getState().time) === null && !blank ? words.TITLE_NEEDS_SCENE : null);
            if (why === null) addInFilm(pressAddTitle, 'title');
            return why;
          },
        },
      ],
    }),
    noteGoneScenes(),
    unpickOnSceneChange(),
    () => {
      settleTitle();
      forgetTitleChange();
      useTitles.setState({ boxes: new Map(), picked: null, asked: null, live: null });
    },
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
