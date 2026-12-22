/**
 * Turning board edits into undo steps: the committer records what an edit
 * changed as a {@link BoardDiff}, applies it (rebased onto what others
 * changed meanwhile) and seeds a step that undoes and redoes exactly that.
 * Moving, turning, resizing and cropping record geometry only, and an undo
 * or redo leaves alone an item whose words were edited elsewhere since.
 * Group membership changes get their own step kind.
 */

import { canonicalValuesEqual } from '../json.ts';
import { tryNormalizeElement } from '../normalize.ts';
import type { BoardContent, BoardElement, ContainerElement, ElementId } from '../schema.ts';
import { applyBoardDiff, diffBoardContents, diffChangesSeveral, diffFitsBoardLimit, mergeChangedFields, type BoardDiff, type DiffDirection } from './board-diff.ts';
import type { HistoryStep } from './command-history.ts';
import { applyGroupChanges, normalizeBoardContent, restoreGroupsFrom, sameGroupList } from './content.ts';

/** The document a committer reads and writes (a live board fits). */
export interface StepDocument {
  content(): BoardContent;
  setContent(content: BoardContent): unknown;
}

/** The history a committer records into. */
export interface StepHistory {
  seed(step: HistoryStep): void;
}

/** How tall a section grows for a step: from its height before to its height after. */
export interface SectionGrowth {
  from: number;
  to: number;
  /** Set when the section widens too. */
  fromW?: number;
  toW?: number;
}

/**
 * Section growth hooks (they need text measurement, so the editor supplies
 * them). `plan` says which sections must grow to fit what the step changed;
 * `stillNeedsGrowth` says whether a section must keep its grown size when
 * the step is undone.
 */
export interface SectionGrowthHooks {
  plan(elements: readonly BoardElement[], changed: readonly BoardElement[]): ReadonlyMap<ElementId, SectionGrowth>;
  stillNeedsGrowth(elements: readonly BoardElement[], section: ContainerElement, size: { w: number; h: number }, moved: ReadonlySet<ElementId>): boolean;
}

/** A section at least as big as the step grew it. */
function grownSection(section: ContainerElement, growth: SectionGrowth): ContainerElement {
  const taller = growth.to > section.h ? growth.to : section.h;
  const wider = growth.toW !== undefined && growth.toW > section.w ? growth.toW : section.w;
  return taller === section.h && wider === section.w ? section : { ...section, w: wider, h: taller };
}

/**
 * A section put back to its size before the step grew it, on each axis the
 * step's growth still holds, unless what is in it still needs the room.
 */
function shrunkSection(section: ContainerElement, growth: SectionGrowth, keeps: (back: { w: number; h: number }) => boolean): ContainerElement {
  let { w, h } = section;
  if (section.h === growth.to) h = growth.from;
  if (growth.toW !== undefined && growth.fromW !== undefined && section.w === growth.toW) w = growth.fromW;
  if (w === section.w && h === section.h) return section;
  return keeps({ w, h }) ? section : { ...section, w, h };
}

/** Options of {@link createBoardStepCommitter}. */
export interface BoardStepCommitterOptions {
  /** Told why a step could not be done, undone or redone. */
  onRefused?: (message: string) => void;
  growth?: SectionGrowthHooks;
  /** Called after each committed step. */
  onCommitted?: (diff: BoardDiff, label: string) => void;
  /** Told when an undo or redo left items alone because their text was edited elsewhere since. */
  onTextKept?: (direction: 'undo' | 'redo') => void;
}

/** What to say when an undo or redo leaves text that was edited elsewhere since. */
export const TEXT_KEPT_MESSAGES = {
  undo: 'The text was edited elsewhere, so your earlier changes to it can\u2019t be undone.',
  redo: 'The text was edited elsewhere, so changes you undid in it can\u2019t be redone.',
} as const;

/** Steps that only place items: they never carry what an item says or its colors. */
export const PLACING_STEP_LABELS: ReadonlySet<string> = new Set(['Move', 'Turn', 'Resize', 'Crop']);

/** Fields a placing step leaves out of what it records. */
const WORDING_FIELDS = ['author', 'color', 'hollow', 'ink', 'label', 'stroke', 'text', 'words'] as const;

