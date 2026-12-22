/**
 * A format suggestion: words whose look the person proposes to change in Suggesting mode. The words keep their marks
 * while it is open and carry the change as their proposal's op, `fmt:` and the changes apart by spaces: `+bold`,
 * `-italic`, `+link=https://…`, `+highlight` (yellow) or `+highlight=green`, `+textColor=red`. Each mark is named once,
 * in FORMAT_CHANGE_MARKS order. Accepting it gives the words those marks; rejecting it leaves them as they are.
 */
import { highlightColorOf, type Marks, type ProposalOp, textColorOf } from './model.ts';

export const FORMAT_CHANGE_MARKS = ['bold', 'italic', 'underline', 'strike', 'code', 'link', 'highlight', 'textColor'] as const;
export type FormatChangeMark = (typeof FORMAT_CHANGE_MARKS)[number];

/** One mark put on (with its value, for a link, a highlight colour or a text colour) or taken off. */
export interface FormatChange {
  mark: FormatChangeMark;
  on: boolean;
  value?: string;
}

const rankOf = (mark: string) => (FORMAT_CHANGE_MARKS as readonly string[]).indexOf(mark);
const LONGEST_VALUE = 2048;

/** Whether the mark takes this value as the page spells it: a link's href, a highlight's or a text colour's name. */
function valueOk(mark: FormatChangeMark, value: string): boolean {
  if (!value || value.length > LONGEST_VALUE || /\s/.test(value)) return false;
  if (mark === 'link') return true;
  if (mark === 'highlight') return highlightColorOf(value) !== undefined;
  if (mark === 'textColor') return textColorOf(value) === value;
  return false;
}

/** The changes a format suggestion's op names, or null when it is not one (or is not spelled as the page spells it). */
export function readFormatChanges(op: unknown): FormatChange[] | null {
  if (typeof op !== 'string' || !op.startsWith('fmt:')) return null;
  const changes = op.slice('fmt:'.length).split(' ').map(readChange);
  // Each mark once, in FORMAT_CHANGE_MARKS order.
  const ranks = changes.map(change => (change ? rankOf(change.mark) : -1));
  const spelledRight = ranks.every((rank, at) => rank >= 0 && (at === 0 || ranks[at - 1]! < rank));
  return spelledRight ? (changes as FormatChange[]) : null;
}

/** One `+mark`, `-mark` or `+mark=value` of a format op; null when it is not spelled as the page spells it. */
function readChange(word: string): FormatChange | null {
  const on = word.startsWith('+');
  if (!on && !word.startsWith('-')) return null;
  const equals = word.indexOf('=');
  const name = equals < 0 ? word.slice(1) : word.slice(1, equals);
  if (rankOf(name) < 0) return null;
  const mark = name as FormatChangeMark;
  // A link and a text colour say which; a highlight alone is yellow; nothing is taken off by value.
  if (equals < 0) return on && (mark === 'link' || mark === 'textColor') ? null : { mark, on };
  const value = word.slice(equals + 1);
  return on && valueOk(mark, value) ? { mark, on, value } : null;
}

/** The op of a format suggestion making these changes; null for none. */
export function formatChangeOp(changes: readonly FormatChange[]): ProposalOp | null {
  if (!changes.length) return null;
  const spelled = [...changes]
    .sort((a, b) => rankOf(a.mark) - rankOf(b.mark))
    .map(change => `${change.on ? '+' : '-'}${change.mark}${change.value === undefined ? '' : `=${change.value}`}`);
  return `fmt:${spelled.join(' ')}`;
}

/** Words' marks once the changes are made. */
export function marksWithChanges(marks: Marks | undefined, changes: readonly FormatChange[]): Marks | undefined {
  const next: Marks = { ...marks };
  for (const change of changes) {
    if (change.on) Object.assign(next, { [change.mark]: markValue(change) });
    else delete next[change.mark];
  }
  return Object.keys(next).length ? next : undefined;
}

/** What a mark put on holds: a link's address, a colour's name (a highlight with none is yellow, `''`), else true. */
const markValue = ({ mark, value }: FormatChange): string | boolean => (mark === 'highlight' ? (highlightColorOf(value) ?? '') : (value ?? true));

/** What has to change for words marked `before` to be marked `after`, over the marks a format suggestion can change. */
export function changesBetween(before: Marks | undefined, after: Marks | undefined): FormatChange[] {
  const changes: FormatChange[] = [];
  for (const mark of FORMAT_CHANGE_MARKS) {
    const was = before?.[mark];
    const now = after?.[mark];
    if (was === now) continue;
    if (now === undefined) changes.push({ mark, on: false });
    else if (typeof now === 'string' && now !== '') changes.push({ mark, on: true, value: now });
    else changes.push({ mark, on: true });
  }
  return changes;
}
