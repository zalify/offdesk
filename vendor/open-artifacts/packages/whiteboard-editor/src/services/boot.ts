/**
 * Boot: connects the session, follows the color scheme, restores this tab's
 * camera, connects the Shell and the agent, starts live sync, collaboration,
 * exports and version history, and installs the board's input (tools, hover, keys,
 * clipboard, drops, the text editor's host). Returns a function that stops everything.
 */

import { connectShell, type ShellConnection } from '@openartifactsai/runtime';
import { surfaceRef } from '../canvas/BoardSurface.tsx';
import { startCollab } from '../collab/index.ts';
import { startEmbedBoard } from './embed-board.ts';
import { useBoard } from '../state/board.ts';
import { followColorScheme } from '../state/theme.ts';
import { installBenchHook } from './bench.ts';
import { installHover } from '../tools/index.ts';
import { primeAgentState, watchAgent, whenAgentSettled } from './agent.ts';
import { learnWhetherAlone } from './alone.ts';
import { announce } from './announce.ts';
import { startDrawingLayers } from './drawing-layers.ts';
import { startScreenParts } from './screen-parts.ts';
import { startLayerPlace } from './layer-place.ts';
import { startPeople } from './drawing-people.ts';
import { startDrawingLooks } from './drawing-looks.ts';
import { startWetStrokes } from './wet-strokes.ts';
import { startAutoFit } from './auto-fit.ts';
import { openedAtElement, openedAtGroup, openedAtPage, startElementDeepLinks } from './deep-links.ts';
import { installClipboard } from './clipboard.ts';
import { startCropMemory } from './crop.ts';
import { installDrop } from './drop.ts';
import { startExport } from './export.ts';
import { installKeyboard } from './keyboard.ts';
import { installCopyLinkKey } from './link-key.ts';
import { printAsShown } from './print.ts';
import { installSaveKey } from './save-key.ts';
import { installPageZoom } from './page-zoom.ts';
import { installItemHints } from './item-hints.ts';
import { installAim, installAimPointer } from './aim.ts';
import { installAreaChoice, installAreaChoicePointer, installCommentModeKeys } from './commenting.ts';
import { installZoomTool } from './zoom-tool.ts';
import { startAgentPageTurns } from './agent-page.ts';
import { startAgentTurn } from './agent-turn.ts';
import { startChangedPages } from './changed-pages.ts';
import { startFollowAgent } from './follow-agent.ts';
import { installPenClicks } from './pen-clicks.ts';
import { keepPensForTab } from './pen-session.ts';
import { installRegions } from './regions.ts';
import { installShortcutSheet } from './shortcut-sheet.ts';
import { startSession } from './session.ts';
import { setShellReport, startShell } from './shell.ts';
import { boardScope } from './storage-scope.ts';
import { startSync } from './sync.ts';
import { installTextEditHost } from './text-host.ts';
import { startTextMetrics } from './text-metrics.ts';
import { startTextPush } from './text-push.ts';
import { startTurnedAnchors } from './turned-anchor.ts';
import { startVersionHistory } from './version-history.ts';
import { keepCameraRemembered, restoreCamera } from './viewport.ts';
import { installPageNotices } from './pages.ts';
import { trackHeldPointers } from '../lib/held-pointers.ts';
import { startDrawingPaint } from './drawing-paint.ts';

let shell: ShellConnection | null | undefined;

/**
 * Connects to the Shell, if one frames the page, and asks it to keep its cover over the page until the board is
 * revealed (the App waits for the first view to settle). Call it as early as possible, before the frame's `load`.
 */
export function holdShellCover(): ShellConnection | null {
  if (shell === undefined) {
    shell = connectShell();
    shell?.report({ ready: false });
  }
  return shell;
}

/**
 * Starts the board. Call after the board surface has mounted (its input
 * listeners attach to it). Rejects when the page cannot reach its
 * document store.
 */
