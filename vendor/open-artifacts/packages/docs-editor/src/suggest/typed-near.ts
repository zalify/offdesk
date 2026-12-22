/**
 * Words the person typed into someone else's suggestion, or right beside it, while editing: when that suggestion is
 * withdrawn, rejected or accepted by someone else and the person's words go with it, the page says so.
 */
import type { Node as PMNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { type Mappable, ReplaceStep } from 'prosemirror-transform';

export const TYPED_GONE_WORDS = {
  into: 'Text you added to someone else\u2019s suggestion was removed with it.',
  beside: 'Text you added was removed when a suggestion next to it changed.',
} as const;

/** How many suggestions are remembered, and how many letters for each: past that, nothing is said for it. */
const KEPT_SUGGESTIONS = 64;
const KEPT_LETTERS = 2048;

const WORD_MARKS = new Set(['suggestIns', 'suggestDel']);

/** Words typed in one go: the suggestion they went into or beside, and the block they are in. */
export interface TypedWords {
  id: string;
  bid: string;
  letters: string;
  into: boolean;
  /** Where they stand in the doc the typing made. */
  from: number;
  to: number;
}

const wordSuggestions = (node: PMNode | null | undefined): string[] =>
  (node?.marks ?? []).filter(mark => WORD_MARKS.has(mark.type.name) && typeof mark.attrs.suggestId === 'string').map(mark => mark.attrs.suggestId as string);

/** Each run of plain letters `tr` put in, where it ends up in the doc `tr` makes. */
export function lettersPut(tr: Transaction): Array<{ start: number; end: number; letters: string }> {
  const runs: Array<{ start: number; end: number; letters: string }> = [];
  tr.steps.forEach((step, index) => {
    if (!(step instanceof ReplaceStep)) return;
    const pieces: PMNode[] = [];
    step.slice.content.forEach(piece => void pieces.push(piece));
    if (!pieces.length || pieces.some(piece => !piece.isText)) return;
    const onward = tr.mapping.slice(index + 1);
    const start = onward.map(step.from, -1);
    runs.push({ start, end: onward.map(step.from + step.slice.size, 1), letters: pieces.map(piece => piece.text).join('') });
  });
  return runs.filter(run => run.start < run.end && run.end <= tr.doc.content.size);
}

/** The words `tr` typed into or beside a suggestion that `theirs` says is someone else's. */
export function typedInTheirs(tr: Transaction, theirs: (id: string) => boolean): TypedWords[] {
  const found: TypedWords[] = [];
  const bidOf = (node: PMNode): string | null => (node.isTextblock && typeof node.attrs.bid === 'string' ? node.attrs.bid : null);
  for (const run of lettersPut(tr)) {
    const { start, end, letters } = run;
    const near = tr.doc.resolve(start);
    const bid = bidOf(near.parent);
    if (bid === null) continue;
    const marked = new Set<string>();
    tr.doc.nodesBetween(start, end, node => {
      for (const id of wordSuggestions(node)) marked.add(id);
    });
    const into = [...marked].find(theirs);
    const beside = into ? undefined : [...wordSuggestions(near.nodeBefore), ...wordSuggestions(tr.doc.resolve(end).nodeAfter)].find(theirs);
    const id = into ?? beside;
    if (id) found.push({ id, bid, letters, into: !!into, from: start, to: end });
  }
  return found;
}

/** Whether `doc` still holds suggestion `id` anywhere. */
function holdsSuggestion(doc: PMNode, id: string): boolean {
  let held = false;
  doc.descendants(node => {
    if (held) return false;
    if (node.attrs.suggestId === id || node.marks.some(mark => mark.attrs.suggestId === id)) held = true;
    return !held;
  });
  return held;
}

function blockText(doc: PMNode, bid: string): string | null {
  let text: string | null = null;
  doc.descendants(node => {
    if (text !== null) return false;
    if (node.isTextblock && node.attrs.bid === bid) text = node.textContent;
    return text === null;
  });
  return text;
}

interface Remembered {
  bid: string;
  letters: string;
  into: boolean;
  cut: boolean;
  from: number;
  to: number;
}

/** The words typed into or beside others' suggestions, by suggestion, until the suggestion is gone. */
export class TypedNearOthers {
  private readonly kept = new Map<string, Remembered[]>();

  get size(): number {
    return this.kept.size;
  }

  /** Remembers words just typed; a run typed right after the last one of the same suggestion joins it. */
  typed(words: readonly TypedWords[]): void {
    for (const one of words) {
      const list = this.kept.get(one.id) ?? [];
      this.kept.delete(one.id);
      this.kept.set(one.id, list);
      const last = list[list.length - 1];
      if (last && last.bid === one.bid && last.into === one.into && !last.cut && last.to === one.from) {
        last.letters += one.letters;
        last.to = one.to;
        last.cut = last.letters.length > KEPT_LETTERS;
      } else list.push({ ...one, cut: one.letters.length > KEPT_LETTERS });
      while (this.kept.size > KEPT_SUGGESTIONS) this.kept.delete(this.kept.keys().next().value!);
    }
  }

  /** Follows the words through a change of the person's own; the ones it took out (deleted, undone) are forgotten. */
  follow(mapping: Mappable): void {
    for (const [id, list] of this.kept) {
      const left = list.filter(one => {
        one.from = mapping.map(one.from, 1);
        one.to = mapping.map(one.to, -1);
        return one.from < one.to;
      });
      if (left.length) this.kept.set(id, left);
      else this.kept.delete(id);
    }
  }

  /**
   * After a change that came from elsewhere: the suggestions gone from `doc` are forgotten, and when one that was not
   * decided here took the person's words with it, what to say.
   */
  settle(doc: PMNode, mapping: Mappable, decidedHere: (id: string) => boolean): keyof typeof TYPED_GONE_WORDS | null {
    let said: keyof typeof TYPED_GONE_WORDS | null = null;
    for (const [id, list] of [...this.kept]) {
      // A change read in can rewrite a whole line: words whose place went are looked for in their line instead.
      const stayed = (one: Remembered) => {
        one.from = mapping.map(one.from, 1);
        one.to = mapping.map(one.to, -1);
        if (one.from < one.to && one.to <= doc.content.size && doc.textBetween(one.from, one.to) === one.letters) return true;
        return !!blockText(doc, one.bid)?.includes(one.letters);
      };
      const gone = list.filter(one => !stayed(one));
      if (holdsSuggestion(doc, id)) {
        if (gone.length) this.kept.set(id, list.filter(one => !gone.includes(one)));
        continue;
      }
      this.kept.delete(id);
      if (decidedHere(id) || list.some(one => one.cut) || !gone.length) continue;
      if (gone.some(one => one.into)) said = 'into';
      else said ??= 'beside';
    }
    return said;
  }
}
