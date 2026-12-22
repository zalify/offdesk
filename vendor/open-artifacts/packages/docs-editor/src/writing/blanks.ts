/** Inline `[blank]` placeholder detection, decoration, and model-assisted filling. */
import { announce } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { closeHistory } from 'prosemirror-history';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { create } from 'zustand';
import { maybeSession } from '../app/session.ts';
import { isSuggestionMark } from '../editor/schema.ts';
import { suggestingNow } from '../suggest/mode.ts';

const BLANK_RE = /\[blank(?::\s*([^\]]{1,80}))?\]/gi;

export interface BlankMatch {
  id: string;
  from: number;
  to: number;
  raw: string;
  hint: string;
}

export interface BlankSession {
  blank: BlankMatch;
  rect: { left: number; top: number; bottom: number };
  loading: boolean;
  values: string[];
  error: string;
}

export const useBlanks = create<{
  active: BlankSession | null;
  fillingAll: boolean;
}>(() => ({
  active: null,
  fillingAll: false,
}));

export function closeBlankCard(): void {
  useBlanks.setState({ active: null });
}

/** Finds every `[blank]` or `[blank: hint]` placeholder in editable non-code paragraphs. */
export function findBlanks(doc: PMNode): BlankMatch[] {
  const out: BlankMatch[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code || node.attrs.suggestId) return false;
    if (!node.isTextblock) return true;
    let text = '';
    const base = pos + 1;
    node.forEach(child => {
      if (!child.isText) {
        text += '\ufffc'.repeat(child.nodeSize);
        return;
      }
      const skip = child.marks.some(m => isSuggestionMark(m) || m.type.name === 'code');
      const chunk = child.text ?? '';
      text += skip ? '\ufffc'.repeat(chunk.length) : chunk;
    });
    for (const match of text.matchAll(BLANK_RE)) {
      const start = match.index!;
      const raw = match[0];
      out.push({
        id: `${base + start}-${base + start + raw.length}`,
        from: base + start,
        to: base + start + raw.length,
        raw,
        hint: (match[1] ?? '').trim(),
      });
    }
    return false;
  });
  return out;
}

export function blankAtPos(doc: PMNode, pos: number): BlankMatch | null {
  return findBlanks(doc).find(b => pos >= b.from && pos <= b.to) ?? null;
}

export function parseBlankValues(raw: string): string[] {
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.values)) {
      return parsed.values
        .filter((v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 240 && !/[\r\n]/.test(v))
        .map((v: string) => v.trim())
        .slice(0, 5);
    }
  } catch {
    // Ignore parse failure.
  }
  return [];
}

export function fillBlankWith(view: EditorView, blank: BlankMatch, value: string): boolean {
  if (view.isDestroyed || !view.editable || suggestingNow()) return false;
  if (!findBlanks(view.state.doc).some(item => item.id === blank.id && item.raw === blank.raw)) return false;
  const tr = closeHistory(view.state.tr).insertText(value, blank.from, blank.to);
  tr.setSelection(TextSelection.create(tr.doc, blank.from + value.length));
  view.dispatch(tr);
  closeBlankCard();
  announce(`Filled blank with ${value}`);
  view.focus();
  return true;
}

export function keepBlankAsText(view: EditorView, blank: BlankMatch): void {
  if (!view.editable || view.isDestroyed) return;
  closeBlankCard();
  const nextPos = Math.min(view.state.doc.content.size, blank.to);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, nextPos)));
  announce('Kept as text');
  view.focus();
}

export async function lookupBlank(view: EditorView, blank: BlankMatch, rect: { left: number; top: number; bottom: number }): Promise<void> {
  const sample = maybeSession()?.sample;
  if (!sample) {
    useBlanks.setState({
      active: { blank, rect, loading: false, values: [], error: 'Agent isn\u2019t available right now.' },
    });
    return;
  }
  useBlanks.setState({ active: { blank, rect, loading: true, values: [], error: '' } });
  const request = useBlanks.getState().active;
  announce('Looking it up\u2026');
  const fullText = view.state.doc.textBetween(0, view.state.doc.content.size, '\n', ' ').slice(0, 8000);
  const before = view.state.doc.textBetween(Math.max(0, blank.from - 240), blank.from, '\n', ' ');
  const after = view.state.doc.textBetween(blank.to, Math.min(view.state.doc.content.size, blank.to + 240), '\n', ' ');
  const prompt = [
    'Suggest up to 3 concise candidate values to replace the marked blank using facts already present in this document.',
    'Do not invent facts that are absent from the document. If nothing in the document supports filling it, return {"values":[]}.',
    'Reply with just {"values":["..."]}.',
    JSON.stringify({ hint: blank.hint, before, after, doc: fullText }),
  ].join('\n');
  try {
    const reply = await sample(prompt, { modelTier: 'quick', cache: false });
    const current = useBlanks.getState().active;
    if (current !== request || view.isDestroyed || !view.editable || suggestingNow()) return;
    const values = reply.truncated ? [] : parseBlankValues(reply.text);
    useBlanks.setState({
      active: {
        blank,
        rect,
        loading: false,
        values,
        error: values.length ? '' : 'Nothing in this Doc fills this blank.',
      },
    });
    announce(values.length ? `Agent suggested ${values.length} ${values.length === 1 ? 'value' : 'values'}` : 'Nothing in this Doc fills this blank.');
  } catch {
    const current = useBlanks.getState().active;
    if (current !== request || view.isDestroyed || !view.editable || suggestingNow()) return;
    useBlanks.setState({
      active: { blank, rect, loading: false, values: [], error: 'Couldn\u2019t look up values right now.' },
    });
  }
}

