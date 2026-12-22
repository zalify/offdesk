/** Registers client-side spelling and quick-fix checks. */
import './spelling.css';
import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { useEditor } from '../editor/format.ts';
import { SpellingFixCard, SpellingMenuItem } from './FixCard.tsx';
import { spellingPlugin } from './plugin.ts';
import { useSuggestMode } from '../suggest/mode.ts';
import { clearIgnored, closeFixCard, setBatchCount } from './store.ts';

fillSlot('more', 'spelling', SpellingMenuItem, 93);
fillSlot('layer', 'spelling-card', SpellingFixCard, 35);

addEditorExtension({
  plugins: () => [spellingPlugin()],
});

useEditor.subscribe(({ tab }, before) => {
  if (tab !== before.tab) clearIgnored();
});

useSuggestMode.subscribe(state => {
  if (!state.suggesting && !state.viewing && !state.finalText) return;
  closeFixCard();
  setBatchCount(null);
});
