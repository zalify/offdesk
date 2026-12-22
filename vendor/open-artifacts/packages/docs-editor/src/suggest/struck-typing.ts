/**
 * Letters typed in Editing inside words a suggestion strikes are the person's own new words: they stay plain, not
 * struck with the words around them.
 */
import { Plugin, TextSelection } from 'prosemirror-state';
import { isSyncedTransaction } from '../editor/binding.ts';
import { MADE_HERE } from '../editor/outside-changes.ts';
import { schema } from '../editor/schema.ts';
import { suggestingNow } from './mode.ts';
import { lettersPut } from './typed-near.ts';

export function struckTypingPlugin(): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        if (suggestingNow()) return false;
        const struck = schema.marks.suggestDel;
        const marks = view.state.storedMarks ?? view.state.doc.resolve(from).marks();
        if (!struck.isInSet(marks)) return false;
        const tr = view.state.tr.replaceWith(from, to, schema.text(text, struck.removeFromSet(marks)));
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + text.length)).scrollIntoView());
        return true;
      },
    },
    appendTransaction(transactions, _before, state) {
      if (suggestingNow()) return null;
      const struck = schema.marks.suggestDel;
      const runs: Array<{ start: number; end: number }> = [];
      transactions.forEach((tr, index) => {
        if (!tr.docChanged || isSyncedTransaction(tr) || tr.getMeta('history$')) return;
        const later = transactions.slice(index + 1);
        for (const run of lettersPut(tr)) {
          let { start, end } = run;
          for (const next of later) {
            start = next.mapping.map(start, 1);
            end = next.mapping.map(end, -1);
          }
          if (start < end && state.doc.rangeHasMark(start, end, struck)) runs.push({ start, end });
        }
      });
      if (!runs.length) return null;
      const tr = state.tr.setMeta(MADE_HERE, true);
      for (const { start, end } of runs) tr.removeMark(start, end, struck);
      return tr;
    },
  });
}
