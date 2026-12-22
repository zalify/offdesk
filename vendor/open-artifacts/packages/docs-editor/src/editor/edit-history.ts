/** Keep the local undo stack from deleting a collaborator's replacement. */
import { history, isHistoryTransaction, redo as redoStep, undo as undoStep } from 'prosemirror-history';
import type { Node } from 'prosemirror-model';
import { type Command, type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { ReplaceStep, type Step, type StepMap } from 'prosemirror-transform';

export const HISTORY_WORDS = {
  rewritten: 'Nothing more to undo here because the text changed after you edited it.',
  skipped: 'Undo skipped one or more edits because the text changed after you made them.',
  gone: 'Nothing more to undo here \u2014 the earlier steps no longer match the document.',
  passed: 'Undo passed over a step that no longer matches the document.',
  redo: 'That can\u2019t be redone anymore, so this redo didn\u2019t change anything.',
  partial: 'Only part of that undo or redo could be made because the document has changed there since, so the page shows what\u2019s saved.',
  agentBusy: 'Can\u2019t undo Agent\u2019s edit until it\u2019s done.',
  undidYoursNotAgent: 'Undid your edit, not Agent\u2019s. Ask Agent to take back its edit.',
} as const;

// The history plugin supplies the inverse steps, grouped by selection bookmarks. Its public
// commands can replay a group, but cannot discard one while retaining the position maps.
interface Item {
  map: StepMap;
  step?: Step;
  selection?: object;
  mirrorOffset?: number;
}

interface Items {
  length: number;
  get(index: number): Item;
  slice(start: number, end: number): Items;
  append(items: Item[]): Items;
}

interface Branch {
  items: Items;
  eventCount: number;
}

interface Stacks {
  done: Branch;
  undone: Branch;
}

interface Memory {
  expected: WeakMap<Step, string>;
  say: (text: string) => void;
}

const memory = new PluginKey<Memory>('docEditHistory');
const stack: Plugin<Stacks> = history();

function top(branch: Branch) {
  let start = branch.items.length;
  const steps: Step[] = [];
  while (start > 0) {
    const item = branch.items.get(--start);
    if (item.step) steps.push(item.step);
    if (item.selection) break;
  }
  return { start, steps };
}

function discard(state: EditorState, redo: boolean, branch: Branch, start: number): EditorState {
  const maps: Item[] = [];
  for (let i = start; i < branch.items.length; i++) {
    const { map, mirrorOffset } = branch.items.get(i);
    maps.push({ map, mirrorOffset });
  }
  const BranchType = branch.constructor as new (items: Items, count: number) => Branch;
  const shorter = new BranchType(branch.items.slice(0, start).append(maps), branch.eventCount - 1);
  const historyState = { ...stack.getState(state), [redo ? 'undone' : 'done']: shorter, prevTime: 0, prevRanges: null, prevComposition: -1 };
  return state.apply(state.tr.setMeta(stack, { redo, historyState }));
}

function removing(doc: Node, step: Step): string | undefined {
  if (!(step instanceof ReplaceStep) || step.to > doc.content.size || step.slice.openStart || step.slice.openEnd) return;
  const from = doc.resolve(step.from);
  if (!from.parent.isTextblock || !from.sameParent(doc.resolve(step.to))) return;
  return doc.textBetween(step.from, step.to, '', '\uFFFC');
}

function remember(branch: Branch, doc: Node, memory: Memory): void {
  if (!branch.eventCount) return;
  for (const step of top(branch).steps) {
    if (memory.expected.has(step)) break;
    const words = removing(doc, step);
    if (words !== undefined) memory.expected.set(step, words);
    const earlier = step.apply(doc).doc;
    if (!earlier) break;
    doc = earlier;
  }
}

function replay(redo: boolean): Command {
  const run = redo ? redoStep : undoStep;
  return (state, dispatch) => {
    const record = memory.getState(state);
    if (!record || !dispatch) return run(state, dispatch);
    let current = state;
    let rewritten = false;
    const side = redo ? 'undone' : 'done';
    while (stack.getState(current)?.[side].eventCount) {
      const branch = stack.getState(current)![side];
      const { start, steps } = top(branch);
      let change: Transaction | undefined;
      run(current, tr => { change = tr; });
      if (!change) break;
      const proposed = change;
      const unsafe = steps.some((step, index) => {
        const expected = record.expected.get(step);
        if (expected === undefined) return false;
        if (steps.length !== proposed.steps.length) return true;
        return removing(proposed.docs[index]!, proposed.steps[index]!) !== expected;
      });
      if (!unsafe && !proposed.doc.eq(state.doc)) {
        dispatch(proposed);
        if (current !== state) record.say(redo ? HISTORY_WORDS.partial : rewritten ? HISTORY_WORDS.skipped : HISTORY_WORDS.passed);
        return true;
      }
      rewritten ||= unsafe;
      const next = discard(current, redo, branch, start);
      if (next === current) break;
      current = next;
    }
    if (current === state) return false;
    dispatch(state.tr.setMeta(stack, { redo, historyState: stack.getState(current) }));
    record.say(redo ? HISTORY_WORDS.redo : rewritten ? HISTORY_WORDS.rewritten : HISTORY_WORDS.gone);
    return true;
  };
}

export const undo = replay(false);
export const redo = replay(true);

export function editHistory(say: Memory['say']): Plugin[] {
  const track = new Plugin<Memory>({
    key: memory,
    state: {
      init: () => ({ expected: new WeakMap(), say }),
      apply(tr, record, _before, after) {
        const parent: Transaction = tr.getMeta('appendedTransaction') ?? tr;
        if (!tr.docChanged || parent.getMeta('addToHistory') === false || tr.getMeta('addToHistory') === false) return record;
        const undoing = isHistoryTransaction(parent) && !parent.getMeta(stack).redo;
        remember(stack.getState(after)![undoing ? 'undone' : 'done'], after.doc, record);
        return record;
      },
    },
    props: {
      handleDOMEvents: {
        beforeinput(view, event) {
          if (!view.editable || !['historyUndo', 'historyRedo'].includes(event.inputType)) return false;
          event.preventDefault();
          return (event.inputType === 'historyUndo' ? undo : redo)(view.state, view.dispatch);
        },
      },
    },
  });
  // Native input and key commands both pass through replay.
  return [new Plugin({ ...stack.spec, props: {} }), track];
}
