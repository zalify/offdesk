/**
 * The Design editor: canvas or focused view, floating bars, the composer
 * and the properties panel.
 */

import { uiFormat, uiText } from './i18n/locale.ts';
import { Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useBoardPaste, finishBoardPaste } from './services/clipboard.ts';
import { Button, Dialog, EmptyState, cn } from '@openartifactsai/ui';
import { useDocument } from './state/document.ts';
import { useView } from './state/view.ts';
import { session, startSession } from './services/session.ts';
import { loadProject } from './services/sync.ts';
import { askAgentToFixIndex, startPresence } from './services/agent.ts';
import { startFollow } from './services/follow.ts';
import { startShowing } from './services/show.ts';
import { startShellBridge } from './services/shell.ts';
import { startLinkedArtifacts, usePastedLinkOffer } from './services/linked-artifacts.ts';
import { installKeyboard } from './keyboard.ts';
import { placeImages } from './services/images.ts';
import { fillSlot, selectedSlot } from './services/picture-slots.ts';
import { placeVideos } from './services/videos.ts';
import { Canvas } from './components/Canvas.tsx';
import { FocusedView } from './components/FocusedView.tsx';
import { PartView } from './components/PartView.tsx';
import { isPartView, startPartView, usePart } from './services/part-view.ts';
import { Thumbnail, useThumbnail } from './components/Thumbnail.tsx';
import { ScreenFill } from './components/ScreenFill.tsx';
import { screenFills, startPrototype } from './services/prototype.ts';
import { EndCard, FootToolbar, StartCard } from './components/Toolbar.tsx';
import { AnnotateToolbar, TipGroup } from '@openartifactsai/editor-kit/react';
import { Composer } from './components/Composer.tsx';
import { PropertiesPanel, useSheetLayout } from './components/PropertiesPanel.tsx';
import { CrashBoundary } from './components/CrashBoundary.tsx';
import { FollowChip, PeerFollowChip } from './components/FollowChip.tsx';
import { CollabAside, CollabCard, useCollabAside } from './components/Collab.tsx';
import { CommentList } from './components/comments/CommentList.tsx';
import { HistoryPreview } from './components/HistoryPreview.tsx';
import { VideoShrinkNotice } from '@openartifactsai/editor-kit/video-shrink/notice';
import { startCollab } from './services/collab.ts';
import { canComment, designComments } from './services/comments.ts';
import { viewportCenter } from './services/commands.ts';
import { installClipboard } from './services/clipboard.ts';
import { startDesignSystems } from './services/design-systems.ts';
import { announce, startAnnouncer } from './services/announce.ts';
import { startArtboardSteps } from './services/artboard-steps.ts';
import { openPlaceInAddress, pageInAddress, startPageHistory } from './services/page-link.ts';
import { startRecovery } from './services/recovery.ts';
import { guardFileDrops } from '@openartifactsai/editor-kit';
import { Announcer } from '@openartifactsai/editor-kit/react';
import { FindBar } from './components/FindBar.tsx';
import { RecoveryBanner } from './components/RecoveryBanner.tsx';
import { ExportProgress } from './components/ExportProgress.tsx';
import { ExportNotesDialog } from './components/ExportNotes.tsx';
import { MissingFontDialog } from './components/MissingFont.tsx';
import { loadAddedFonts } from './services/added-fonts.ts';
import { FileChangedDialog } from './components/FileChanged.tsx';
import { ShortcutSheet } from './components/ShortcutSheet.tsx';
import { startFirstArtboard } from './services/first-artboard.ts';
import { startPictureCutouts } from './services/picture-edit.ts';
import { startTweakAnswers } from './services/tweaks.ts';
import { startPeerFollow } from './services/peer-follow.ts';

/**
 * Turns to the page (or artboard) the design opens on. Runs as soon as the
 * project is loaded, before the canvas first renders, so its first fit frames
 * that page and not every page at once.
 */
function openLaunchView(): void {
  const { canvas } = useDocument.getState();
  const view = useView.getState();
  const launch = canvas.launch;
  const firstPage = canvas.pages[0]?.id ?? null;
  // A link to a place (`#artboard-<name>`, `#page-<id>`) or a page (`#page=<id>`) wins over the launch view.
  const linked = pageInAddress();
  if (!openPlaceInAddress()) {
    view.setPage(linked ?? (launch?.view === 'canvas' && launch.page && canvas.pages.some((p) => p.id === launch.page) ? launch.page : firstPage));
    if (!linked && launch?.view === 'focused' && canvas.boards[launch.file]) view.focus(launch.file);
  }
}

