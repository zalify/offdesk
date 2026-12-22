import { videoFlags } from '../host/flags.ts';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Clapperboard, Images, Scissors, Trash2 } from 'lucide-react';
import { ChromeButton, ChromeDivider, ChromeMenu, ToolButton } from '@openartifactsai/editor-kit/react';
import { addVideoAvailable, openAddVideo } from '../clips/add-video.ts';
import { AddMediaItems, addsMore } from '../clips/AddVideoEntries.tsx';
import { MEDIA_MENU } from '../clips/words.ts';
import { splitBlock, splitBlockWords, splitScene } from '../clips/edits.ts';
import { isDrawnPart, recutSplitWhy, splitPart } from '../recut/trims.ts';
import { SPLIT_WHY } from '../recut/words.ts';
import { hideScene } from '../recut/actions.ts';
import { aCopy, remove as removePasted } from '../scene-transfer/commands.ts';
import { askDeleteScene } from '../agent/requests.ts';
import { ConfirmDialog } from '@openartifactsai/ui';
import { deleteSceneDescription, deleteSceneTitle } from '../timeline/words.ts';
import { isRecordingSceneId } from '@openartifactsai/motion-core';
import { canRemoveVideo, removeVideo } from '../clips/remove-video.ts';
import { canRemoveRecording, removeRecording } from '../recording/scene.ts';
import { sceneClip } from '../clips/scene-clip.ts';
import { useComments } from '../comments/comments.ts';
import { selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { partAt } from '../tweaks/scene-place.ts';
import { closeToolbarNote, placeNoteBox, placeToolbarNotes, showToolbarNote, underNote, undoNoteStep, useToolbarNotes } from './notes.ts';
import { useLetterKeys } from '../keyboard/letter-keys.ts';
import { shortcuts } from '../keyboard/registry.ts';
import { useEditTools, useEditToolsUp, type EditTool } from './slots.ts';
import * as words from './words.ts';
import { laidName, useLaidRecord, useLaidUi } from '../laid/state.ts';
import * as laidWords from '../laid/words.ts';
import { deleteObject } from '../objects/actions.ts';
import { removeBand, useScoreBands } from '../score-bands/state.ts';
import * as bandWords from '../score-bands/words.ts';
import * as objectWords from '../objects/words.ts';
import { useBlankStartOffered } from '../blank/blank-start.ts';
import { pause, seekTo } from '../engine/actions.ts';
import { useWhenReady } from './when-ready.ts';
import { ZoomControl } from '../timeline/ZoomControl.tsx';
import { filmBehind } from './film-behind.ts';

/** The Delete scene tool, where focus goes back after its note's Undo. */
const deleteTool = (): HTMLElement | null => document.querySelector<HTMLElement>(`[data-edit-tools] button[aria-label="${words.DELETE_SCENE}"]`);

/** A tool that says why it cannot be used, in its tip, and stays where focus can reach it. */
function Tool({ label, why, icon, onPress, waiting = false }: { label: string; why: string | null; icon: ReactNode; onPress: () => void; waiting?: boolean }): ReactElement {
  return (
    <ToolButton
      label={waiting ? words.UPDATING_ANIMATION : label}
      tip={waiting ? words.UPDATING_ANIMATION : why === null ? label : `${label}. ${why}`}
      size="lg"
      aria-disabled={why !== null || undefined}
      aria-busy={waiting || undefined}
      className="aria-disabled:opacity-40 aria-busy:opacity-60"
      icon={icon}
      onClick={() => {
        if (why === null) onPress();
      }}
    />
  );
}

/** While the page catches up with the film, split and delete wait this long for it before they say it is updating. */
const UPDATING_NOTE_DELAY_MS = 5000;

/** Where the playhead is in its scene, so an action that waited lands at the same moment once the page caught up. */
interface ScenePlace {
  key: string | null;
  into: number;
  time: number;
}

function placeNow(): ScenePlace {
  const parts = selectParts(useFilm.getState());
  const time = usePlayback.getState().time;
  const part = parts[partAt(parts, time)];
  return part === undefined ? { key: null, into: 0, time } : { key: part.key, into: time - part.playStart, time };
}

/** Puts the playhead back at the place, in its scene as the page now shows it. */
function backTo(place: ScenePlace): void {
  const parts = selectParts(useFilm.getState());
  const part = place.key === null ? undefined : parts.find((candidate) => candidate.key === place.key);
  const time = part === undefined ? place.time : part.playStart + Math.min(place.into, Math.max(0, part.playDur - 0.001));
  if (Math.abs(time - usePlayback.getState().time) > 0.0005) seekTo(time);
}

/** Splits whatever plays at the playhead now. */
function splitHere(): void {
  const parts = selectParts(useFilm.getState());
  const index = partAt(parts, usePlayback.getState().time);
  const sceneId = parts[index]?.key ?? null;
  if (sceneId !== null && sceneClip(sceneId) !== null) splitScene(sceneId);
  else if (isDrawnPart(index)) splitPart(index);
}

/** Deletes the scene at the playhead now, with the note that undoes it. */
function deleteHere(): void {
  const parts = selectParts(useFilm.getState());
  const index = partAt(parts, usePlayback.getState().time);
  const part = parts[index];
  const sceneId = part?.key ?? null;
  if (part && part.piece) {
    pause();
    hideScene(index);
    return;
  }
  if (part && aCopy(useFilm.getState().film, sceneId)) {
    removePasted(part);
    return;
  }
  if (sceneId !== null && (isRecordingSceneId(sceneId) ? removeRecording(sceneId) : removeVideo(sceneId)))
    showToolbarNote({ key: `deleted:${sceneId}`, text: words.SCENE_DELETED, action: words.UNDO, back: deleteTool });
}

const NAVIGATION_KEY = /^(Tab|Arrow|Home|End|Page)/;

/**
 * The note over the tools: what was just done, and Undo. It stays while the person works elsewhere; pressing or
 * moving keyboard focus onto what it covers takes it away.
 */
function Note(): ReactElement | null {
  const note = useToolbarNotes((s) => s.note);
  // Its Undo waits until the page has caught up with the film; the note stays while it waits.
  const undoWait = useWhenReady(() => !filmBehind() && useWorking.getState().activity !== 'working');
  const holding = useRef(false);
  holding.current = undoWait.waiting;
  useEffect(() => {
    if (note === null) return;
    let navigating = false;
    const close = (): void => {
      if (!holding.current) closeToolbarNote(note.key);
    };
    const pressed = (event: Event): void => {
      if (event.target instanceof Element && underNote(event.target)) close();
    };
    const keyed = (event: KeyboardEvent): void => {
      if (!NAVIGATION_KEY.test(event.key)) return;
      navigating = true;
      setTimeout(() => (navigating = false), 0);
    };
    const focused = (event: FocusEvent): void => {
      if (navigating && event.target instanceof Element && underNote(event.target)) close();
    };
    // Focus can come to rest under the note in other ways too (the page moves under it).
    const resting = setInterval(() => {
      const active = document.activeElement;
      if (document.hasFocus() && active !== null && active.matches(':focus-visible') && underNote(active)) close();
    }, 250);
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('keydown', keyed, true);
    document.addEventListener('focusin', focused, true);
    return () => {
      clearInterval(resting);
      document.removeEventListener('pointerdown', pressed, true);
      document.removeEventListener('keydown', keyed, true);
      document.removeEventListener('focusin', focused, true);
    };
  }, [note]);
  if (note === null) return null;
  return (
    <div ref={placeNoteBox} role="status" className="flex items-center gap-2 rounded-xl bg-chrome px-3 py-1.5 text-xs shadow-chrome" data-toolbar-note="">
      <span>{note.text}</span>
      {note.action !== undefined ? (
        <ChromeButton aria-busy={undoWait.waiting || undefined} onClick={() => undoWait.press(() => void undoNoteStep(note))}>
          {undoWait.waiting ? words.UPDATING_ANIMATION : note.action}
        </ChromeButton>
      ) : null}
    </div>
  );
}

/**
 * The tools' letters while the tools are up (T adds a title, R, O, L and ⇧L a shape, S splits): a tool that cannot be
 * used now says why in the note over the tools. Single-key shortcuts turned off, or comment mode, leave them alone.
 */
function useToolKeys(
  shown: boolean,
  tools: readonly EditTool[],
  now: { current: { busy: string | null; canSplit: boolean; splitWhy: string | null; split: () => void } },
): void {
  useEffect(() => {
    if (!shown) return;
    const free = (): boolean => useLetterKeys.getState().on && !useComments.getState().on;
    const tell = (why: string | null): void => {
      if (why !== null) showToolbarNote({ key: `why:${why}`, text: why });
    };
    const stops = [
      ...tools
        .filter((tool) => tool.shown())
        .flatMap((tool) =>
          (tool.keys ?? []).map((each, index) =>
            shortcuts.register({
              id: `tool.${tool.id}.${index}`,
              keys: [{ key: each.key, shift: each.shift }],
              label: tool.id,
              when: free,
              run: () => tell(each.press(now.current.busy)),
            }),
          ),
        ),
      shortcuts.register({
        id: 'tool.split',
        keys: [{ key: 's' }],
        label: words.SPLIT_AT_PLAYHEAD,
        when: () => now.current.canSplit && free(),
        run: () => {
          const why = now.current.splitWhy;
          if (why === null) now.current.split();
          tell(why);
        },
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [shown, tools, now]);
}

/**
 * Under the stage: add a video, the tools other parts add (titles, shapes), split and delete the scene at the
 * playhead, and comment. Each tool says why when it cannot be used now.
 */
export function EditTools({ zoom }: { zoom: boolean }): ReactElement | null {
  const parts = useFilm(selectParts);
  const index = usePlayback((s) => partAt(parts, s.time));
  // A seek within the current scene can bring the split point into range.
  usePlayback((s) => (s.playing ? null : s.time));
  useFilm((s) => s.revision);
  const ready = useFilm((s) => s.stage === 'ready');
  const working = useWorking((s) => s.activity === 'working');
  const agent = useWorking((s) => s.name);
  const writable = useWorking(editingShown);
  const commenting = useComments((s) => s.on);
  const tools = useEditTools((s) => s.tools);
  const picked = useLaidUi((s) => s.selected);
  const pickedBand = useScoreBands((s) => s.picked);
  const laid = useLaidRecord();
  const blank = useBlankStartOffered();
  const canAsk = useWorking((s) => s.canAsk);
  const [deleting, setDeleting] = useState<string | null>(null);
  const flags = videoFlags();
  const shown = writable && (ready || (blank && (flags.addClips || flags.titles || flags.shapes)));
  // A comment button on its own has no letter keys that conflict with playback.
  const toolsUp = shown && flags.shapes;
  useEffect(() => (shown ? placeToolbarNotes() : undefined), [shown]);
  useLayoutEffect(() => {
    if (!toolsUp) return;
    useEditToolsUp.setState({ up: true });
    return () => useEditToolsUp.setState({ up: false });
  }, [toolsUp]);
  const now = useRef<{ busy: string | null; canSplit: boolean; splitWhy: string | null; split: () => void }>({ busy: null, canSplit: false, splitWhy: null, split: () => undefined });
  useToolKeys(shown, tools, now);
  const behind = useFilm(() => filmBehind());
  const updating = behind && !working && !commenting;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!updating) return;
    const timer = setTimeout(() => setLate(true), UPDATING_NOTE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [updating]);
  // Until the page has taken long to catch up, split and delete wait for it instead of saying no.
  const quiet = updating && !late;
  const mayGo = (): boolean => !filmBehind() && useWorking.getState().activity !== 'working' && !useComments.getState().on;
  const splitWait = useWhenReady(mayGo);
  const deleteWait = useWhenReady(mayGo);
  useEffect(() => {
    if (!late) return;
    splitWait.cancel();
    deleteWait.cancel();
  }, [late, splitWait, deleteWait]);
  if (!shown) return null;
  const sceneId = parts[index]?.key ?? null;
  const busy = working ? words.whileWorking(agent) : commenting ? words.WHILE_COMMENTING : null;
  const clip = sceneId === null ? null : sceneClip(sceneId);
  const block = sceneId === null || clip === null ? null : splitBlock(sceneId);
  const drawn = clip === null && isDrawnPart(index);
  const canSplit = clip ? flags.trimClips : flags.splitScenes;
  const drawnWhy = drawn ? recutSplitWhy(index) : null;
  const splitWhy =
    busy ??
    (updating && !quiet
      ? words.STILL_UPDATING
      : quiet
        ? null
        : drawn
      ? drawnWhy === null
        ? null
        : SPLIT_WHY[drawnWhy]
      : clip === null
        ? words.ONLY_VIDEO_SPLITS
        : block === 'place'
          ? words.SPLIT_PLACE
          : block !== null
            ? splitBlockWords(block)
            : null);
  const split = (): void => {
    pause();
    const place = placeNow();
    splitWait.press(() => {
      backTo(place);
      splitHere();
    });
  };
  now.current = { busy, canSplit, splitWhy, split };
  const localDelete =
    sceneId !== null &&
    (canRemoveVideo(sceneId) || canRemoveRecording(sceneId) || Boolean(parts[index]?.piece) || aCopy(useFilm.getState().film, sceneId));
  const deleteWhy =
    busy ??
    (updating && !quiet
      ? words.STILL_UPDATING
      : parts.length <= 1
        ? words.ONE_SCENE_LEFT
        : quiet
          ? null
          : sceneId === null || (!localDelete && !canAsk)
            ? words.askAgent(agent)
            : null);
  // With a picture item picked, the delete tool removes that item instead of the scene.
  const pickedItem = picked === null ? undefined : laid.items.find((item) => item.id === picked && item.kind !== 'sound');
  const canDeleteScene = flags.hideScenes || flags.addClips;
  const sceneTools = pickedBand !== null || pickedItem !== undefined || canDeleteScene;
  const toolsShown = tools.some((tool) => tool.shown());
  // Comments are the Shell's (its Comments button, or C): with no tool here the bar does not show.
  const filled = flags.addClips || toolsShown || (ready && (canSplit || sceneTools));
  const addWhy = busy ?? (addVideoAvailable() ? null : words.askAgent(agent));
  return (
    <div className="pointer-events-none relative flex shrink-0 flex-col items-center pb-2" data-edit-tools-place="">
      {deleting !== null && (
        <ConfirmDialog
          open
          title={deleteSceneTitle(parts.find((p) => p.key === deleting)?.label ?? deleting)}
          description={deleteSceneDescription(agent)}
          confirmLabel="Delete"
          danger
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          onConfirm={() => {
            const i = parts.findIndex((p) => p.key === deleting);
            if (i !== -1 && !working) void askDeleteScene(i + 1, parts.length);
            setDeleting(null);
          }}
        />
      )}
      {flags.timelineRows && zoom && ready && (
        <div className="pointer-events-auto absolute top-0 right-3 flex h-9 items-center">
          <ZoomControl />
        </div>
      )}
      {/* Over the tools without taking room, so the page does not move when it comes and goes. */}
      <div className="pointer-events-auto absolute bottom-full z-20 mb-1.5">
        <Note />
      </div>
      {filled && (
      <div
        role="toolbar"
        aria-label={words.EDITING_TOOLS}
        className="pointer-events-auto flex h-9 items-center gap-0.5 rounded-xl bg-chrome px-1 shadow-chrome"
        data-edit-tools=""
      >
        {!flags.addClips ? null : addWhy === null && addsMore() ? (
          <ChromeMenu
            side="top"
            align="start"
            tip={{ label: words.ADD_VIDEO_OR_PHOTO, side: 'top' }}
            trigger={
              <ChromeButton square size="lg" aria-label={MEDIA_MENU} className="[&_svg]:size-[18px]" data-add-media="">
                <Images />
              </ChromeButton>
            }
          >
            <AddMediaItems after={null} />
          </ChromeMenu>
        ) : (
          <Tool label={words.ADD_VIDEO_OR_PHOTO} why={addWhy} icon={<Clapperboard />} onPress={() => openAddVideo(null)} />
        )}
        {tools
          .filter((tool) => tool.shown())
          .map((tool) => (
            <span key={tool.id} className="contents">
              {tool.render({ off: busy })}
            </span>
          ))}
        {ready ? (
          <>
            {(flags.addClips || toolsShown) && (canSplit || sceneTools) && <ChromeDivider />}
            {canSplit && <Tool label={words.SPLIT_AT_PLAYHEAD} why={splitWhy} icon={<Scissors />} waiting={splitWait.waiting} onPress={split} />}
            {pickedBand !== null && pickedItem === undefined ? (
              <span className="contents" data-score-delete="">
                <Tool
                  label={bandWords.removeBand(pickedBand)}
                  why={busy ?? (laid[pickedBand]?.off === true ? bandWords.bandRemoved(pickedBand) : null)}
                  icon={<Trash2 />}
                  onPress={() => void removeBand(pickedBand)}
                />
              </span>
            ) : pickedItem !== undefined ? (
              <Tool
                label={laidWords.deleteName(laidName(pickedItem))}
                why={busy ?? (pickedItem.locked === true ? objectWords.LOCKED_WHY : null)}
                icon={<Trash2 />}
                onPress={() => deleteObject({ kind: 'laid', id: pickedItem.id })}
              />
            ) : canDeleteScene ? (
              <Tool
                label={words.DELETE_SCENE}
                why={deleteWhy}
                icon={<Trash2 />}
                waiting={deleteWait.waiting}
                onPress={() => {
                  const place = placeNow();
                  deleteWait.press(() => {
                    backTo(place);
                    if (localDelete) deleteHere();
                    else setDeleting(place.key);
                  });
                }}
              />
            ) : null}
          </>
        ) : null}
      </div>
      )}
    </div>
  );
}
