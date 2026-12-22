/**
 * Starts the page: the compact inspector look, the host connection and live sync (`host/boot.ts`), then the film engine, the keyboard,
 * comments, full screen and the view context. Resolves to a function that stops it all.
 */

import { videoFlags } from '../host/flags.ts';
import { watchChangedScenes } from '../timeline/changed-scenes.ts';
import { watchScenePick } from '../timeline/scene-pick.ts';
import { create } from 'zustand';
import { guardFileDrops } from '@openartifactsai/editor-kit';
import runtime from 'virtual:motion-stage-runtime';
import { FilmEngine } from '../engine/film-engine.ts';
import { setFilmEngine } from '../engine/engine-context.ts';
import { startRetypedUpkeep } from '../engine/retyped-upkeep.ts';
import { disposeSnapshotPixels } from '../engine/snapshot-pixels.ts';
import { registerUndoShortcuts } from '../engine/undo.ts';
import { assetBytes, assetUrl } from '../host/assets.ts';
import { pageFontsIo } from '../host/fonts.ts';
import { startVideoPage } from '../host/boot.ts';
import { filmSource } from '../host/live-film.ts';
import { installShortcuts } from '../keyboard/install.ts';
import { registerLetterKeysRow } from '../keyboard/LetterKeysRow.tsx';
import { installShortcutHelp } from '../keyboard/ShortcutHelp.tsx';
import { registerMoreUndo } from '../panels/UndoMenu.tsx';
import { installFilmFind } from '../find/FilmFind.tsx';
import { registerMorePlaybackRows } from '../transport/MorePlaybackRows.tsx';
import { watchFullscreenTab } from '../keyboard/fullscreen-tab.ts';
import { registerPlaybackShortcuts } from '../keyboard/shortcuts.ts';
import { startComments } from '../comments/comments.ts';
import { registerCommentShortcuts } from '../comments/keys.ts';
import { watchFullscreen } from '../transport/fullscreen.ts';
import { installTweaks } from '../tweaks/install.ts';
import { installGroups } from '../group/install.ts';
import { installLayers } from '../layers/install.ts';
import { installStyle } from '../style/install.ts';
import { installMedia } from '../media/install.ts';
import { watchKeyboardLift } from '../panels/keyboard-lift.ts';
import { installVoiceover } from '../voiceover/install.ts';
import { installExport } from '../export/install.ts';
import { installReading } from '../reading/install.ts';
import { installClips } from '../clips/install.ts';
import { installRecording } from '../recording/install.ts';
import { installLaid } from '../laid/install.ts';
import { installScoreBands } from '../score-bands/install.ts';
import { installSnapGuides } from '../snap/guides.ts';
import { watchBlankStart } from '../blank/blank-start.ts';
import { installTitles } from '../titles/install.ts';
import { installCaptions } from '../captions/install.ts';
import { installSceneMoves } from '../timeline/SceneMoves.tsx';
import { installTransitionRow } from '../timeline/TransitionRow.tsx';
import { markInspector } from '../panels/inspector.ts';
import { watchStaleBuild } from './stale-build.ts';
import { answerInspections } from '../inspection/answer.ts';
import { startEditActivity } from './edit-activity.ts';
import { resumeOnReload } from './resume.ts';
import { startViewContext } from './view-context.ts';
import { startSpeed } from '../transport/speed.ts';
import { startFilmHistory } from '../history/install.ts';
import { installVersions } from '../versions/install.ts';
import { installThumbnail } from '../thumbnail/install.ts';
import { installReview } from '../review/install.ts';
import { registerStoryboard } from '../storyboard/StoryboardButton.tsx';
import { installFirstLooks } from '../looks/store.ts';
import { disposeLookStills } from '../looks/stills.ts';
import { answerRenames } from '../host/rename.ts';

export type AppPhase = 'starting' | 'ready' | 'failed';

export const useAppPhase = create<{ phase: AppPhase; error: string | null }>()(() => ({ phase: 'starting', error: null }));

export async function startVideoApp(): Promise<() => void> {
  const unmarkInspector = markInspector();
  const page = await startVideoPage();
  const flags = videoFlags();
  const engine = new FilmEngine({ runtime, source: filmSource, assets: { bytes: assetBytes, url: assetUrl }, fonts: pageFontsIo });
  setFilmEngine(engine);
  const stops: (() => void)[] = [
    unmarkInspector,
    page.stop,
    () => {
      setFilmEngine(null);
      engine.dispose();
      disposeSnapshotPixels();
    },
    installShortcuts(window),
    guardFileDrops(window),
    watchStaleBuild(window),
    registerPlaybackShortcuts(),
    registerCommentShortcuts(),
    startComments(),
    watchFullscreen(),
    watchFullscreenTab(),
    registerUndoShortcuts(),
    installTweaks(),
    ...(flags.layers ? [installLayers()] : []),
    installStyle(),
    ...(flags.media ? [installMedia()] : []),
    watchKeyboardLift(window),
    installVoiceover(),
    installExport(),
    installReading(),
    installClips(),
    ...(flags.recording || flags.script ? [installRecording()] : []),
    installLaid(),
    ...(flags.timelineRows && flags.musicRows ? [installScoreBands()] : []),
    ...(flags.titles ? [installTitles()] : []),
    installCaptions(),
    installTransitionRow(),
    installSceneMoves(),
    registerLetterKeysRow(),
    installShortcutHelp(),
    registerMoreUndo(),
    installFilmFind(),
    registerMorePlaybackRows(),
    installThumbnail(),
    installReview(),
    ...(flags.storyboard ? [registerStoryboard()] : []),
    ...(flags.firstLooks ? [installFirstLooks(), disposeLookStills] : []),
    installSnapGuides(),
    ...(flags.layers || flags.shapes || flags.titles ? [installGroups()] : []),
    ...(flags.addClips || flags.shapes || flags.titles ? [watchBlankStart()] : []),
    watchChangedScenes(engine),
    watchScenePick(),
  ];
  if (page.session !== null) {
    stops.push(installVersions(), answerRenames(), startFilmHistory(), resumeOnReload(engine));
    engine.start();
    stops.push(answerInspections(page.session), startViewContext(), startEditActivity(), startRetypedUpkeep(), startSpeed());
  }
  useAppPhase.setState({ phase: 'ready' });
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}

/** Starts the page once; a failure shows on the page instead of a blank one. */
export function bootVideoApp(): void {
  startVideoApp().catch((error: unknown) => {
    console.error('video: the page could not start', error);
    useAppPhase.setState({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
  });
}
