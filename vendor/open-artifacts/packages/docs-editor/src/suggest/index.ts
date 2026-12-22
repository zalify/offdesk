/**
 * Suggestions: proposed edits (the agent's, or a person's in Suggesting mode) drawn in the text, their cards beside it
 * to accept or reject (and undo), and the mode menu in the page's top right card.
 */
import './suggest.css';
import { announce } from '@openartifactsai/editor-kit';
import { docClient } from '../app/doc-client.ts';
import { fillSlot } from '../app/slots.ts';
import { getDocs, setDocs, useDocs } from '../app/store.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { currentView, useEditor } from '../editor/format.ts';
import { redoDecisionByKeys, undoDecisionByKeys } from './decide.ts';
import { DecisionNotice } from './DecisionNotice.tsx';
import { clipboardSuggestionsPlugin } from './copy.ts';
import { suggestingPlugin } from './in-doc.ts';
import { SuggestModeControl } from './ModeControl.tsx';
import { unfoldSuggestion } from './folded.ts';
import { watchFocusedCard } from './focused-card.ts';
import { watchAgentWithdrawals } from './talks.ts';
import { refreshOpenSuggestions, useOpenSuggestions } from './model.ts';
import { showUi, suggestPlugins } from './plugin.ts';
import { getSuggest, showNotice, useSuggest } from './store.ts';
import { mineIn } from './mode.ts';
import { OWN_PART_GONE, OWN_WORDS_SAVED, noLongerProposed, ownAdded, partlyGone, typedInDeletions } from './own-part.ts';
import { SuggestionColumnFeed } from './SuggestionColumnFeed.tsx';
import { SuggestionFloat } from './SuggestionFloat.tsx';
import { SuggestionMargin } from './SuggestionMargin.tsx';

export { provideSuggestionReply, type SuggestionReplyHandler, type SuggestionReplyTarget } from './reply.ts';

// Suggesting mode goes first: the person's edits become suggestions before any other key or input handler sees them.
addEditorExtension({ plugins: () => [suggestingPlugin()] });

addEditorExtension({ plugins: () => [clipboardSuggestionsPlugin()] });

addEditorExtension({ plugins: () => suggestPlugins({ undoDecision: undoDecisionByKeys, redoDecision: redoDecisionByKeys }) });

fillSlot('layer', 'suggestion-margin', SuggestionMargin, 20);
fillSlot('layer', 'suggestion-column', SuggestionColumnFeed, 21);
fillSlot('float', 'suggestion-float', SuggestionFloat, 20);
fillSlot('float', 'decision-notice', DecisionNotice, 30);
fillSlot('pageBar', 'suggest-mode', SuggestModeControl, 90);

if (typeof document !== 'undefined') {
  watchFocusedCard();
  watchAgentWithdrawals();
}

// The suggestion the text outlines: the card under the pointer, else the words under it, else the looked-at one.
let drawing = false;
function drawHighlight(): void {
  if (drawing) return;
  drawing = true;
  queueMicrotask(() => {
    drawing = false;
    const view = currentView();
    if (!view) return;
    const { hoveredCard, hoveredText, hoveredChoice } = getSuggest();
    showUi(view, { highlight: hoveredChoice?.join(' ') || (hoveredCard ?? hoveredText ?? getDocs().focusedSuggestion) });
  });
}
useSuggest.subscribe((state, before) => {
  if (state.hoveredCard !== before.hoveredCard || state.hoveredText !== before.hoveredText || state.hoveredChoice !== before.hoveredChoice) drawHighlight();
});
useDocs.subscribe((state, before) => {
  if (state.focusedSuggestion !== before.focusedSuggestion) drawHighlight();
});

// A suggestion looked at from beside the text (a marker, a card) comes out of any folded section hiding it.
useDocs.subscribe((state, before) => {
  const id = state.focusedSuggestion;
  const view = currentView();
  if (id && id !== before.focusedSuggestion && view) unfoldSuggestion(view, id);
});

// The cards follow the shown tab as the page holds it: its own writes, others' read in, and the tab shown.
let listening = false;
function listen(): void {
  if (listening || getDocs().phase.kind !== 'ready') return;
  listening = true;
  docClient().onShadow(tab => {
    if (tab === useEditor.getState().tab) queueMicrotask(refreshOpenSuggestions);
  });
  const words = new Map<string, { added: Map<string, Set<string>>; typed: Set<string> }>();
  const client = docClient();
  client.onShadow((tab, doc, cause) => {
    const me = getDocs().me?.id ?? null;
    const before = words.get(tab);
    words.set(tab, { added: ownAdded(doc, id => mineIn(doc, me, id)), typed: typedInDeletions(doc, id => client.wroteHere(id)) });
    if (cause !== 'remote' || !before || !getDocs().writable) return;
    const message = noLongerProposed(before.typed, doc) ? OWN_WORDS_SAVED : before.added.size && partlyGone(before.added, doc).length ? OWN_PART_GONE : null;
    if (message) {
      showNotice(message);
      announce(message);
    }
  });
}
listen();
useDocs.subscribe(listen);
useEditor.subscribe((state, before) => {
  if (state.tab !== before.tab || state.view !== before.view) {
    listen();
    refreshOpenSuggestions();
    drawHighlight();
  }
});

// A looked-at suggestion that is no longer open (decided here or elsewhere) is let go.
useOpenSuggestions.subscribe(({ cards }) => {
  const focused = getDocs().focusedSuggestion;
  if (focused && !cards.some(card => card.id === focused)) setDocs({ focusedSuggestion: null });
  const { hoveredCard, hoveredText } = getSuggest();
  if ((hoveredCard && !cards.some(card => card.id === hoveredCard)) || (hoveredText && !cards.some(card => card.id === hoveredText)))
    useSuggest.setState({ hoveredCard: null, hoveredText: null });
});
