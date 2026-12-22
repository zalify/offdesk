/**
 * Changes to the page that no one typed: a browser extension, a translator or another tool editing the text in the
 * page itself. The editor reads every change to its text off the page; a read that the person's own input does not
 * account for is not saved, and the text is drawn again as it was. Formatting added that way is still shown, but only
 * on this screen. What happened is said, and when the same tool keeps rewriting the same lines, the page stops
 * fighting it and lets its changes through.
 */
import type { Mark, Node as PMNode } from 'prosemirror-model';

/** What one read off the page changed, against the document before it. */
export interface ReadShape {
  /** Top-level blocks changed that hold the cursor (0 or 1). */
  inside: number;
  /** Top-level blocks changed away from the cursor. */
  outside: number;
  /** Characters added and taken out. */
  letters: number;
  /** Characters taken out. */
  removed: number;
  /** The same words, with different formatting. */
  marksOnly: boolean;
  /** Formatting on the words changed. */
  marksChanged: boolean;
  /** A link's address changed. */
  linkChanged: boolean;
  /** A link was added. */
  linkAdded: boolean;
  /** A suggestion's marks changed. */
  suggestChanged: boolean;
  /** The change is in the block that holds the cursor. */
  nearCaret: boolean;
  /** The top-level blocks changed, as their positions before the read. */
  tops: number[];
}

const SUGGESTION_MARKS = new Set(['suggestIns', 'suggestDel', 'suggestFormat', 'suggestSetting']);

/** Every mark on text from `from` to `to`, by a key that tells two marks apart. */
function marksIn(doc: PMNode, from: number, to: number): Map<string, Mark> {
  const found = new Map<string, Mark>();
  if (to <= from) return found;
  doc.nodesBetween(from, to, node => {
    if (!node.isInline) return true;
    for (const mark of node.marks) found.set(`${mark.type.name} ${JSON.stringify(mark.attrs)}`, mark);
    return false;
  });
  return found;
}

/**
 * The shape of the change from `before` to `after`. `carets`: where the cursor is, in `before`: where the page had it,
 * and where the read itself puts it (the two differ when the cursor moved and the typing came in one read).
 */
export function readShape(before: PMNode, after: PMNode, ...carets: number[]): ReadShape | null {
  const start = before.content.findDiffStart(after.content);
  if (start === null) return null;
  const ends = before.content.findDiffEnd(after.content);
  let endBefore = ends?.a ?? before.content.size;
  let endAfter = ends?.b ?? after.content.size;
  if (endBefore < start) {
    endAfter += start - endBefore;
    endBefore = start;
  }
  if (endAfter < start) {
    endBefore += start - endAfter;
    endAfter = start;
  }
  const tops: number[] = [];
  before.forEach((block, offset) => {
    const end = offset + block.nodeSize;
    if (end > start && offset < Math.max(endBefore, start + 1)) tops.push(offset);
  });
  if (!tops.length && before.childCount) tops.push(before.content.size - before.lastChild!.nodeSize);
  const caretTops = new Set(
    carets.map(caret => {
      const $caret = before.resolve(Math.max(0, Math.min(caret, before.content.size)));
      return $caret.depth > 0 ? $caret.before(1) : -1;
    }),
  );
  const inside = tops.some(top => caretTops.has(top)) ? 1 : 0;
  const was = before.textBetween(start, endBefore, '\n', '\ufffc');
  const now = after.textBetween(start, endAfter, '\n', '\ufffc');
  let head = 0;
  while (head < was.length && head < now.length && was[head] === now[head]) head++;
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const removed = was.length - head - tail;
  const added = now.length - head - tail;
  const had = marksIn(before, start, endBefore);
  const has = marksIn(after, start, endAfter);
  const gained = [...has.entries()].filter(([key]) => !had.has(key)).map(([, mark]) => mark);
  const lost = [...had.entries()].filter(([key]) => !has.has(key)).map(([, mark]) => mark);
  const links = (marks: Mark[]) => marks.filter(mark => mark.type.name === 'link');
  return {
    inside,
    outside: tops.length - inside,
    letters: removed + added,
    removed,
    marksOnly: was === now,
    marksChanged: was === now || gained.some(mark => mark.type.name !== 'link' && !SUGGESTION_MARKS.has(mark.type.name)),
    linkChanged: links(gained).length > 0 && links(lost).length > 0,
    linkAdded: links(gained).length > 0 && !links(lost).length,
    suggestChanged: [...gained, ...lost].some(mark => SUGGESTION_MARKS.has(mark.type.name)),
    nearCaret: inside === 1,
    tops,
  };
}