/** Connects, loads and applies the launch view. Runs once. */
async function boot(): Promise<void> {
  try {
    await startSession();
  } catch (error) {
    useDocument.getState().fail(error instanceof Error ? error.message : String(error));
    return;
  }
  // Framed at one artboard, or a preview: that artboard alone, read-only, and none of the canvas's own services.
  let part = false;
  await loadProject(() => {
    part = startPartView();
    if (!part) openLaunchView();
  });
  if (useDocument.getState().status !== 'ready') return;
  if (part) {
    startShellBridge();
    document.title = useDocument.getState().title || uiText('Design');
    return;
  }
  startPrototype();
  startPageHistory();
  startDesignSystems();
  startAnnouncer();
  startArtboardSteps();
  startFirstArtboard();
  startRecovery();
  startPresence();
  startPeerFollow();
  startPictureCutouts();
  startTweakAnswers();
  startFollow();
  startShowing();
  startCollab();
  startShellBridge();
  startLinkedArtifacts();
  // Added fonts, and the installed ones when the page may list them: the missing-font question needs both.
  void loadAddedFonts();
  document.title = useDocument.getState().title || uiText('Design');
}

let booted = false;

/** A load still running after this long says so (screen readers hear it too). */
const SLOW_LOAD_MS = 20_000;

function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas">
      <Loader2 className="size-5 animate-spin text-fg-subtle" aria-label={uiText("Loading")} />
      <div role="status" aria-live="polite" className="sr-only">
        {slow ? uiText('Still loading.') : ''}
      </div>
    </div>
  );
}

/** What is said when the saved layout stops (or starts again) being readable: the design is read-only meanwhile. */
export const LAYOUT_WORDS = {
  damaged: uiText('This design is read-only for now. Its saved layout has a problem. Ask the agent to fix the layout.'),
  damagedForViewer: uiText('This design\u2019s saved layout has a problem. Someone who can edit it can ask the agent to fix the layout.'),
  fixed: uiText('Layout fixed. You can edit this design again.'),
  fixedReadOnly: uiText('Layout fixed'),
} as const;

/** Announces a damaged canvas index once it is seen, and that it is fixed once it reads again. */
function useLayoutProblemAnnouncement(ready: boolean, canvasError: string | null, readOnly: boolean): void {
  const announced = useRef(false);
  useEffect(() => {
    if (!ready) return;
    if (canvasError) {
      announced.current = true;
      const canRepair = !readOnly && Boolean(session().agent) && session().viewer.role === 'owner';
      announce(canRepair ? LAYOUT_WORDS.damaged : LAYOUT_WORDS.damagedForViewer);
      return;
    }
    if (!announced.current) return;
    announced.current = false;
    announce(readOnly ? LAYOUT_WORDS.fixedReadOnly : LAYOUT_WORDS.fixed);
  }, [ready, canvasError, readOnly]);
}