function wordingOf(element: object): Record<string, unknown> {
  const fields = new Map(Object.entries(element));
  return Object.fromEntries(WORDING_FIELDS.flatMap((key) => (fields.has(key) ? [[key, fields.get(key)]] : [])));
}

/** `before` with each item's wording and colors taken from `after`, so a placing step records geometry only. */
function placementBase(before: BoardContent, after: BoardContent): BoardContent {
  const later = new Map(after.elements.map((element) => [element.id, element]));
  let differs = false;
  const elements = before.elements.map((element) => {
    const twin = later.get(element.id);
    if (twin === undefined || twin.type !== element.type) return element;
    const was = wordingOf(element);
    const now = wordingOf(twin);
    if (canonicalValuesEqual(was, now)) return element;
    const aligned = tryNormalizeElement(mergeChangedFields(element, was, now));
    if (aligned === undefined) return element;
    differs = true;
    return aligned;
  });
  return differs ? { ...before, elements } : before;
}

/** The words an item shows: an arrow's label, another item's text. */
function shownWords(element: BoardElement | undefined): unknown {
  if (element === undefined) return undefined;
  if (element.type === 'arrow') return element.label ?? '';
  return 'text' in element ? element.text : undefined;
}

/**
 * `diff` without the items whose words someone changed since the step:
 * the step changed them, and they now read neither as the step left them
 * nor as it would make them.
 */
export function withoutTextEditedElsewhere(content: BoardContent, diff: BoardDiff, direction: DiffDirection): BoardDiff {
  const present = new Map(content.elements.map((element) => [element.id, element]));
  const kept = new Set<ElementId>();
  for (const [id, change] of diff.touched) {
    const wanted = shownWords(direction === 'forward' ? change.after : change.before);
    const left = shownWords(direction === 'forward' ? change.before : change.after);
    const now = shownWords(present.get(id));
    if (now === undefined || canonicalValuesEqual(wanted, left)) continue;
    if (!canonicalValuesEqual(now, wanted) && !canonicalValuesEqual(now, left)) kept.add(id);
  }
  if (kept.size === 0) return diff;
  const touched = new Map([...diff.touched].filter(([id]) => !kept.has(id)));
  const { order } = diff;
  if (order === undefined || touched.size === 0) return { touched };
  return { touched, order: { ...order, ids: new Set([...order.ids].filter((id) => !kept.has(id))) } };
}

/** What the committer says when the board limit blocks a step. */
export const BOARD_STEP_MESSAGES = {
  full: 'Couldn’t make this change. It would go over the board’s limit. Remove something first.',
  cantUndo: 'Couldn’t undo. That would go over the board’s limit.',
  cantRedo: 'Couldn’t redo. That would go over the board’s limit.',
} as const;

/**
 * Commits an edit as one step. `before` is the content the edit started
 * from, `change` the content it produced and `scope` (optional) the ids it
 * may touch. Returns `false` when nothing changed or the board is full.
 */
export type BoardStepCommit = (label: string, before: BoardContent, change: BoardContent, scope?: Iterable<ElementId>) => boolean;

function placeKey(element: BoardElement | undefined): string {
  if (element === undefined || !('x' in element)) return '[]';
  return JSON.stringify([element.x, element.y, 'w' in element && element.w, 'h' in element && element.h]);
}

