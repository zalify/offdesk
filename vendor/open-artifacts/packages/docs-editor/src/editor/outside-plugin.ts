/**
 * Watches the editor's reads of its own text off the page (see outside-changes.ts): a read the person's input does not
 * account for is refused and the text drawn again; formatting added that way stays drawn on this screen only.
 */
import { announce } from '@openartifactsai/editor-kit';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { showNotice } from '../suggest/store.ts';
import { isSyncedTransaction } from './binding.ts';
import { INPUT_MS, MADE_HERE, OUTSIDE_WORDS, OutsideGuard, type OutsideOutcome, type OutsideSaid, PERSON_MS, type ReadContext, SAY_AFTER_MS, lenientBrowser, readShape } from './outside-changes.ts';

const keptDrawnKey = new PluginKey<DecorationSet>('outside-formatting');

/** When the page last heard keys, presses and typing, to tell the person's changes from a script's. */
class InputClock {
  private key = -Infinity;
  private typing = -Infinity;
  private before = Number.NaN;
  private scriptedAt = -Infinity;
  heard = false;

  keyDown(event: Event): void {
    this.key = Date.now();
    if (event.isTrusted) this.heard = true;
  }

  pressed(event: Event): void {
    if (event.isTrusted) this.heard = true;
  }

  beforeInput(event: Event): void {
    this.before = this.typing = Date.now();
    if (event.isTrusted) this.heard = true;
  }

  /** An input event with no typing just before it is how a script's edit (`execCommand`) shows itself. */
  input(): void {
    const now = Date.now();
    if (!(now - this.before < INPUT_MS)) this.scriptedAt = now;
    this.typing = now;
    this.before = Number.NaN;
  }

  read(lenient: boolean): ReadContext {
    const now = Date.now();
    return {
      quiet: now - this.key >= PERSON_MS && now - this.typing >= PERSON_MS,
      scripted: now - this.scriptedAt < INPUT_MS,
      untouched: !this.heard,
      personEver: this.heard,
      lenient,
    };
  }

  /** A read is over: the input event it came with is spent. */
  done(): void {
    this.scriptedAt = -Infinity;
  }
}

// The view's own reader of the page and its drawing, which the guard wraps and asks to draw blocks again.
declare module 'prosemirror-view' {
  interface EditorView {
    domObserver?: { handleDOMChange: (...args: unknown[]) => void };
    docView?: { markDirty(from: number, to: number): void };
  }
}

/** The element a mark is drawn as, when it is drawn as one plain element. */
function tagOf(mark: Mark): string | null {
  const spec = mark.type.spec.toDOM?.(mark, true);
  const tag = Array.isArray(spec) ? spec[0] : null;
  return typeof tag === 'string' && /^[a-z][a-z0-9]*$/.test(tag) ? tag : null;
}

/** Formatting `after` has over the same words in `before`, as decorations drawn on `before`. */
function addedFormatting(before: PMNode, after: PMNode): Decoration[] {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return [];
  const out: Decoration[] = [];
  after.nodesBetween(start, Math.max(end.b, start), (node, pos) => {
    if (!node.isText) return true;
    const was = before.nodeAt(pos);
    const had = was?.isText ? was.marks : [];
    for (const mark of node.marks) {
      if (mark.isInSet(had)) continue;
      const tag = tagOf(mark);
      if (tag) out.push(Decoration.inline(pos, pos + node.nodeSize, { nodeName: tag }));
    }
    return false;
  });
  return out;
}