/** What the page knows about input around a read. */
export interface ReadContext {
  /** No key or typing for a while. */
  quiet: boolean;
  /** An input event came with no typing before it, the way a script's edit does. */
  scripted: boolean;
  /** Nothing has been typed or pressed on the page yet. */
  untouched: boolean;
  /** The person has typed or pressed on this page. */
  personEver: boolean;
  /** A touch device or a browser whose typing does not always announce itself: only large removals are held back. */
  lenient: boolean;
}

/** More characters than this make a read more than a word. */
const WORD_LETTERS = 32;

/** One block changed by a script's edit, the way a spelling or grammar tool makes one. */
export const looksLikeATool = (shape: ReadShape, scripted: boolean): boolean =>
  scripted && shape.outside + shape.inside <= 1 && !shape.linkChanged && !shape.linkAdded && !shape.suggestChanged && !shape.marksChanged;

/** Whether a read is not saved. */
export function readIsDropped(shape: ReadShape, read: ReadContext): boolean {
  if ((shape.linkChanged || shape.suggestChanged) && (shape.letters === 0 || read.quiet)) return true;
  if (shape.linkAdded && shape.letters === 0 && !read.scripted) return true;
  const large = shape.letters > WORD_LETTERS || shape.inside + shape.outside > 1;
  if (read.lenient) {
    if (read.quiet) return (shape.removed > 0 && large) || (shape.marksChanged && shape.letters === 0);
    return shape.outside > 0 && shape.inside === 0 && shape.removed > 0 && large;
  }
  if (read.untouched && (shape.letters > 0 || shape.outside > 0 || shape.marksChanged)) return true;
  const takesAway = shape.removed > 0 || shape.marksChanged || shape.outside > 0;
  // Words added to the one line being written in are kept, whoever wrote them.
  if (!takesAway && shape.inside <= 1) return false;
  if (read.quiet) return true;
  if (!shape.nearCaret && !read.scripted && takesAway) return true;
  return shape.outside > 0 && shape.removed > 0 && large;
}

/** Meta on a transaction a plugin makes in answer to an edit while it is being read: not a change from the page. */
export const MADE_HERE = 'docMadeHere';

export const OUTSIDE_WORDS = {
  dropped: 'Something on this page, such as a browser extension, changed this document. That change wasn\u2019t saved.',
  rewriter: 'Something on this page, likely a browser extension, changed this document. Those changes weren\u2019t saved. If you don\u2019t need it, turn it off for this site and reload.',
  rewritten: 'Something on this page, likely a browser extension, is changing this document. Its changes may now be saved. If you don\u2019t need it, turn it off for this site and reload.',
  toolPaused: 'A browser extension made several changes to this document in quick succession, and the last one was not kept. If you asked for it, ask again in a minute.',
  formatting: 'Something on this page added formatting. It shows only on your screen and wasn\u2019t saved.',
  notKept: 'A change made by other software on this page was not kept',
  moreNotKept: (count: number) => `${count} more changes by other software on this page were not kept`,
};

export type OutsideSaid = keyof Omit<typeof OUTSIDE_WORDS, 'moreNotKept'>;

/** Typing or a key this recent counts as the person's; none for this long and the page is quiet. */
export const PERSON_MS = 3000;
/** An input event this soon after typing belongs to the typing. */
export const INPUT_MS = 1000;
/** How long the page waits after a dropped read before it says so. */
export const SAY_AFTER_MS = 1500;
/** Dropped reads this many times make the page say a tool keeps changing it. */
const REWRITER_AFTER = 3;
/** A run of dropped reads one after another within this long is told as one. */
const RUN_MS = 5000;
/** At most one count of the dropped reads within this long. */
const COUNT_MS = 30000;
/** After this long without a dropped read the page starts counting afresh. */
const FORGET_MS = 30000;
/** The same block dropped this often within this long: the page stops fighting the tool there. */
const FIGHT_DROPS = 3;
const FIGHT_MS = 30000;
/** A tool's edits: at most this many within this long, and this many in a minute. */
const TOOL_BURST = 2;
const TOOL_BURST_MS = 2000;
const TOOL_MINUTE = 6;
/** The same block changed again this soon is the same edit. */
const SAME_EDIT_MS = 250;

export interface OutsideOutcome {
  /** The read is saved. */
  keep: boolean;
  /** A notice to show once the page has settled, if any. */
  later?: OutsideSaid;
  /** A notice to show now, if any. */
  now?: OutsideSaid;
  /** A count of the reads not kept since the last one told, to show now. */
  count?: number;
}

/** The page's memory of reads it dropped and tool edits it let through; `now` is the clock. */
export class OutsideGuard {
  private readonly now: () => number;
  private drops = 0;
  private lastDrop = -Infinity;
  private lastCount = -Infinity;
  private uncounted = 0;
  private rewriterSaid = false;
  private rewrittenSaid = false;
  private toolPausedSaid = false;
  private yielded = new Set<number>();
  private fought: Array<{ t: number; top: number }> = [];
  private edits: Array<{ t: number; top: number; again: boolean }> = [];

