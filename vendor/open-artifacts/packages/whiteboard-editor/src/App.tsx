/**
 * The Whiteboard editor: connects to the host, starts live sync, and lays
 * out the board surface with its floating chrome.
 *
 * ```
 * .wb-root
 *   BoardStop                        the board's entry stop in the tab order
 *   BoardContextMenu                 right-click / long-press menus
 *     BoardSurface
 *       camera layer (board units)   ElementsLayer, UploadPlaceholders, CollabBoardLayer, NextItemOffer
 *       overlay (screen units)       SelectionOverlay, CollabOverlay
 *   TimerEndGlow, BoardPill, BoardFoot, SelectionBar, LinkCard, CollabChrome,
 *   FollowAgentBanner, AimBar, AreaChoiceBar, SizeFields, FindBar, GestureNotice,
 *   VideoShrinkNotice                the toast while videos over the limit are shrunk
 *   BoardNotices                     places the notices and toasts in the end corner
 *   VersionHistory                   the history panel and a past version's preview
 * .wb-veil                           over the board until its first view settles
 * ```
 */

import { uiText } from './i18n/locale.ts';
import { useEffect, useState } from 'react';
import { ExportDeliveryDialog, ExportNotesDialog } from '@openartifactsai/editor-kit/react';
import { VideoShrinkNotice } from '@openartifactsai/editor-kit/video-shrink/notice';
import { EmptyState } from '@openartifactsai/ui';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { BoardSurface } from './canvas/BoardSurface.tsx';
import { BoardStop } from './canvas/BoardStop.tsx';
import { CollabBoardLayer, CollabChrome, CollabOverlay, UploadPlaceholders } from './collab/index.ts';
import { WetInk } from './elements/WetInk.tsx';
import { JumpFlash } from './ui/JumpChrome.tsx';
import { ZoomSheet } from './canvas/ZoomSheet.tsx';
import { ElementsLayer } from './elements/ElementsLayer.tsx';
import { FindBar } from './find/FindBar.tsx';
import { NextItemOffer } from './selection/NextItemOffer.tsx';
import { SelectionOverlay } from './selection/SelectionOverlay.tsx';
import { focusBoardHome } from './elements/embed-control.ts';
import { sayExportSaved } from './services/export.ts';
import { useBoardRecovery, showBoardMedia } from './services/load-recovery.ts';
import { maybeSession } from './services/session.ts';
import { startBoard } from './services/boot.ts';
import { waitForViewportReady } from './services/reveal.ts';
import { setBoardRevealed, useBoard } from './state/board.ts';
import { BoardPill } from './ui/BoardPill.tsx';
import { PagesBar } from './ui/PagesBar.tsx';
import { PageLinkTools } from './ui/PageMentions.tsx';
import { FollowAgentBanner } from './ui/FollowAgentBanner.tsx';
import { TurnDone } from './ui/TurnLayer.tsx';
import { AimBar } from './ui/AimBar.tsx';
import { AreaChoiceBar } from './ui/AreaChoiceBar.tsx';
import { SizeFields } from './ui/SizeFields.tsx';
import { GestureNotice } from './ui/GestureNotice.tsx';
import { BoardNotices } from './ui/BoardNotices.tsx';
import { ReplaceHint } from './ui/ReplaceHint.tsx';
import { BoardContextMenu } from './ui/ContextMenu.tsx';
import { LinkCard } from './ui/LinkCard.tsx';
import { SelectionBar } from './ui/SelectionBar.tsx';
import { TimerEndGlow } from './ui/Timer.tsx';
import { ShortcutSheet } from './ui/ShortcutSheet.tsx';
import { BoardFoot } from './ui/Toolbar.tsx';
import { VersionHistory } from './ui/VersionHistory.tsx';
import './tools/index.ts';

type Phase = { kind: 'starting' } | { kind: 'ready' } | { kind: 'failed'; message: string };

/**
 * The running board. Starting it wires page-wide singletons (the session,
 * the sync engine, input listeners), so it starts once per page: React's
 * development double mount (unmount, then mount again at once) keeps the
 * same run instead of tearing it down under the second mount.
 */
let run: { ready: Promise<() => void>; holders: number; stopTimer: ReturnType<typeof setTimeout> | undefined } | null = null;

