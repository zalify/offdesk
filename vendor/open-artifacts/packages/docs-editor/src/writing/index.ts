import './writing.css';
import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { useEditor } from '../editor/format.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { Plugin } from 'prosemirror-state';
import { readOverviewPrefs } from './overview.ts';
import { rememberTab } from './Activity.tsx';
import { BlanksCard } from './BlanksCard.tsx';
import { WritingPanel } from './Panel.tsx';
import { OverviewMenuItem, ReviewSubmenu } from './Tools.tsx';
import { blanksPlugin, closeBlankCard } from './blanks.ts';
import { endingsPlugin } from './endings.ts';
import { closeWork, openWork } from './store.ts';
import { maybeSession } from '../app/session.ts';
import { suggestingNow, useSuggestMode } from '../suggest/mode.ts';

fillSlot('more', 'overview', OverviewMenuItem, 92);
fillSlot('more', 'review', ReviewSubmenu, 94);
fillSlot('rail', 'writing', WritingPanel, 5);
fillSlot('layer', 'blanks-card', BlanksCard, 36);

useSuggestMode.subscribe(state => {
  if (state.suggesting || state.viewing || state.finalText) closeBlankCard();
});

let firstOpen = true;
let leave: (() => void) | undefined;
useEditor.subscribe(({ tab }, before) => {
  if (tab === before.tab) return;
  closeWork(false);
  closeBlankCard();
  leave?.();
  leave = tab ? rememberTab(tab) : undefined;
  if (firstOpen && tab) {
    firstOpen = false;
    if (readOverviewPrefs().autoOpen) openWork('overview');
  }
});

addEditorExtension({
  plugins: () => [
    endingsPlugin(),
    blanksPlugin(),
    new Plugin({
      props: {
        handleKeyDown(view, event) {
          if (
            event.key !== ' ' ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey ||
            event.shiftKey ||
            isComposingKey(event) ||
            view.composing ||
            !view.editable ||
            !maybeSession()?.sample ||
            suggestingNow()
          )
            return false;
          const { empty, $from } = view.state.selection;
          if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size || $from.parent.attrs.heading || $from.parent.attrs.suggestId)
            return false;
          if (!event.repeat) openWork('continue');
          return true;
        },
      },
    }),
  ],
});