export function App() {
  usePastedLinkOffer();
  const status = useDocument((s) => s.status);
  const thumbnail = useThumbnail();
  const error = useDocument((s) => s.error);
  const readOnly = useDocument(s => s.readOnly);
  const pendingPaste = useBoardPaste(s => s.pending);
  const canvasError = useDocument((s) => s.canvasError);
  const title = useDocument((s) => s.title);
  const mode = useView((s) => s.mode);
  const focused = useView((s) => s.focused);
  const panelOpen = useView((s) => s.panelOpen);
  const toolbarTop = useView((s) => s.toolbarTop);
  const narrow = useSheetLayout();
  // In Prototype view a playing screen in Fill takes the canvas's place.
  const fills = useView(screenFills);
  const screen = useView((s) => s.screen?.file ?? null);
  const aside = useCollabAside();
  const part = usePart((s) => s.shown);
  // In comment mode the annotation tools take the foot toolbar's seat (or the free one when the toolbar is at the top).
  const marking = designComments.store((s) => s.on && s.available) && canComment();
  // The canvas tools stay over the Properties sheet of a narrow window.
  const sheetOpen = narrow && !aside && panelOpen && mode === 'canvas';
  const floatingPanel = !narrow && !aside && panelOpen && mode === 'canvas';
  useLayoutProblemAnnouncement(status === 'ready', canvasError, readOnly);

  useEffect(() => {
    if (!booted) {
      booted = true;
      void boot();
    }
    // The part view edits nothing: no editing keys, pastes or drops.
    if (isPartView()) return guardFileDrops(window);
    const offKeys = installKeyboard();
    const offDrops = guardFileDrops(window);
    return () => {
      offKeys();
      offDrops();
    };
  }, []);

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);

  // Copy, cut and paste; pasted images become image notes at the viewport center, or fill a selected picture slot.
  useEffect(
    () =>
      isPartView() ? undefined : installClipboard((files) => {
        const images = files.filter((file) => file.type.startsWith('image/'));
        const videos = files.filter((file) => !file.type.startsWith('image/'));
        // One picture with a picture slot selected goes into the slot.
        const slot = files.length === 1 && images.length === 1 ? selectedSlot() : null;
        if (slot) {
          void fillSlot(slot, images[0]!).then((filled) => {
            if (!filled) void placeImages(images, viewportCenter());
          });
          return;
        }
        if (images.length) void placeImages(images, viewportCenter());
        if (videos.length) void placeVideos(videos, viewportCenter(), 'pasted');
      }),
    [],
  );

  if (status === 'loading') return <Loading />;
  if (status === 'error') {
    return (
      <div className="h-full bg-canvas">
        <EmptyState icon={<TriangleAlert className="size-6" />} title={uiText("This design could not be opened")}>
          {error}
        </EmptyState>
      </div>
    );
  }

  if (thumbnail.path && thumbnail.requested) return <CrashBoundary><Thumbnail path={thumbnail.path} /></CrashBoundary>;

  if (part) {
    return (
      <CrashBoundary>
        <div className="h-full bg-canvas text-fg">
          <PartView path={part.path} play={part.play} />
          <Announcer />
        </div>
      </CrashBoundary>
    );
  }

  // A render error shows a reload card instead of a blank page.
  return (
    <CrashBoundary>
      <div data-design-cover={thumbnail.path ? 'available' : undefined} className="flex h-full bg-canvas text-fg">
        {/* Paint behind the floating inspector, keeping the tools and zoom-to-fit in the unobscured area. */}
        <main className={cn('relative min-w-0 flex-1', floatingPanel && '[&>[data-canvas-surface]]:w-screen')}>
          {mode === 'focused' && focused ? <FocusedView path={focused} /> : fills && screen ? <ScreenFill path={screen} /> : <Canvas />}
          {mode === 'canvas' ? (
            <TipGroup>
              <div data-focus-region="top" className="pointer-events-none absolute left-3 top-3 flex max-w-[calc(100%-24px)] gap-2">
                <StartCard compact={toolbarTop} />
              </div>
              <div data-focus-region="top" className={cn('pointer-events-none right-3 top-3 flex gap-2', floatingPanel ? 'fixed' : 'absolute')}>
                <CollabCard />
                <EndCard />
              </div>
              {/* Below the corner cards: the toolbar when it sits at the top, find, the restore offer. */}
              <div className="pointer-events-none absolute inset-x-0 top-[56px] flex flex-col items-center gap-2 px-2">
                <div data-focus-region="find" className="contents">
                  <FindBar />
                </div>
                <RecoveryBanner />
              </div>
              <div className={cn('pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-2 pb-3', sheetOpen && 'fixed z-50')}>
                <PeerFollowChip />
                <FollowChip />
                <div data-focus-region="composer" className="contents">
                  <Composer />
                </div>
                {marking && !fills ? (
                  <AnnotateToolbar comments={designComments} className="pointer-events-none flex w-full justify-center" />
                ) : toolbarTop || fills ? null : (
                  <FootToolbar />
                )}
              </div>
            </TipGroup>
          ) : (
            <>
              <div className="pointer-events-none absolute inset-x-0 top-[56px] flex flex-col items-center gap-2 px-2">
                <div data-focus-region="find" className="contents">
                  <FindBar />
                </div>
                <RecoveryBanner />
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                <Composer />
              </div>
            </>
          )}
          {canvasError ? (
            <div className="absolute inset-x-0 top-16 mx-auto w-fit max-w-[90%] rounded-lg bg-danger px-3 py-2 text-[12px] text-white shadow">
              {uiFormat`Not saved. canvas.json could not be read (${canvasError}). The editor will not change it until it is fixed.`}
              {!readOnly && session().agent && session().viewer.role === 'owner' ? <button className="ml-2 underline" onClick={() => void askAgentToFixIndex(canvasError)}>{uiText("Ask agent to fix")}</button> : null}
            </div>
          ) : null}
          {pendingPaste ? (
            <Dialog
              open
              title={uiText('Paste artboards from another canvas?')}
              description={uiText('Only include component code if you trust the source. Without code, the artboards keep their static content.')}
              onOpenChange={open => { if (!open) finishBoardPaste('cancel'); }}
              footer={
                <div className="flex flex-wrap justify-end gap-2">
                  <Button onClick={() => finishBoardPaste('cancel')}>{uiText('Cancel')}</Button>
                  <Button onClick={() => finishBoardPaste('static')}>{uiText('Paste without code')}</Button>
                  <Button onClick={() => finishBoardPaste('code')}>{uiText('Paste with code')}</Button>
                </div>
              }
            >
              <p className="max-h-36 overflow-y-auto break-words">
                {pendingPaste.payload.boards.map(board => board.entry.title || board.path).join(', ')}
              </p>
            </Dialog>
          ) : null}
          <HistoryPreview />
          <ExportProgress />
          <ExportNotesDialog />
          <MissingFontDialog />
          <FileChangedDialog />
          <ShortcutSheet />
          <CommentList />
          <Announcer />
          <VideoShrinkNotice />
        </main>
        <div data-focus-region="panel" className="contents">
          {aside ? <CollabAside /> : panelOpen && mode === 'canvas' ? <PropertiesPanel /> : null}
        </div>
      </div>
    </CrashBoundary>
  );
}