/** Starts the board, or joins the run already started. */
function holdBoard(): Promise<unknown> {
  run ??= { ready: startBoard(), holders: 0, stopTimer: undefined };
  clearTimeout(run.stopTimer);
  run.stopTimer = undefined;
  run.holders += 1;
  return run.ready;
}

/** Leaves the run; the last holder stops it, unless the editor mounts again right away. */
function releaseBoard(): void {
  const current = run;
  if (!current) return;
  current.holders -= 1;
  if (current.holders > 0) return;
  current.stopTimer = setTimeout(() => {
    if (run !== current || current.holders > 0) return;
    run = null;
    current.ready.then(
      (stop) => stop(),
      () => {},
    );
  }, 0);
}

/** A board still opening after this long says so (screen readers hear it too). */
const SLOW_LOAD_MS = 20_000;

/** The editor root. */
export function App() {
  const paused = useBoardRecovery((state) => state.paused);
  const loaded = useBoard((state) => state.status !== 'loading');
  const revealed = useBoard((state) => state.revealed);
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (revealed) return;
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => clearTimeout(timer);
  }, [revealed]);

  useEffect(() => {
    let cancelled = false;
    holdBoard()
      .then(() => {
        if (!cancelled) setPhase({ kind: 'ready' });
      })
      .catch((error: unknown) => {
        if (!cancelled) setPhase({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      cancelled = true;
      releaseBoard();
    };
  }, []);

  // The board is shown once loaded and its first view has settled (see services/reveal.ts).
  useEffect(() => {
    if (phase.kind !== 'ready' || !loaded || revealed) return;
    const controller = new AbortController();
    void waitForViewportReady(controller.signal).then(() => {
      if (!controller.signal.aborted) setBoardRevealed(true);
    });
    return () => controller.abort();
  }, [phase.kind, loaded, revealed]);

  if (phase.kind === 'failed') {
    return (
      <EmptyState icon={<TriangleAlert className="size-6" />} title={uiText("This board could not open")}>
        {phase.message}
      </EmptyState>
    );
  }

  const ready = phase.kind === 'ready';
  return (
    <div className="wb-root">
      <BoardNotices />
      <div inert={!revealed} className="contents">
        {/* Beside the surface, not in it: focus handed back to the surface must not land on the stop. */}
        <BoardStop />
        <BoardContextMenu>
          <BoardSurface
            overlay={ready ? <><SelectionOverlay /><CollabOverlay /><JumpFlash /><ZoomSheet /></> : null}
            elements={<ElementsLayer />}
          >
            {ready && <WetInk />}
            {ready && <UploadPlaceholders />}
            {ready && <CollabBoardLayer />}
            {ready && <NextItemOffer />}
          </BoardSurface>
        </BoardContextMenu>
        {ready && (
          <>
            {paused && <div role="status" className="wb-recovery">
              {maybeSession()?.canEdit
                ? uiText("This board didn\u2019t finish loading last time, so images and web embeds are off for now. They\u2019re still saved. If you know which one caused it, delete it first.")
                : uiText("This board didn\u2019t finish loading last time, so images and web embeds are off for now. They\u2019re still saved.")}
              <button type="button" onClick={() => void showBoardMedia()}>{uiText("Show pictures and embeds")}</button>
            </div>}
            <TimerEndGlow />
            <PagesBar />
            <PageLinkTools />
            <BoardPill />
            <BoardFoot />
            <SelectionBar />
            <LinkCard />
            <CollabChrome />
            <TurnDone />
            <FollowAgentBanner />
            <AimBar />
            <AreaChoiceBar />
            <SizeFields />
            <FindBar />
            <GestureNotice />
            <ReplaceHint />
            <VideoShrinkNotice />
            <VersionHistory />
            <ShortcutSheet />
            <ExportDeliveryDialog downloads={maybeSession()?.downloads ?? null} onSaved={sayExportSaved} />
            <ExportNotesDialog home={focusBoardHome} />
          </>
        )}
      </div>
      {!revealed && (
        <div className="wb-veil" data-wb-veil="" role="status">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
          <span>{uiText("Opening the board\u2026")}</span>
          {slow ? <span className="sr-only">{uiText("Still loading.")}</span> : null}
        </div>
      )}
    </div>
  );
}
