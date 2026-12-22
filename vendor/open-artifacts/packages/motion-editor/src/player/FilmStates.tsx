import { videoFlags } from '../host/flags.ts';
import type { ReactElement, ReactNode } from 'react';
import { CircleAlert, Clapperboard, LoaderCircle } from 'lucide-react';
import { Button } from '@openartifactsai/ui';
import { ratioName, shapeIdOfSize, shownRatio, type ScenesFile } from '@openartifactsai/motion-core';
import { askFixError } from '../agent/requests.ts';
import { EmptyFilmAdd } from '../clips/AddVideoEntries.tsx';
import { WaitingPicture } from '../presence/Presence.tsx';
import { presenceShown } from '../presence/watch.ts';
import { useFilm, type StageProblem } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { useWaitingAnnouncement } from './waiting-announcement.ts';
import { WaitingCursor, filmPlan } from './WaitingCursor.tsx';
import { filmView } from './waiting.ts';
import * as words from './words.ts';

/** The film's shape as the agent set it in `scenes.json`: its name and ratio. */
function shapeText(scenes: ScenesFile): string {
  const size = { width: scenes.width, height: scenes.height };
  const id = shapeIdOfSize(size);
  return words.filmShape(id === null ? null : words.SHAPE_NAMES[id], ratioName(shownRatio(size)));
}

function Cover({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'dim' }): ReactElement {
  return (
    <div
      className={`absolute inset-0 z-[5] flex flex-col items-center justify-center gap-2 px-6 text-center ${tone === 'dim' ? 'bg-black/55 text-white' : 'bg-stage-ground text-chrome-fg'}`}
      role="status"
    >
      {children}
    </div>
  );
}

function ErrorCover({ problem }: { problem: StageProblem }): ReactElement {
  const agent = useWorking((s) => s.name);
  const canAsk = useWorking((s) => s.canAsk);
  return (
    <Cover tone="dim">
      <CircleAlert className="size-6" aria-hidden="true" />
      <p className="text-[15px] font-medium">{words.STOPPED_WITH_ERROR}</p>
      <p className="text-[13px] opacity-80">{problem.phase === 'load' ? words.IN_LOADING : words.IN_RENDERING}</p>
      {problem.at !== null ? <p className="text-[13px] opacity-80">{words.failedAt(formatPlaybackTime(problem.at))}</p> : null}
      <pre className="max-h-32 max-w-[min(560px,100%)] overflow-auto whitespace-pre-wrap rounded-md bg-black/40 px-3 py-2 text-left font-mono text-[12px]">
        {problem.message}
      </pre>
      {canAsk ? (
        <Button variant="primary" onClick={() => void askFixError(problem)}>
          {words.askToFix(agent)}
        </Button>
      ) : null}
    </Cover>
  );
}

/** Where the picture will be, the film's shape, behind what the cover says while the agent makes the film. */
function WaitingStage(): ReactElement | null {
  const box = useUi((s) => s.stageBox);
  if (box === null || !presenceShown()) return null;
  return (
    <div aria-hidden="true" data-presence-waiting-stage="" className="pointer-events-none absolute -z-10 overflow-hidden rounded-xl" style={box}>
      <WaitingPicture />
    </div>
  );
}

/** What covers the picture while there is none to show: connecting, empty, loading, or stopped by an error. */
export function FilmStates(): ReactElement | null {
  const sync = useWorking((s) => s.sync);
  const activity = useWorking((s) => s.activity);
  const agent = useWorking((s) => s.name);
  const canAsk = useWorking((s) => s.canAsk);
  const waitsOnYou = useWorking((s) => s.waitsOnYou);
  const hasScript = useFilm((s) => s.hasScript);
  const stage = useFilm((s) => s.stage);
  const problem = useFilm((s) => s.stageProblem);
  const scenes = useFilm((s) => s.scenes);
  const view = filmView({ sync, hasScript, stage, problem, activity });
  useWaitingAnnouncement(view.kind === 'starting' && waitsOnYou);
  switch (view.kind) {
    case 'playing':
      return null;
    case 'connecting':
    case 'loading':
      return (
        <Cover>
          <LoaderCircle className="size-5 animate-spin text-chrome-muted" aria-hidden="true" />
          <p className="text-[13px] text-chrome-muted">{words.LOADING}</p>
        </Cover>
      );
    case 'unavailable':
      return (
        <Cover>
          <p className="text-[13px] text-chrome-muted">{words.LIVE_SYNC_UNAVAILABLE}</p>
          <Button onClick={() => location.reload()}>{words.RELOAD}</Button>
        </Cover>
      );
    case 'starting': {
      const plan = filmPlan(scenes);
      const said = waitsOnYou ? words.WAITING_FOR_YOU : plan === null ? words.gettingStarted(agent) : words.makingYourAnimation(agent);
      if (videoFlags().workingCursor && activity === 'working')
        return (
          <Cover>
            <WaitingStage />
            <WaitingCursor plan={plan} waitsOnYou={waitsOnYou} />
            <p className="sr-only">{said}</p>
            <p className="text-[13px] text-chrome-muted">{words.PLAYS_HERE_YOURS}</p>
            {videoFlags().ratios && scenes !== null ? (
              <p data-film-shape="" className="text-xs text-chrome-muted">
                {shapeText(scenes)}
              </p>
            ) : null}
          </Cover>
        );
      return (
        <Cover>
          <WaitingStage />
          {waitsOnYou ? null : <LoaderCircle className="size-5 animate-spin text-chrome-muted" aria-hidden="true" />}
          <p className="text-[15px] font-medium">{said}</p>
          <p className="text-[13px] text-chrome-muted">{words.PLAYS_HERE_YOURS}</p>
          {videoFlags().ratios && scenes !== null ? (
            <p data-film-shape="" className="text-xs text-chrome-muted">
              {shapeText(scenes)}
            </p>
          ) : null}
        </Cover>
      );
    }
    case 'empty':
      return (
        <Cover>
          <Clapperboard className="size-6 text-chrome-muted" aria-hidden="true" />
          <p className="text-[15px] font-medium">{words.NO_ANIMATION}</p>
          <p className="text-[13px] text-chrome-muted">{canAsk ? words.NOTHING_TO_PLAY : words.PLAYS_HERE}</p>
          <EmptyFilmAdd />
        </Cover>
      );
    case 'error':
      return <ErrorCover problem={view.problem} />;
    default: {
      const never: never = view;
      return never;
    }
  }
}
