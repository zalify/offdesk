/**
 * The notice that stays up while videos are being made small enough to
 * store: what is happening to the first one, how far along it is, the
 * limit, a reminder to keep the tab open, how many more are waiting, and
 * Cancel for the first one.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { toast, useControlLabels } from '@openartifactsai/ui';
import { SHRINK_WORDS } from './video-shrink/plan.ts';
import { cancelShrink, leadingShrink, useVideoShrink, type ShrinkEntry } from './video-shrink/queue.ts';

/** The notice's first line for `job`. */
export function shrinkStatus(job: ShrinkEntry): string {
  if (job.waiting) return SHRINK_WORDS.waiting;
  if (job.phase === 'placing') return SHRINK_WORDS.placing;
  if (job.phase === 'shrinking' && job.attempt > 1) return SHRINK_WORDS.retrying;
  return SHRINK_WORDS.shrinking;
}

function Details({ job, waitingCount }: { job: ShrinkEntry; waitingCount: number }): ReactNode {
  const words = useControlLabels();
  const { uiText } = words;
  const percent = Math.round(job.progress * 100);
  const showBar = job.phase !== 'placing' && !job.waiting;
  return (
    <span className="flex flex-col gap-1">
      {showBar ? (
        <span className="flex items-center gap-2">
          <span
            role="progressbar"
            aria-label={uiText(SHRINK_WORDS.progressLabel)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 flex-1 overflow-hidden rounded-full bg-hover"
          >
            <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
          </span>
          <span className="tabular-nums">{percent}%</span>
        </span>
      ) : null}
      <span>
        {SHRINK_WORDS.limit(words)} {uiText(SHRINK_WORDS.keepOpen)}
        {waitingCount > 0 ? ` ${SHRINK_WORDS.queued(waitingCount, words)}` : ''}
      </span>
    </span>
  );
}

export function VideoShrinkNotice(): null {
  const { uiText } = useControlLabels();
  const jobs = useVideoShrink((state) => state.jobs);
  const toastId = useRef<string | null>(null);
  const dismissed = useRef(false);
  // While the shrunk video waits for the text box to be left, pressing Cancel would leave it (and place the video) before the click lands.
  const cancelledOnPress = useRef(false);
  const job = leadingShrink(jobs);

  useEffect(() => {
    if (!job) {
      if (toastId.current) toast.close(toastId.current);
      toastId.current = null;
      dismissed.current = false;
      return;
    }
    if (dismissed.current) return;
    const id = job.id;
    const cancel = () => {
      cancelShrink(id);
      toast.add({ title: uiText('Cancelled. The video wasn\u2019t added.') });
    };
    const options = {
      title: uiText(shrinkStatus(job)),
      description: <Details job={job} waitingCount={jobs.length - 1} />,
      timeout: 0,
      actionProps: {
        children: uiText(SHRINK_WORDS.cancel),
        onPointerDown: () => {
          cancelledOnPress.current = job.waiting;
          if (cancelledOnPress.current) cancel();
        },
        onPointerCancel: () => {
          cancelledOnPress.current = false;
        },
        onClick: () => {
          if (!cancelledOnPress.current) cancel();
          cancelledOnPress.current = false;
        },
      },
      onClose: () => {
        if (toastId.current) dismissed.current = true;
        toastId.current = null;
      },
    };
    if (toastId.current) toast.update(toastId.current, options);
    else toastId.current = toast.add(options);
  }, [job, jobs.length, uiText]);

  useEffect(
    () => () => {
      if (toastId.current) toast.close(toastId.current);
    },
    [],
  );
  return null;
}
