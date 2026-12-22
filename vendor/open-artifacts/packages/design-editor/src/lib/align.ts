/**
 * Aligning in the design editor: the shared six actions, and what is refused or offered when the selection lines up
 * inside its parent.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { alignInfo, type AlignAction, type AlignBox } from '@openartifactsai/editor-kit';

export { ALIGN_ACTIONS, alignActionOfKey, alignInfo, alignOffsets, alignShortcut, isAligned, type AlignAction, type AlignBox, type AlignInfo } from '@openartifactsai/editor-kit';

/** Announced when every box already sits on the line. */
export const ALREADY_ALIGNED = uiText('Already aligned');
/** Refused: the elements are not placed with offsets. `position` / `absolute` name the Position row and its option. */
export const notPositionedMessage = (position: string, absolute: string): string => uiFormat`Nothing moved. Set ${position} to ${absolute} on these elements to line them up.`;
/** The strip's popup of align actions. */
export const ALIGN_ITEMS = uiText('Align items');
/** Why the strip's popup is off: the elements are not placed with offsets. */
export const notAlignedTogetherMessage = (position: string, absolute: string): string => uiFormat`Set ${position} to ${absolute} on these elements to line them up.`;
/** The popup's name, with why it is off when it is. */
export const alignItemsTip = (refused: string | null): string => (refused === null ? ALIGN_ITEMS : `${ALIGN_ITEMS}. ${refused}`);
/** Refused: a box between them and the artboard turns, flips or stretches them. */
export const TRANSFORMED_MESSAGE = uiText('One or more of these is inside something rotated, flipped or stretched, so nothing moved.');

const tenth = (value: number): number => {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? 0 : rounded;
};

/** The two spacing actions: even gaps along one axis. */
export type DistributeAxis = 'x' | 'y';

/** Name and announcement of each spacing action. */
export const DISTRIBUTE: Record<DistributeAxis, { label: string; done: string }> = {
  x: { label: uiText('Distribute horizontally'), done: uiText('Distributed horizontally') },
  y: { label: uiText('Distribute vertically'), done: uiText('Distributed vertically') },
};

/** Spacing needs this many boxes: the first and last stay, the ones between move. */
export const DISTRIBUTE_MIN = 3;

/**
 * How far each box moves (rounded to 0.1px) so the gaps between them along
 * `axis` are equal: boxes are taken in the order of their centres, the
 * outermost two stay where they are. Fewer than three boxes stay put.
 */
export function distributeOffsets(boxes: readonly AlignBox[], axis: DistributeAxis): { dx: number; dy: number }[] {
  const start = (b: AlignBox) => (axis === 'x' ? b.left : b.top);
  const size = (b: AlignBox) => (axis === 'x' ? b.width : b.height);
  const none = boxes.map(() => ({ dx: 0, dy: 0 }));
  if (boxes.length < DISTRIBUTE_MIN) return none;
  const order = boxes.map((_, index) => index).sort((a, b) => start(boxes[a]!) + size(boxes[a]!) / 2 - (start(boxes[b]!) + size(boxes[b]!) / 2));
  const first = boxes[order[0]!]!;
  const last = boxes[order[order.length - 1]!]!;
  const used = boxes.reduce((sum, b) => sum + size(b), 0);
  const gap = (start(last) + size(last) - start(first) - used) / (boxes.length - 1);
  let next = start(first) + size(first) + gap;
  for (const index of order.slice(1, -1)) {
    const box = boxes[index]!;
    const shift = tenth(next - start(box));
    none[index] = axis === 'x' ? { dx: shift, dy: 0 } : { dx: 0, dy: shift };
    next += size(box) + gap;
  }
  return none;
}

/* --------------------------- aligning to the parent --------------------------- */

/** One selected element, as the align row reads it. */
export interface AlignSubject {
  /** Its inline style. */
  inline: Readonly<Record<string, string>>;
  /** Its position (inline, else computed). */
  position: string;
  /** Its display (inline, else computed). */
  display: string;
  /** Its parent's display. */
  parentDisplay: string;
  /** Shifted with the `translate` property. */
  translated: boolean;
  /** A component import: it draws itself and drops the margins written on it. */
  component?: boolean;
}

/** One action of the align row when the selection aligns to its parent. */
export interface ParentAlign {
  on: boolean;
  patch: Record<string, string | null>;
  /** Why it is off (shown as `{action} — {reason}`), or null. */
  reason: string | null;
}

/** Names of the panel controls the reasons point to. */
const NAMES = { position: uiText('Position'), absolute: uiText('Absolute'), fixedPosition: uiText('Fixed'), fixedSize: uiText('Fixed'), align: uiText('Align'), advanced: uiText('Code'), offsets: uiText('Offsets') };

/**
 * Why a component's align buttons are off. A component keeps only its place and size from its own style, so the
 * margins the in-flow and centring actions write would do nothing: it lines up by its offsets alone.
 */
export const COMPONENT_ALIGN = {
  inFlow: uiFormat`Set ${NAMES.position} to ${NAMES.absolute} first. A component ignores margins and aligns only by ${NAMES.offsets}.`,
  centers: uiText('A component ignores margins, so it can\u2019t be centered.'),
} as const;

