/** Inline ghost-text sentence endings powered by `sample` (opt-in, Tab to accept, Escape to dismiss). */
import { announce } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { closeHistory } from 'prosemirror-history';
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { create } from 'zustand';
import { maybeSession } from '../app/session.ts';
import { suggestingNow } from '../suggest/mode.ts';

const ENDINGS_KEY = 'oa-docs.endings.enabled';
const DEBOUNCE_MS = 900;

function readEnabled(): boolean {
  try {
    return localStorage.getItem(ENDINGS_KEY) === '1';
  } catch {
    return false;
  }
}

export const useEndings = create<{ enabled: boolean }>(() => ({ enabled: readEnabled() }));

export function setEndingsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ENDINGS_KEY, enabled ? '1' : '0');
  } catch {
    // Optional.
  }
  useEndings.setState({ enabled });
}

interface GhostSuggestion {
  pos: number;
  text: string;
}

const endingsKey = new PluginKey<GhostSuggestion | null>('sentence-endings');
const SET_GHOST = 'sentence-endings:set';

export function parseEndingReply(raw: string): string | null {
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && typeof parsed.ending === 'string') {
      const ending = parsed.ending.replace(/[\r\n\0]+/g, ' ');
      if (ending.trim() && ending.length <= 160) return ending;
    }
  } catch {
    // Fall through.
  }
  return null;
}

function buildGhostElement(text: string, onTurnOff: () => void): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'doc-ending-ghost';
  wrap.setAttribute('data-ending-ghost', '');
  wrap.setAttribute('aria-label', `Suggested ending: ${text}. Press Tab to accept or Escape to dismiss.`);
  const words = document.createElement('span');
  words.textContent = text;
  const hint = document.createElement('span');
  hint.className = 'doc-ending-hint';
  hint.textContent = 'Tab';
  const off = document.createElement('button');
  off.type = 'button';
  off.className = 'doc-ending-off';
  off.textContent = 'Turn off endings';
  off.setAttribute('aria-label', 'Turn off endings');
  off.addEventListener('mousedown', event => {
    event.preventDefault();
    event.stopPropagation();
  });
  off.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    onTurnOff();
  });
  wrap.append(words, hint, off);
  return wrap;
}

export function endingsPlugin(): Plugin<GhostSuggestion | null> {
  return new Plugin<GhostSuggestion | null>({
    key: endingsKey,
    state: {
      init: () => null,
      apply(tr, prev) {
        const meta = tr.getMeta(SET_GHOST) as GhostSuggestion | null | undefined;
        if (meta !== undefined) return meta;
        if (tr.docChanged || tr.selectionSet) return null;
        return prev;
      },
    },
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let abort: AbortController | null = null;

      const clear = () => {
        if (timer) clearTimeout(timer);
        timer = null;
        abort?.abort();
        abort = null;
      };

      const dismiss = (view: EditorView) => {
        clear();
        if (!view.isDestroyed && endingsKey.getState(view.state)) {
          view.dispatch(view.state.tr.setMeta(SET_GHOST, null).setMeta('addToHistory', false));
        }
      };

      const schedule = (view: EditorView) => {
        clear();
        if (!useEndings.getState().enabled || !view.editable || view.composing || suggestingNow()) return;
        const sample = maybeSession()?.sample;
        if (!sample) return;
        const { selection, doc } = view.state;
        if (!(selection instanceof TextSelection) || !selection.empty) return;
        const { $from } = selection;
        if ($from.parent.type.name !== 'paragraph' || $from.parent.attrs.heading || $from.parent.attrs.suggestId) return;
        if ($from.parentOffset !== $from.parent.content.size) return;
        const lineText = $from.parent.textContent;
        if (lineText.trim().length < 12 || /[.!?]\s*$/.test(lineText)) return;
        const pos = selection.from;
        const context = doc.textBetween(Math.max(0, pos - 600), pos, '\n', ' ');

        timer = setTimeout(() => {
          const ctrl = new AbortController();
          abort = ctrl;
          const prompt = [
            'Finish the current unfinished sentence concisely (3 to 12 words). Do not repeat text already written.',
            'Include a leading space only if needed between the previous word and the completion.',
            'Reply with just {"ending":"..."}.',
            JSON.stringify({ before: context }),
          ].join('\n');
          void sample(prompt, { signal: ctrl.signal, modelTier: 'quick', cache: false }).then(
            reply => {
              if (ctrl.signal.aborted || view.isDestroyed || !view.editable || suggestingNow() || view.state.doc !== doc || view.state.selection.from !== pos) return;
              const ending = reply.truncated ? null : parseEndingReply(reply.text);
              if (!ending) return;
              view.dispatch(view.state.tr.setMeta(SET_GHOST, { pos, text: ending }).setMeta('addToHistory', false));
            },
            () => {
              // Quietly ignore transient completion failures.
            },
          );
        }, DEBOUNCE_MS);
      };

      const unsub = useEndings.subscribe(state => {
        if (!state.enabled) dismiss(editorView);
      });

      return {
        update(view, prevState) {
          if (view.state.doc !== prevState.doc) schedule(view);
          else if (!view.state.selection.eq(prevState.selection)) clear();
        },
        destroy() {
          clear();
          unsub();
        },
      };
    },
    props: {
      decorations(state) {
        const ghost = endingsKey.getState(state);
        if (!ghost || ghost.pos > state.doc.content.size) return DecorationSet.empty;
        return DecorationSet.create(state.doc, [
          Decoration.widget(
            ghost.pos,
            view =>
              buildGhostElement(ghost.text, () => {
                setEndingsEnabled(false);
                if (!view.isDestroyed) {
                  view.dispatch(view.state.tr.setMeta(SET_GHOST, null).setMeta('addToHistory', false));
                }
                announce('Sentence endings off');
                view.focus();
              }),
            { side: 1 },
          ),
        ]);
      },
      handleKeyDown(view, event) {
        const ghost = endingsKey.getState(view.state);
        if (!ghost || !view.editable || suggestingNow() || isComposingKey(event)) return false;
        if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          const tr = closeHistory(view.state.tr).insertText(ghost.text, ghost.pos, ghost.pos).setMeta(SET_GHOST, null);
          view.dispatch(tr);
          announce('Ending accepted');
          return true;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          view.dispatch(view.state.tr.setMeta(SET_GHOST, null).setMeta('addToHistory', false));
          announce('Ending dismissed');
          return true;
        }
        return false;
      },
    },
  });
}
