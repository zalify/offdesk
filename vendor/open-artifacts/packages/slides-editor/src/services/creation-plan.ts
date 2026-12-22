import { uiFormat, uiText } from '../i18n/locale.ts';

/**
 * The pure half of creation progress (services/creation.ts): which planned
 * slides are not written yet, the timing of the rotating tips, and what is
 * announced when the agent finishes. No DOM or stores here, so it is
 * unit-tested directly.
 */

/** Tip timing, ms. */
export interface TipTiming {
  tipInitialDelay: number;
  tipRotation: number;
  lateAfter: number;
}

/** Timing of the creation view, ms. */
export const CREATION_TIMING = {
  /** The label shows this long after writing starts (until then: "<agent> is working…"). */
  tipInitialDelay: 3000,
  /** Each line after it shows this long. */
  tipRotation: 5000,
  /** From this long on, the line says the work is taking longer than usual. */
  lateAfter: 480_000,
  /** Delay between skeleton cells appearing, one after another. */
  cellStagger: 25,
  /** A slide that arrives is drawn with the arrival animation for this long. */
  slideArrival: 375,
  /** After the agent stops, wait this long for its last files before announcing. */
  completionSettle: 2000,
  /** Planned slides with no agent status and nothing arriving for this long: no longer "writing". */
  staleTimeout: 90_000,
} as const;

/** Tips shown while the agent writes (`{agent}` is the agent's name). */
export const CREATION_TIPS: readonly string[] = [
  uiText('Double-click any text to edit it.'),
  uiText('Comment on any slide, and {agent} can revise it.'),
  uiText('Use @ in a comment to mention someone.'),
  uiText('Drag an image from your computer onto a slide.'),
  uiText('Every edit saves automatically.'),
  uiText('People you share with see your changes live.'),
  uiText('Drag a slide thumbnail to change the order.'),
  uiText('Select anything on a slide to comment on it.'),
];

/** Ids listed in the index order with no file yet (planned, not written), each once. */
export function plannedIds(order: readonly string[], files: ReadonlySet<string> | Record<string, unknown>): string[] {
  const has = files instanceof Set ? (id: string) => files.has(id) : (id: string) => Object.prototype.hasOwnProperty.call(files, id);
  const seen = new Set<string>();
  return order.filter((id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return !has(id);
  });
}

export const WORKING_USUAL = uiText('Usually a few minutes');
export const WORKING_LATE = uiText('Taking longer than usual');

/** A line of the status: the label, how long it usually takes, a tip (its index), or that it is late. */
export type WorkingLine = 'label' | 'usual' | 'late' | number;

/**
 * The line shown `elapsed` ms after writing started, and for how much longer:
 * the label, how long it usually takes, each of `tips` tips once, then how long
 * it usually takes until it is late. With no tips (reduced motion), no tips.
 */
export function workingLine(elapsed: number, tips: number, timing: TipTiming = CREATION_TIMING): { line: WorkingLine; forMs: number } {
  if (elapsed >= timing.lateAfter) return { line: 'late', forMs: Infinity };
  if (elapsed < timing.tipInitialDelay) return { line: 'label', forMs: timing.tipInitialDelay - elapsed };
  const since = elapsed - timing.tipInitialDelay;
  const step = Math.floor(since / timing.tipRotation);
  const rest = timing.tipRotation - (since % timing.tipRotation);
  if (step > tips || (step === 0 && tips === 0)) return { line: 'usual', forMs: timing.lateAfter - elapsed };
  return step === 0 ? { line: 'usual', forMs: rest } : { line: step - 1, forMs: rest };
}

/** The words of a status line. */
export function workingText(line: WorkingLine, agent: string): string {
  if (line === 'usual') return WORKING_USUAL;
  if (line === 'late') return WORKING_LATE;
  if (line === 'label' || CREATION_TIPS.length === 0) return uiFormat`${agent} is working\u2026`;
  return CREATION_TIPS[line % CREATION_TIPS.length]!.replace('{agent}', agent);
}

/** What one agent turn did to the deck, as seen by this tab. */
export interface TurnSummary {
  /** The turn started on an empty deck, or on an outline with slides still to write. */
  creating: boolean;
  /** Slides written or changed by others during the turn. */
  touched: number;
  /** Slides in the deck before and after. */
  before: number;
  after: number;
}

/**
 * What is announced when the agent finishes: "Presentation ready, N slides"
 * after writing a new deck, "N slides updated" after changing some,
 * "Presentation updated, N slides in all" when only the outline changed
 * (slides removed or reordered). Null: nothing changed.
 */
export function turnAnnouncement(summary: TurnSummary): string | null {
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
  if (summary.creating && summary.after > 0 && (summary.touched > 0 || summary.after !== summary.before)) {
    return uiFormat`Presentation ready, ${plural(summary.after, 'slide', 'slides')}`;
  }
  if (summary.touched > 0) return uiFormat`${plural(summary.touched, 'slide', 'slides')} updated`;
  if (summary.after !== summary.before) {
    return summary.after === 0 ? uiText('Presentation updated, no slides left') : uiFormat`Presentation updated, ${plural(summary.after, 'slide', 'slides')} in all`;
  }
  return null;
}
