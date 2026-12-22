/** Says when a decision made elsewhere took away words the person typed near someone else's suggestion. */
import { announce } from '@openartifactsai/editor-kit';
import { Plugin, PluginKey } from 'prosemirror-state';
import { maybeDocClient } from '../app/doc-client.ts';
import { getDocs } from '../app/store.ts';
import { isSyncedTransaction } from '../editor/binding.ts';
import { useEditor } from '../editor/format.ts';
import { wasDecidedHere } from './focused-card.ts';
import { mineIn, suggestingNow } from './mode.ts';
import { showNotice } from './store.ts';
import { TYPED_GONE_WORDS, TypedNearOthers, typedInTheirs } from './typed-near.ts';

const typedGoneKey = new PluginKey<TypedNearOthers>('docTypedGone');

function theirsNow(): (id: string) => boolean {
  const client = maybeDocClient();
  const tab = useEditor.getState().tab;
  const shadow = client && tab ? client.openTabOf(tab)?.binding.shadow : null;
  const me = getDocs().me?.id ?? null;
  return id => !!shadow?.suggestions?.[id] && !mineIn(shadow, me, id);
}

/** Follows the person's words typed near others' suggestions and says when a decision elsewhere took them away. */
export function typedGonePlugin(): Plugin<TypedNearOthers> {
  return new Plugin<TypedNearOthers>({
    key: typedGoneKey,
    state: {
      init: () => new TypedNearOthers(),
      apply(tr, kept, _before, after) {
        if (!tr.docChanged) return kept;
        if (isSyncedTransaction(tr)) {
          if (!kept.size) return kept;
          const said = kept.settle(after.doc, tr.mapping, wasDecidedHere);
          if (said && getDocs().writable) {
            const line = TYPED_GONE_WORDS[said];
            queueMicrotask(() => {
              showNotice(line);
              announce(line);
            });
          }
          return kept;
        }
        kept.follow(tr.mapping);
        if (!tr.getMeta('history$') && !suggestingNow()) kept.typed(typedInTheirs(tr, theirsNow()));
        return kept;
      },
    },
  });
}
