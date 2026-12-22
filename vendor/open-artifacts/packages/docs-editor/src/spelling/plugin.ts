/** ProseMirror plugin decorating spelling and mechanical issues and applying quick fixes. */
import { announce } from '@openartifactsai/editor-kit';
import { closeHistory } from 'prosemirror-history';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { suggestingNow } from '../suggest/mode.ts';
import { analyzeDoc, type SpellingIssue } from './rules.ts';
import { closeFixCard, openFixCard, setBatchCount, useSpelling } from './store.ts';

export const SPELLING_REFRESH = 'spelling:refresh';

interface PluginState {
  issues: SpellingIssue[];
  decorations: DecorationSet;
}

export const spellingPluginKey = new PluginKey<PluginState>('spelling');

function buildState(viewOrDoc: Parameters<typeof analyzeDoc>[0]): PluginState {
  const { enabled, ignored, dictionary } = useSpelling.getState();
  if (!enabled) return { issues: [], decorations: DecorationSet.empty };
  const issues = analyzeDoc(viewOrDoc, ignored, dictionary);
  const decorations = DecorationSet.create(
    viewOrDoc,
    issues.map(issue =>
      Decoration.inline(issue.from, issue.to, {
        class: issue.kind === 'spelling' ? 'doc-spelling-error' : 'doc-grammar-error',
        'data-spelling-issue': issue.id,
      }),
    ),
  );
  return { issues, decorations };
}

export function spellingIssuesOf(view: EditorView): SpellingIssue[] {
  return spellingPluginKey.getState(view.state)?.issues ?? [];
}

export function applySpellingFix(view: EditorView, issue: SpellingIssue, replacement: string): boolean {
  if (view.isDestroyed || !view.editable || suggestingNow() || !spellingIssuesOf(view).includes(issue)) return false;
  const current = view.state.doc.textBetween(issue.from, issue.to);
  if (current !== issue.word) return false;
  const tr = closeHistory(view.state.tr).insertText(replacement, issue.from, issue.to);
  view.dispatch(tr);
  closeFixCard();
  announce(`Changed to ${replacement}`);
  view.focus();
  return true;
}

export function applyAllQuickFixes(view: EditorView): number {
  if (view.isDestroyed || !view.editable || suggestingNow()) return 0;
  const issues = spellingIssuesOf(view);
  if (!issues.length) {
    announce('Nothing to fix');
    return 0;
  }
  const tr = closeHistory(view.state.tr);
  let count = 0;
  for (let i = issues.length - 1; i >= 0; i--) {
    const issue = issues[i]!;
    const replacement = issue.suggestions[0];
    if (!replacement) continue;
    const current = view.state.doc.textBetween(issue.from, issue.to);
    if (current !== issue.word) continue;
    tr.insertText(replacement, issue.from, issue.to);
    count++;
  }
  if (!count) return 0;
  view.dispatch(tr);
  closeFixCard();
  view.dispatch(closeHistory(view.state.tr));
  setBatchCount(count);
  announce(count === 1 ? '1 quick fix made' : `${count} quick fixes made`);
  view.focus();
  return count;
}

export function spellingPlugin(): Plugin<PluginState> {
  return new Plugin<PluginState>({
    key: spellingPluginKey,
    state: {
      init(_, state) {
        return buildState(state.doc);
      },
      apply(tr, prev, _oldState, newState) {
        if (!tr.docChanged && !tr.getMeta(SPELLING_REFRESH)) return prev;
        return buildState(newState.doc);
      },
    },
    view(editorView) {
      let lastVersion = useSpelling.getState().version;
      const unsub = useSpelling.subscribe(state => {
        if (state.version === lastVersion) return;
        lastVersion = state.version;
        if (!editorView.isDestroyed) {
          editorView.dispatch(editorView.state.tr.setMeta(SPELLING_REFRESH, true).setMeta('addToHistory', false));
        }
      });
      return {
        update(view, previous) {
          if (view.state.doc === previous.doc) return;
          if (useSpelling.getState().batchCount) setBatchCount(null);
          if (useSpelling.getState().active) closeFixCard();
        },
        destroy() {
          unsub();
        },
      };
    },
    props: {
      decorations(state) {
        return spellingPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
      },
      handleClick(view, _pos, event) {
        if (!view.editable || suggestingNow()) return false;
        const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-spelling-issue]') : null;
        if (!target) {
          if (useSpelling.getState().active) closeFixCard();
          return false;
        }
        const id = target.dataset.spellingIssue;
        const issue = spellingIssuesOf(view).find(item => item.id === id);
        if (!issue) return false;
        const rect = target.getBoundingClientRect();
        openFixCard(issue, { left: rect.left, top: rect.top, bottom: rect.bottom });
        return false;
      },
    },
  });
}