export async function fillAllBlanks(view: EditorView): Promise<void> {
  const sample = maybeSession()?.sample;
  if (!sample || !view.editable || suggestingNow()) return;
  const blanks = findBlanks(view.state.doc);
  if (!blanks.length) {
    announce('No blanks in this tab');
    return;
  }
  useBlanks.setState({ fillingAll: true });
  const request = useBlanks.getState().active;
  announce('Looking it up\u2026');
  const fullText = view.state.doc.textBetween(0, view.state.doc.content.size, '\n', ' ').slice(0, 12000);
  const prompt = [
    'Fill each numbered blank using ONLY facts already present in this document. Leave a slot empty string "" if nothing in the document fills it.',
    `Reply with just {"fills":[...]} containing exactly ${blanks.length} strings in order.`,
    JSON.stringify({
      blanks: blanks.map((b, index) => ({
        index,
        hint: b.hint,
        context: view.state.doc.textBetween(Math.max(0, b.from - 80), Math.min(view.state.doc.content.size, b.to + 80), ' ', ' '),
      })),
      doc: fullText,
    }),
  ].join('\n');
  try {
    const startDoc = view.state.doc;
    const reply = await sample(prompt, { modelTier: 'default', cache: false });
    if (view.isDestroyed || !view.editable || suggestingNow() || view.state.doc !== startDoc || reply.truncated) return;
    const cleaned = reply.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned);
    const fills: unknown[] = parsed && typeof parsed === 'object' && Array.isArray(parsed.fills) ? parsed.fills : [];
    const tr = closeHistory(view.state.tr);
    let filled = 0;
    for (let i = blanks.length - 1; i >= 0; i--) {
      const value = fills[i];
      if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) continue;
      const b = blanks[i]!;
      tr.insertText(value.trim(), b.from, b.to);
      filled++;
    }
    if (!filled) {
      announce('Nothing in this Doc fills these.');
    } else {
      view.dispatch(tr);
      closeBlankCard();
      announce(`${filled} of ${blanks.length} blanks filled`);
    }
  } catch {
    announce('Couldn\u2019t fill blanks right now.');
  } finally {
    useBlanks.setState({ fillingAll: false });
  }
}

const blanksPluginKey = new PluginKey<DecorationSet>('blanks');

function decorateBlanks(doc: PMNode): DecorationSet {
  const blanks = findBlanks(doc);
  if (!blanks.length) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    blanks.map(blank =>
      Decoration.inline(blank.from, blank.to, {
        class: 'doc-blank-pill',
        'data-blank-id': blank.id,
        title: 'Press Tab to fill this blank',
      }),
    ),
  );
}

export function blanksPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: blanksPluginKey,
    view: () => ({
      update(view, before) {
        if (view.state.doc !== before.doc && useBlanks.getState().active) closeBlankCard();
      },
    }),
    state: {
      init(_, state) {
        return decorateBlanks(state.doc);
      },
      apply(tr, prev, _old, next) {
        return tr.docChanged ? decorateBlanks(next.doc) : prev;
      },
    },
    props: {
      decorations(state) {
        return blanksPluginKey.getState(state) ?? DecorationSet.empty;
      },
      handleClick(view, _pos, event) {
        if (!view.editable || suggestingNow()) return false;
        const el = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-blank-id]') : null;
        if (!el) return false;
        const blank = findBlanks(view.state.doc).find(b => b.id === el.dataset.blankId);
        if (!blank) return false;
        const rect = el.getBoundingClientRect();
        void lookupBlank(view, blank, { left: rect.left, top: rect.top, bottom: rect.bottom });
        return false;
      },
      handleKeyDown(view, event) {
        if (!view.editable || suggestingNow() || isComposingKey(event)) return false;
        if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const blank = blankAtPos(view.state.doc, view.state.selection.from);
          if (!blank) return false;
          event.preventDefault();
          const coords = view.coordsAtPos(blank.from);
          void lookupBlank(view, blank, { left: coords.left, top: coords.top, bottom: coords.bottom });
          return true;
        }
        return false;
      },
    },
  });
}