export async function startBoard(): Promise<() => void> {
  const stops: Array<() => void> = [];
  const stopAll = (): void => {
    for (const stop of stops.reverse()) stop();
    stops.length = 0;
  };
  const shell = holdShellCover();
  primeAgentState();
  stops.push(followColorScheme());
  stops.push(startTextMetrics());
  try {
    await startSession(shell);
    startServices(stops);
  } catch (error) {
    // The page shows why it could not open.
    shell?.report({ ready: true });
    stopAll();
    throw error;
  }
  await whenAgentSettled();
  return stopAll;
}

/** Runs `start` once the board is shown; returns a function that stops what it started (or cancels the wait). */
function onceRevealed(start: () => () => void): () => void {
  let stop: (() => void) | undefined;
  const go = (): void => {
    stop ??= start();
  };
  if (useBoard.getState().revealed) go();
  const off = useBoard.subscribe((state) => {
    if (state.revealed) go();
  });
  return () => {
    off();
    stop?.();
  };
}

/** Wait for the page list before restoring a camera. Explicit links take precedence over the tab's view. */
function startBoardView(): () => void {
  const key = boardScope();
  const start = () => {
    const atItem = openedAtElement() !== undefined || openedAtGroup() !== undefined;
    const ownView = atItem || (openedAtPage() === undefined && restoreCamera(key));
    const stopMemory = keepCameraRemembered(key);
    const stopFit = startAutoFit({ ownView });
    return () => {
      stopFit();
      stopMemory();
    };
  };
  if (useBoard.getState().status !== 'loading') return start();
  const unsubscribe = useBoard.subscribe((state) => {
    if (state.status === 'loading') return;
    unsubscribe();
    stop = start();
  });
  let stop = unsubscribe;
  return () => stop();
}

/** Starts the board's services once the session is up, adding how to stop each to `stops`. */
function startServices(stops: Array<() => void>): void {
  setShellReport({ ready: useBoard.getState().revealed });
  stops.push(useBoard.subscribe((state, previous) => {
    if (state.revealed !== previous.revealed) setShellReport({ ready: state.revealed });
  }));
  stops.push(startShell());
  stops.push(watchAgent());
  stops.push(learnWhetherAlone());
  stops.push(startSync({ announce }));
  stops.push(startBoardView());
  stops.push(keepPensForTab(boardScope()));
  stops.push(startElementDeepLinks());
  stops.push(startCollab());
  stops.push(startEmbedBoard());
  stops.push(startExport());
  stops.push(startDrawingLooks());
  stops.push(startPeople());
  stops.push(startWetStrokes());
  stops.push(startDrawingPaint());
  stops.push(startDrawingLayers());
  stops.push(startScreenParts());
  stops.push(startLayerPlace());
  stops.push(startVersionHistory());
  stops.push(installKeyboard());
  stops.push(installSaveKey());
  stops.push(installCopyLinkKey());
  stops.push(printAsShown());
  stops.push(installPageZoom());
  stops.push(installItemHints());
  stops.push(installAim());
  stops.push(installAreaChoice());
  stops.push(installCommentModeKeys());
  stops.push(installZoomTool());
  stops.push(installPenClicks());
  stops.push(installRegions());
  stops.push(installShortcutSheet());
  stops.push(installPageNotices());
  stops.push(startCropMemory());
  stops.push(installClipboard());
  stops.push(trackHeldPointers(window));
  stops.push(installTextEditHost());
  stops.push(startTextPush());
  stops.push(startTurnedAnchors());
  stops.push(installBenchHook());
  stops.push(onceRevealed(startAgentTurn));
  stops.push(onceRevealed(startChangedPages));
  stops.push(onceRevealed(startFollowAgent));
  stops.push(onceRevealed(startAgentPageTurns));
  const surface = surfaceRef.current;
  if (surface) {
    stops.push(installHover(surface));
    stops.push(installAimPointer(surface));
    stops.push(installAreaChoicePointer(surface));
    stops.push(installDrop(surface));
  }
}
