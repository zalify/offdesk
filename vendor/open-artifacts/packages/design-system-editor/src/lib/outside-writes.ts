/**
 * Writes someone else makes to a file while it is being edited here. An editor
 * that does not redraw while focused would save over them; each is kept with
 * the text it replaced and merged, line by line, into every later save.
 */

import { mergeLines } from '@openartifactsai/editor-kit';

/** How many of this editor's own saves are recognised when they come back from the store. */
const OWN_SAVES_KEPT = 8;

/** One write from elsewhere: the stored text before it, and after. */
interface Write {
  before: string;
  after: string;
}

/** What to save for the typed text. */
export interface OutsideSave {
  text: string;
  /** A write touched the lines being typed: it was left out (the typed text wins). */
  clashed: boolean;
}

export class OutsideWrites {
  private stored: string;
  private ownSaves: string[] = [];
  private writes: Write[] = [];

  constructor(stored: string) {
    this.stored = stored;
  }

  /** Starts over from the stored text: editing began or ended. */
  reset(stored: string): void {
    this.stored = stored;
    this.ownSaves = [];
    this.writes = [];
  }

  /** The store now holds `text`. While `editing`, a text that is not one of this editor's saves is a write from elsewhere. */
  seen(text: string, editing: boolean): void {
    if (text === this.stored) return;
    if (editing && !this.ownSaves.includes(text)) this.writes.push({ before: this.stored, after: text });
    this.stored = text;
  }

  /** The text to save for `typed`: the writes from elsewhere merged in. A write that clashes is dropped from then on. */
  save(typed: string): OutsideSave {
    let text = typed;
    const before = this.writes.length;
    this.writes = this.writes.filter((write) => {
      const merged = mergeLines(write.before, text, write.after);
      if (merged !== null) text = merged;
      return merged !== null;
    });
    this.ownSaves = [text, ...this.ownSaves].slice(0, OWN_SAVES_KEPT);
    this.stored = text;
    return { text, clashed: this.writes.length < before };
  }
}
