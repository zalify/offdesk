/**
 * What is said when the board's timer changes. On a board that is one
 * person's (`alone`) it is the timer; elsewhere the shared timer.
 */

import { formatTimerDuration, type TimerAction } from '@openartifactsai/whiteboard-core';
import { uiFormat, uiText } from '../i18n/locale.ts';

/** The timer's accessible name at rest. */
export function timerName(alone: boolean): string {
  return alone ? uiText('Timer') : uiText('Shared timer');
}

/** Said after starting (with the time it runs), pausing or resetting the timer. */
export function timerActionWords(action: TimerAction, runsMs: number, alone: boolean): string {
  if (action === 'pause') return alone ? uiText('Timer paused') : uiText('Shared timer paused');
  if (action === 'reset') return alone ? uiText('Timer reset') : uiText('Shared timer reset');
  if (runsMs < 60_000) return alone ? uiText('Timer started, less than a minute') : uiText('Shared timer started, less than a minute');
  const minutes = Math.ceil(runsMs / 60_000);
  const count = minutes.toLocaleString();
  if (alone) return minutes === 1 ? uiFormat`Timer started, ${count} minute` : uiFormat`Timer started, ${count} minutes`;
  return minutes === 1 ? uiFormat`Shared timer started, ${count} minute` : uiFormat`Shared timer started, ${count} minutes`;
}

/** Said after setting how long a timer at rest runs. */
export function timerSetWords(durationMs: number, alone: boolean): string {
  const length = formatTimerDuration(durationMs);
  return alone ? uiFormat`Timer set to ${length}` : uiFormat`Shared timer set to ${length}`;
}

/** Said after adding or taking a minute from a running or paused timer. */
export function timerLeftWords(remainingMs: number, alone: boolean): string {
  const length = formatTimerDuration(remainingMs);
  return alone ? uiFormat`Timer, ${length} left` : uiFormat`Shared timer, ${length} left`;
}
