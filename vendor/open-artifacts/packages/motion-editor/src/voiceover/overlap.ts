/**
 * After an edit that moves scenes about, the voiceover is placed again; when more of its lines then start before the
 * line before them has ended, a toast says so.
 */

import { toast } from '@openartifactsai/ui';
import { uiText } from '../i18n/labels.ts';
import { useVoiceover } from './store.ts';

export const OVERLAP_AFTER_MOVE = uiText('Two voiceover lines now play at once. You can undo the move, or move one of the lines.');
export const OVERLAP_AFTER_TRIM = uiText('Two voiceover lines now play at once. You can undo the trim, or move one of the lines.');

/** How many voiceover lines start before the one before them has ended. */
export const overlapping = (lines: ReadonlyArray<{ at: number; dur: number }>): number => {
  const sorted = [...lines].sort((a, b) => a.at - b.at);
  return sorted.filter((line, at) => at > 0 && sorted[at - 1]!.at + sorted[at - 1]!.dur > line.at + 0.05).length;
};

/** Once the voiceover has been placed again after an edit, says `message` when more of its lines now overlap. */
let pending: (() => void) | null = null;

export function watchVoiceOverlap(message: string): void {
  pending?.();
  pending = null;
  const before = useVoiceover.getState().lines;
  if (before === null) return;
  const had = overlapping(before);
  const stop = useVoiceover.subscribe((state) => {
    if (state.lines === before) return;
    stop();
    pending = null;
    if (state.lines !== null && overlapping(state.lines) > had) toast.add({ title: message });
  });
  pending = stop;
}