  constructor(now: () => number) {
    this.now = now;
  }

  /** Judges one read. */
  judge(found: ReadShape, read: ReadContext): OutsideOutcome {
    const t = this.now();
    if (found.tops.length && found.tops.every(top => this.yielded.has(top))) return { keep: true };
    // A script's edit on a page no one has typed on yet is nowhere near anyone's cursor.
    const shape = !read.personEver && read.scripted ? { ...found, outside: found.outside + found.inside, inside: 0, nearCaret: false } : found;
    if (!readIsDropped(shape, read)) return { keep: true };
    if (t - this.lastDrop > FORGET_MS) {
      this.drops = 0;
      this.rewriterSaid = false;
      this.toolPausedSaid = false;
    }
    if (shape.marksOnly && !shape.suggestChanged && !shape.linkChanged) {
      this.lastDrop = t;
      return { keep: false, later: 'formatting' };
    }
    if (read.personEver && looksLikeATool(found, read.scripted)) {
      // A tool the person is using gets a few edits; past that it waits, and is told so once.
      const top = found.tops[0] ?? -1;
      if (this.mayEdit(t, top)) {
        this.tookEdit(t, top);
        return { keep: true };
      }
      const outcome = this.dropped(t, shape);
      if (this.toolPausedSaid) return outcome;
      this.toolPausedSaid = true;
      return { ...outcome, later: undefined, now: 'toolPaused' };
    }
    return this.dropped(t, shape);
  }

  /** The blocks moved: what is remembered of them moves too. */
  follow(map: (pos: number) => number | null): void {
    const moved = (top: number) => map(top) ?? Number.NaN;
    this.yielded = new Set([...this.yielded].map(moved).filter(Number.isFinite));
    this.fought = this.fought.map(item => ({ ...item, top: moved(item.top) }));
    this.edits = this.edits.map(item => ({ ...item, top: moved(item.top) }));
  }

  private dropped(t: number, shape: ReadShape): OutsideOutcome {
    this.drops++;
    const outcome: OutsideOutcome = { keep: false };
    // Told now: the first of a run, or a count of the rest every half minute.
    if (t - this.lastDrop > RUN_MS) {
      outcome.count = 1;
      this.uncounted = 0;
      this.lastCount = t;
    } else if (t - this.lastCount >= COUNT_MS) {
      outcome.count = this.uncounted + 1;
      this.uncounted = 0;
      this.lastCount = t;
    } else this.uncounted++;
    this.lastDrop = t;
    // The same lines fought over again and again: the page lets the tool have them, and says so.
    this.fought = this.fought.filter(item => t - item.t < FIGHT_MS);
    for (const top of shape.tops) this.fought.push({ t, top });
    const lost = shape.tops.filter(top => this.fought.filter(item => item.top === top).length >= FIGHT_DROPS);
    if (lost.length) {
      for (const top of lost) this.yielded.add(top);
      if (!this.rewrittenSaid) {
        this.rewrittenSaid = true;
        return { ...outcome, now: 'rewritten' };
      }
      return outcome;
    }
    if (this.drops >= REWRITER_AFTER && !this.rewrittenSaid) this.rewriterSaid = true;
    outcome.later = this.rewriterSaid && !this.rewrittenSaid ? 'rewriter' : 'dropped';
    return outcome;
  }

  private mayEdit(t: number, top: number): boolean {
    this.edits = this.edits.filter(item => t - item.t < 60000);
    const last = this.edits.at(-1);
    if (last && last.top === top && !last.again && t - last.t < SAME_EDIT_MS) return true;
    return this.edits.filter(item => t - item.t < TOOL_BURST_MS).length < TOOL_BURST && this.edits.length < TOOL_MINUTE;
  }

  private tookEdit(t: number, top: number): void {
    const last = this.edits.at(-1);
    if (last && last.top === top && !last.again && t - last.t < SAME_EDIT_MS) {
      last.again = true;
      return;
    }
    this.edits.push({ t, top, again: false });
  }
}

/** Whether this browser is one the page is lenient with (see `ReadContext.lenient`). */
export function lenientBrowser(agent: string, touchPoints: number, platform: string): boolean {
  const said = agent.toLowerCase();
  const names = (...words: string[]) => words.some(word => said.includes(word.toLowerCase()));
  const touch = touchPoints > 1;
  if (names('android', 'iphone', 'ipad', 'ipod') || ['android', 'ios'].includes(platform.toLowerCase())) return true;
  if (names('safari/') && !names('chrome/', 'chromium/', 'edg/')) return true;
  return touch && (names('macintosh') || (names('x11; linux') && !names('cros')));
}
