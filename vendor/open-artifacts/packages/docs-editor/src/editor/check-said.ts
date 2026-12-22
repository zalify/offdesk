/** Moving the caret into another check item says whether it is ticked, for a reader that only hears the text. */
import { announce } from '@openartifactsai/editor-kit';
import { Plugin, type EditorState } from 'prosemirror-state';

export const CHECK_WORDS = { on: 'Checked', off: 'Not checked' } as const;

/** The position of the check item the caret sits in, or null. */
export function checkItemAt(state: EditorState): number | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name !== 'listItem') continue;
    return node.attrs.checked === null ? null : $from.before(depth);
  }
  return null;
}

export function checkSaidPlugin(): Plugin {
  return new Plugin({
    view: () => ({
      update(view, prev) {
        if (view.state.doc !== prev.doc || view.state.selection.eq(prev.selection) || !view.hasFocus()) return;
        const now = checkItemAt(view.state);
        if (now === null || now === checkItemAt(prev)) return;
        const item = view.state.doc.nodeAt(now);
        if (item) announce(item.attrs.checked === true ? CHECK_WORDS.on : CHECK_WORDS.off);
      },
    }),
  });
}
