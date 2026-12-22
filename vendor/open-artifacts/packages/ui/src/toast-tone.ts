/**
 * The toasts that report a failure or a warning: which sign they carry and
 * how long they stay.
 */

/** What such a toast says: one line, or a title with more under it. */
export type ToastWords = string | { title: string; description?: string };

/** The `type` of a toast that reports trouble. */
export type TroubleTone = 'error' | 'warning';

/** What the toast manager is given for one such toast. */
export interface TroubleToast {
  title: string;
  description?: string;
  type: TroubleTone;
  /** How long it stays, ms (0: until dismissed); absent: the usual time. */
  timeout?: number;
}

/**
 * A failure that stays until dismissed (`durationMs` 0) waits on the person
 * rather than reporting something that just went wrong, so it takes the
 * warning sign; any other failure the error sign.
 */
export function failureTone(durationMs?: number): TroubleTone {
  return durationMs === 0 ? 'warning' : 'error';
}

/** The toast manager's options for `words` in `tone`. */
export function troubleToast(words: ToastWords, tone: TroubleTone, durationMs?: number): TroubleToast {
  const text = typeof words === 'string' ? { title: words } : words;
  return {
    title: text.title,
    ...(text.description !== undefined ? { description: text.description } : {}),
    type: tone,
    ...(durationMs !== undefined ? { timeout: durationMs } : {}),
  };
}
