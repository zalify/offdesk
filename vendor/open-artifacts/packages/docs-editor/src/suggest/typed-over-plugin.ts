/** Typing over a selection that crosses a pending block suggestion, in Editing. */
import { announce } from '@openartifactsai/editor-kit';
import { Plugin } from 'prosemirror-state';
import { suggestingNow } from './mode.ts';
import { showNotice } from './store.ts';
import { TYPED_OVER_WORDS, typedOver } from './typed-over.ts';

const say = (line: string) => {
  showNotice(line);
  announce(line);
};

export function typedOverPlugin(): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        const plan = suggestingNow() ? null : typedOver(view.state, from, to, text);
        if (!plan) return false;
        const before = view.state.doc;
        if (plan.over) {
          view.dispatch(view.state.tr.insertText(text, plan.over.from, plan.over.to).scrollIntoView());
          if (view.state.doc !== before) return true;
        }
        if (plan.at !== null) {
          view.dispatch(view.state.tr.insertText(text, plan.at, plan.at).scrollIntoView());
          if (view.state.doc !== before) {
            say(TYPED_OVER_WORDS.typed);
            return true;
          }
        }
        say(TYPED_OVER_WORDS.refused);
        return true;
      },
    },
  });
}