export function outsideChangesPlugin(): Plugin<DecorationSet> {
  const guard = new OutsideGuard(() => Date.now());
  let view: EditorView | null = null;
  let reading = 0;
  const clock = new InputClock();
  let lenient = false;
  let sayTimer: ReturnType<typeof setTimeout> | undefined;
  let waiting: OutsideSaid | null = null;

  const say = (said: OutsideSaid) => {
    const text = OUTSIDE_WORDS[said];
    if (typeof text !== 'string') return;
    showNotice(text);
    announce(text);
  };

  const tell = (outcome: OutsideOutcome) => {
    if (outcome.count) {
      const title = outcome.count > 1 ? OUTSIDE_WORDS.moreNotKept(outcome.count) : OUTSIDE_WORDS.notKept;
      // Loaded when first needed: the editor's plugins stay free of the page's components.
      void import('@openartifactsai/ui').then(({ toast }) => toast.add({ title }));
    }
    if (outcome.now) {
      clearTimeout(sayTimer);
      waiting = null;
      say(outcome.now);
    }
    if (outcome.later) {
      // Said once the page has settled: a run of reads is told once.
      waiting = outcome.later;
      clearTimeout(sayTimer);
      sayTimer = setTimeout(() => {
        if (waiting) say(waiting);
        waiting = null;
      }, SAY_AFTER_MS);
    }
  };

  /** Draws the blocks the refused read changed (`tops`, in `before`) again, from the document. */
  const redraw = (before: PMNode, tops: readonly number[]) =>
    queueMicrotask(() => {
      if (view?.state.doc !== before) return;
      for (const top of tops) {
        const block = before.nodeAt(top);
        if (block) view.docView?.markDirty(top, top + block.nodeSize);
      }
      view.updateState(view.state);
    });

  const keepDrawn = (before: PMNode, after: PMNode) => {
    const decorations = addedFormatting(before, after);
    if (!decorations.length) return;
    queueMicrotask(() => {
      if (view?.state.doc === before) view.dispatch(view.state.tr.setMeta(keptDrawnKey, decorations).setMeta('addToHistory', false));
    });
  };

  return new Plugin<DecorationSet>({
    key: keptDrawnKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const added = tr.getMeta(keptDrawnKey) as Decoration[] | undefined;
        if (tr.docChanged) guard.follow(pos => (tr.mapping.mapResult(pos, 1).deleted ? null : tr.mapping.map(pos, 1)));
        const mapped = set.map(tr.mapping, tr.doc);
        return added ? mapped.add(tr.doc, added) : mapped;
      },
    },
    filterTransaction(tr: Transaction, state: EditorState) {
      // What a plugin makes in answer to a read was made here, not read from the page.
      if (!reading || !view || !tr.docChanged || view.composing || isSyncedTransaction(tr) || tr.getMeta(MADE_HERE)) return true;
      const shape = readShape(state.doc, tr.doc, state.selection.head, tr.mapping.invert().map(tr.selection.head, -1));
      if (!shape) return true;
      const outcome = guard.judge(shape, clock.read(lenient));
      tell(outcome);
      if (outcome.keep) return true;
      if (outcome.later === 'formatting') keepDrawn(state.doc, tr.doc);
      else redraw(state.doc, shape.tops);
      return false;
    },
    props: {
      decorations: state => keptDrawnKey.getState(state),
    },
    view(editor) {
      view = editor;
      const observer = editor.domObserver;
      const handle = observer?.handleDOMChange;
      if (observer && handle) {
        observer.handleDOMChange = (...args: unknown[]) => {
          reading++;
          try {
            handle.apply(observer, args);
          } finally {
            reading--;
            clock.done();
          }
        };
      }
      const window = editor.dom.ownerDocument.defaultView;
      lenient = !!window && lenientBrowser(window.navigator.userAgent, window.navigator.maxTouchPoints, window.navigator.platform);
      const listeners: Array<[string, (event: Event) => void]> = [
        ['keydown', event => clock.keyDown(event)],
        ['pointerdown', event => clock.pressed(event)],
        ['beforeinput', event => clock.beforeInput(event)],
        ['input', () => clock.input()],
      ];
      for (const [type, listen] of listeners) editor.dom.addEventListener(type, listen, true);
      return {
        destroy() {
          clearTimeout(sayTimer);
          for (const [type, listen] of listeners) editor.dom.removeEventListener(type, listen, true);
          if (observer && handle) observer.handleDOMChange = handle;
          view = null;
        },
      };
    },
  });
}