/** Creates a step committer over a document and a history. */
export function createBoardStepCommitter(doc: StepDocument, history: StepHistory, options: BoardStepCommitterOptions = {}): BoardStepCommit {
  const { onRefused, growth: hooks, onCommitted, onTextKept } = options;
  const canStep = (direction: DiffDirection, diff: BoardDiff): boolean => {
    if (diffFitsBoardLimit(doc.content(), diff, direction)) return true;
    onRefused?.(direction === 'back' ? BOARD_STEP_MESSAGES.cantUndo : BOARD_STEP_MESSAGES.cantRedo);
    return false;
  };
  return (label, before, change, scope) => {
    const after = normalizeBoardContent(restoreGroupsFrom(change, before));
    if (after === before) return false;
    const diff = diffBoardContents(PLACING_STEP_LABELS.has(label) ? placementBase(before, after) : before, after, scope);
    if (diff === null) return false;
    const current = doc.content();
    if (current !== before && !diffFitsBoardLimit(current, diff, 'forward')) {
      onRefused?.(BOARD_STEP_MESSAGES.full);
      return false;
    }
    const next = current === before ? after : applyBoardDiff(current, diff, 'forward', true);
    const growth: ReadonlyMap<ElementId, SectionGrowth> =
      hooks?.plan(next.elements, [...diff.touched.values()].flatMap((entry) => (entry.after === undefined ? [] : [entry.after]))) ?? new Map();
    const moved = new Set([...diff.touched].flatMap(([id, entry]) => (placeKey(entry.before) === placeKey(entry.after) ? [] : [id])));
    const withGrowth = (content: BoardContent, side: 'to' | 'from'): BoardContent => {
      let elements = content.elements;
      for (const [id, size] of growth) {
        elements = elements.map((element) => {
          if (element.id !== id || element.type !== 'container') return element;
          return side === 'to' ? grownSection(element, size) : shrunkSection(element, size, (back) => hooks?.stillNeedsGrowth(elements, element, back, moved) === true);
        });
      }
      return elements === content.elements ? content : { ...content, elements };
    };
    doc.setContent(withGrowth(next, 'to'));
    if (!diffChangesSeveral(diff)) {
      // Rebase the recorded result onto what the document actually holds now.
      const byId = (content: BoardContent): Map<ElementId, BoardElement> => new Map(content.elements.map((element) => [element.id, element]));
      const was = byId(current);
      const now = byId(doc.content());
      for (const [id, entry] of diff.touched) {
        const actual = now.get(id);
        if (
          entry.before !== undefined &&
          entry.after !== undefined &&
          actual !== undefined &&
          canonicalValuesEqual(was.get(id), entry.before) &&
          !canonicalValuesEqual(actual, entry.before)
        ) {
          entry.after = actual;
        }
      }
    }
    const run = (direction: DiffDirection): void => {
      const content = doc.content();
      const applied = withoutTextEditedElsewhere(content, diff, direction);
      doc.setContent(withGrowth(applyBoardDiff(content, applied, direction), direction === 'forward' ? 'to' : 'from'));
      if (applied !== diff) onTextKept?.(direction === 'forward' ? 'redo' : 'undo');
    };
    history.seed({
      label,
      do: () => run('forward'),
      undo: () => run('back'),
      canDo: () => canStep('forward', diff),
      canUndo: () => canStep('back', diff),
    });
    onCommitted?.(diff, label);
    return true;
  };
}

/**
 * Changes which groups elements belong to, as one step. `groupsAfter` maps
 * ids to their new group lists. Undo puts back the old lists of elements
 * whose groups nobody changed since. Returns `false` when nothing changed.
 */
export function commitGroupMembershipChange(
  doc: StepDocument,
  history: StepHistory,
  label: string,
  groupsAfter: ReadonlyMap<ElementId, readonly string[]>,
  onChanged?: (ids: ReadonlySet<ElementId>) => void,
): boolean {
  const groupsBefore = new Map<ElementId, readonly string[]>(
    doc.content().elements.flatMap((element) => (groupsAfter.has(element.id) ? [[element.id, element.groups ?? []] as const] : [])),
  );
  const applyGroups = (from: ReadonlyMap<ElementId, readonly string[]>, to: ReadonlyMap<ElementId, readonly string[]>): boolean => {
    const content = doc.content();
    const changes = new Map<ElementId, readonly string[]>();
    for (const element of content.elements) {
      const target = to.get(element.id);
      const expected = from.get(element.id);
      if (target !== undefined && expected !== undefined && sameGroupList(element.groups, expected)) changes.set(element.id, target);
    }
    const next = applyGroupChanges(content, changes);
    if (next !== content) doc.setContent(next);
    return next !== content;
  };
  if (!applyGroups(groupsBefore, groupsAfter)) return false;
  const step = (from: ReadonlyMap<ElementId, readonly string[]>, to: ReadonlyMap<ElementId, readonly string[]>) => (): void => {
    applyGroups(from, to);
    onChanged?.(new Set(groupsAfter.keys()));
  };
  history.seed({ label, do: step(groupsBefore, groupsAfter), undo: step(groupsAfter, groupsBefore) });
  return true;
}