const isPositioned = (position: string) => position === 'absolute' || position === 'fixed';
const fixedSize = (inline: Readonly<Record<string, string>>, axis: 'width' | 'height'): boolean => {
  const value = inline[axis];
  return Boolean(value && value !== 'auto' && value !== 'fit-content' && value !== 'max-content' && value !== '100%' && value !== 'stretch') || Boolean(inline[`max-${axis}`]);
};

/**
 * The six actions when the selection lines up inside its parent: offsets
 * for positioned elements, auto margins in the flow. `blocked` is why the
 * selection's layout can't change (locked, or styled from code), if so.
 */
export function parentAlign(subjects: readonly AlignSubject[], options: { readOnly: boolean; blocked: string | null }): Record<AlignAction, ParentAlign> {
  const first = subjects[0];
  const i = first?.inline ?? {};
  const positioned = Boolean(first && isPositioned(first.position));
  const many = subjects.length > 1;
  const components = subjects.length > 0 && subjects.every((s) => s.component);
  const shared = (reason: string | null): string | null => {
    if (options.readOnly) return uiText('Read-only selection');
    if (options.blocked) return options.blocked;
    if (!first) return uiText('Nothing selected');
    if (components && !subjects.every((s) => isPositioned(s.position))) return COMPONENT_ALIGN.inFlow;
    if (many && subjects.some((s) => isPositioned(s.position) !== positioned)) return uiText('The selection mixes positioned and in-flow elements \u2014 align them one at a time');
    if (many && subjects.some((s) => (s.inline.transform ?? '') !== (i.transform ?? ''))) return uiText('The selected elements carry different transforms \u2014 align them one at a time');
    if (subjects.some((s) => s.translated)) return uiFormat`This element is shifted with the translate property \u2014 remove it (${NAMES.advanced}) or align it by hand`;
    // A positioned element is out of its parent's flow: a flex or grid parent doesn't place it.
    if (!positioned && subjects.some((s) => s.parentDisplay.includes('flex') || s.parentDisplay.includes('grid'))) return uiFormat`Placed by its parent \u2014 select the parent and use its ${NAMES.align}`;
    if (many && !positioned) return 'In-flow elements align one at a time — select one';
    return reason;
  };
  const sizeReason = (axis: 'width' | 'height'): string | null => {
    if (!subjects.every((s) => fixedSize(s.inline, axis))) return `give it a ${NAMES.fixedSize} ${axis} first (an auto ${axis} would stretch edge to edge)`;
    if (many && subjects.some((s) => s.inline[axis] !== i[axis])) return `the selected elements need one shared ${NAMES.fixedSize} ${axis}`;
    return null;
  };
  const flowReason = !positioned && first ? (subjects.some((s) => s.display !== 'block') ? uiText('Only block elements can be aligned this way') : sizeReason('width')) : null;
  const vertical = positioned ? null : `position it first (${NAMES.absolute} or ${NAMES.fixedPosition}) to align it vertically`;
  const h: Record<'left' | 'hcenter' | 'right', ParentAlign> = positioned
    ? {
        left: { on: i.left !== undefined && i.right === undefined, patch: { left: '0', right: null, 'margin-left': null, 'margin-right': null }, reason: shared(null) },
        hcenter: { on: i['margin-left'] === 'auto' && i['margin-right'] === 'auto', patch: { left: '0', right: '0', 'margin-left': 'auto', 'margin-right': 'auto' }, reason: shared(components ? COMPONENT_ALIGN.centers : sizeReason('width')) },
        right: { on: i.right !== undefined && i.left === undefined, patch: { left: null, right: '0', 'margin-left': null, 'margin-right': null }, reason: shared(null) },
      }
    : {
        left: { on: i['margin-right'] === 'auto' && i['margin-left'] !== 'auto', patch: { 'margin-left': '0', 'margin-right': 'auto' }, reason: shared(flowReason) },
        hcenter: { on: i['margin-left'] === 'auto' && i['margin-right'] === 'auto', patch: { 'margin-left': 'auto', 'margin-right': 'auto' }, reason: shared(flowReason) },
        right: { on: i['margin-left'] === 'auto' && i['margin-right'] !== 'auto', patch: { 'margin-left': 'auto', 'margin-right': '0' }, reason: shared(flowReason) },
      };
  return {
    ...h,
    top: { on: positioned && i.top !== undefined && i.bottom === undefined, patch: { top: '0', bottom: null, 'margin-top': null, 'margin-bottom': null }, reason: shared(vertical) },
    vcenter: { on: positioned && i['margin-top'] === 'auto' && i['margin-bottom'] === 'auto', patch: { top: '0', bottom: '0', 'margin-top': 'auto', 'margin-bottom': 'auto' }, reason: shared(vertical ?? (components ? COMPONENT_ALIGN.centers : sizeReason('height'))) },
    bottom: { on: positioned && i.bottom !== undefined && i.top === undefined, patch: { top: null, bottom: '0', 'margin-top': null, 'margin-bottom': null }, reason: shared(vertical) },
  };
}

/** A disabled button's tooltip: `{action} — {reason}`. */
export const alignTip = (action: AlignAction, reason: string): string => `${alignInfo(action).label} — ${reason}`;
