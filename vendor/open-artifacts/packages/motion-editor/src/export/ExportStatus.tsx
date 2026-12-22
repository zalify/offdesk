/** The export dialog past its picks: the progress, what was saved, a file kept after its save failed, and what went wrong. */

import { announce } from '@openartifactsai/editor-kit';
import { useEffect, useRef, type ReactNode } from 'react';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { useWorking } from '../stores/working.ts';
import { formatFileSize, formatFrameRate, heldWhere, progressPercent } from './options.ts';
import { useExport, type ExportStep, type Progress } from './store.ts';
import * as words from './words.ts';

function Line({ tone = 'muted', children }: { tone?: 'muted' | 'warning' | 'plain'; children: ReactNode }): ReactNode {
  const color = tone === 'warning' ? 'text-warning' : tone === 'plain' ? '' : 'text-fg-muted';
  return <p className={`text-xs ${color}`}>{children}</p>;
}

/** Says the phase when it changes, and each quarter of the frames as they render. */
function useProgressSaid(progress: Progress, toDisk: boolean, share: number): void {
  const said = useRef('');
  const quarter = progress.phase === 'frames' ? Math.min(3, Math.floor(share / 25)) : 0;
  const step = `${progress.phase ?? ''}:${quarter}`;
  useEffect(() => {
    const [before] = said.current.split(':');
    said.current = step;
    if (progress.phase === null) return;
    if (before === progress.phase && quarter > 0) announce(words.renderingFrames(quarter * 25));
    else announce(progress.phase === 'save' && toDisk ? words.FINISHING_FILE : words.PHASES[progress.phase]);
  }, [step]);
}

function ProgressView({ progress }: { progress: Progress }): ReactNode {
  const toDisk = useExport((state) => state.disk && state.format === 'video');
  const share = progress.phase === 'save' ? 100 : progressPercent(progress.done, progress.total);
  useProgressSaid(progress, toDisk, share);
  const phase = progress.phase === null ? words.STARTING : progress.phase === 'save' && toDisk ? words.FINISHING_FILE : words.PHASES[progress.phase];
  const fps = progress.fps === undefined || progress.fps === null ? null : formatFrameRate(progress.fps);
  const counted =
    progress.phase === 'frames' && progress.total > 0 ? words.framesProgress(progress.done, progress.total, share, fps) : progress.total > 0 ? words.percent(share) : '';
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span>{phase}</span>
        <span className="tabular-nums text-fg-muted">{counted}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}>
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${share}%` }} />
      </div>
      <Line>{progress.restarted === true ? `${words.RESTARTED_ANOTHER_WAY} ${words.KEEP_OPEN}` : words.KEEP_OPEN}</Line>
    </div>
  );
}

function DoneView({ step }: { step: Extract<ExportStep, { kind: 'done' }> }): ReactNode {
  const agent = useWorking((state) => state.name);
  const kind = step.format === 'gif' ? 'gif' : 'video';
  const clearAtStart = step.format === 'mov' && step.held?.first?.t === 0;
  return (
    <div className="flex flex-col gap-2">
      <Line tone="plain">{words.exported(step.filename)}</Line>
      {step.delivery.to === 'host' ? (step.delivery.savedTo !== null ? <Line>{words.savedTo(step.delivery.savedTo)}</Line> : null) : <Line>{words.SAVED_BY_BROWSER}</Line>}
      {step.held !== null ? (
        <Line tone="warning">
          {words.heldFrames(step.held.count, step.held.total, heldWhere(step.held), kind, clearAtStart)} {step.fix !== null ? words.askToFixThen(agent) : ''}
        </Line>
      ) : null}
      {step.leftOut.fonts.length > 0 ? <Line tone="warning">{words.fontsLeftOut(step.leftOut.fonts)}</Line> : null}
      {step.leftOut.files.length > 0 ? <Line tone="warning">{words.filesLeftOut(step.leftOut.files)}</Line> : null}
    </div>
  );
}

function UnsavedView({ step }: { step: Extract<ExportStep, { kind: 'unsaved' }> }): ReactNode {
  return (
    <div className="flex flex-col gap-1" aria-live="polite">
      <Line tone="plain">{words.notSavedYet(step.format)}</Line>
      <Line>
        {step.made.file.filename} · {formatFileSize(step.made.file.blob.size)}
      </Line>
      <Line tone="warning">{words.SAVE_DIDNT_GO_THROUGH}</Line>
      <Line>{words.saveAgainHelp(step.format)}</Line>
    </div>
  );
}

/** The body for every step but the picks. */
export function ExportStatus({ step }: { step: Exclude<ExportStep, { kind: 'options' }> }): ReactNode {
  switch (step.kind) {
    case 'warning':
      return (
        <div role="alert" className="flex flex-col gap-2">
          <Line tone="warning">{words.flashesNear(formatPlaybackTime(step.at))}</Line>
          <Line>{words.FLASH_FIX}</Line>
        </div>
      );
    case 'running':
      return <ProgressView progress={step.progress} />;
    case 'done':
      return <DoneView step={step} />;
    case 'unsaved':
      return <UnsavedView step={step} />;
    case 'failed':
      return (
        <div className="flex flex-col gap-1">
          <Line tone="plain">{step.title}</Line>
          {step.message ? <Line>{step.message}</Line> : null}
        </div>
      );
    default: {
      const never: never = step;
      return never;
    }
  }
}
