import { videoFlags } from './host/flags.ts';
import { useEffect, useRef, type ReactElement } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Announcer } from '@openartifactsai/editor-kit/react';
import { FilmAllComments } from './comments/CommentPages.tsx';
import { useAppPhase } from './app/start.ts';
import { OPEN_FAILED, OPENING } from './app/words.ts';
import { useAgentBadge } from './comments/CommentLayer.tsx';
import { TimelineCard } from './comments/TimelineCard.tsx';
import { COMMENTS_HINT } from './comments/words.ts';
import { SidePanel } from './panels/SidePanel.tsx';
import { EditTools } from './edit-tools/EditTools.tsx';
import { Notices } from './player/Notices.tsx';
import { Player } from './player/Player.tsx';
import { useAutoplay } from './player/autoplay.ts';
import { useFollowChanges } from './player/follow-changes.ts';
import { useToastPlacement } from './player/toasts.ts';
import { SceneWords } from './reading/SceneWords.tsx';
import { Timeline } from './timeline/Timeline.tsx';
import { useFilmStrip, useFloatingTools, useStripFit } from './timeline/strip-fit.ts';
import { useStripGrowth } from './timeline/strip-height.ts';
import { useUi } from './stores/ui.ts';
import { useWorking } from './stores/working.ts';
import { setFullscreenTarget } from './transport/fullscreen.ts';
import { useToolbarWidths, viewStripInset } from './transport/placement.ts';
import { PlayRow } from './transport/PlayRow.tsx';
import { TopBars, Transport, useToolbarPlace, useToolbarRoom } from './transport/Transport.tsx';
import { SpokenLines } from './voiceover/SpokenLines.tsx';
import { PageDialog } from './versions/Pages.tsx';
import { RenameDialog } from './versions/RenameDialog.tsx';
import { ShortcutHelp } from './keyboard/ShortcutHelp.tsx';
import { FilmFind } from './find/FilmFind.tsx';
import { ObjectMenu } from './objects/ObjectMenu.tsx';
import { FilmHistoryDialog } from './history/FilmHistoryDialog.tsx';
import { CustomRatioDialog } from './versions/CustomRatioDialog.tsx';
import { ViewGrid } from './versions/ViewGrid.tsx';
import { ViewStrip } from './versions/ViewStrip.tsx';
import { Storyboard } from './storyboard/Storyboard.tsx';
import { FirstLooks } from './looks/FirstLooks.tsx';
import { useBoardShown } from './storyboard/board.ts';

function VideoPage(): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const agent = useAgentBadge();
  const fullscreen = useUi((s) => s.fullscreen);
  useToolbarRoom(root);
  useToastPlacement();
  useAutoplay();
  useFollowChanges();
  useStripFit(root, stage, videoFlags().timelineRows, fullscreen, useStripGrowth());
  const floating = useFloatingTools();
  const strip = useFilmStrip();
  const wide = useToolbarPlace() === 'top';
  const watching = useWorking((s) => s.watching);
  const board = useBoardShown();
  const tools = wide && floating && !board ? <EditTools zoom={!strip} /> : null;
  const inset = useToolbarWidths(viewStripInset);
  useEffect(() => {
    setFullscreenTarget(document.documentElement);
    return () => setFullscreenTarget(null);
  }, []);
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-chrome text-chrome-fg">
      <main ref={root} className="relative flex min-w-0 flex-1 flex-col bg-chrome">
        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] items-center">
          <TopBars />
          <ViewStrip inset={wide && !strip ? inset : undefined} />
        </div>
        <Notices />
        <div ref={stage} className="relative flex min-h-0 flex-1 flex-col">
          <Player />
          <ViewGrid />
          <Storyboard />
          <FirstLooks />
          <FilmFind />
          <ObjectMenu />
        </div>
        {strip ? tools : null}
        {wide && strip ? <PlayRow /> : null}
        <Timeline />
        {strip ? null : tools}
        <Transport />
        <SceneWords />
        <SpokenLines />
      </main>
      {watching ? null : <SidePanel />}
      <TimelineCard agent={agent} />
      <FilmAllComments agent={agent} top={8} hint={COMMENTS_HINT} />
      <Announcer />
      <RenameDialog />
      <PageDialog />
      <ShortcutHelp />
      <CustomRatioDialog />
      <FilmHistoryDialog />
    </div>
  );
}

export function App(): ReactElement {
  const phase = useAppPhase((s) => s.phase);
  const error = useAppPhase((s) => s.error);
  switch (phase) {
    case 'starting':
      return (
        <div role="status" className="flex h-dvh items-center justify-center gap-2 bg-chrome text-[13px] text-chrome-muted">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          {OPENING}
        </div>
      );
    case 'failed':
      return (
        <div role="alert" className="flex h-dvh flex-col items-center justify-center gap-1 bg-chrome px-6 text-center">
          <p className="text-[15px] font-medium">{OPEN_FAILED}</p>
          {error !== null ? <p className="text-[13px] text-chrome-muted">{error}</p> : null}
        </div>
      );
    case 'ready':
      return <VideoPage />;
    default: {
      const never: never = phase;
      return never;
    }
  }
}
