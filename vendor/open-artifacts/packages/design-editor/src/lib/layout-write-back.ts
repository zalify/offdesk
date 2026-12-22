/**
 * Keeping elements where they are on screen when their parent changes:
 * grouping, ungrouping, moving a layer to another parent in the outline.
 *
 * The editor measures each element against the box it will be placed in
 * (`BoardApi.measure`) before the change; `writeBackPatch` turns that box
 * into the inline styles that put it back there afterwards. The group
 * plan (`groupPlan`) decides what box a new group gets.
 */

import { uiText } from '../i18n/locale.ts';
import type { StylePatch } from '@openartifactsai/dc';

/** An element measured before the change: its box in the new container, and what it computes. */
export interface MeasuredElement {
  tag: string;
  /** Its inline style, parsed. */
  inline: Readonly<Record<string, string>>;
  /** Border box against the new container's padding box. */
  box: { left: number; top: number; width: number; height: number };
  /** `position`, `display`, `z-index`, margins, inherited text styles and container styles, computed. */
  computed: Readonly<Record<string, string>>;
  /** The same computed for a bare copy of it in the new place, when that was measured. */
  there?: Readonly<Record<string, string>>;
}

/** Text styles an element takes from its parent. */
export const INHERITED_TEXT = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform'] as const;

/** Box styles a container shows: they go with an element when the new place would show them differently. */
export const BORDER_STYLES = ['border-style', 'border-color', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'] as const;
export const RADIUS_STYLES = ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'] as const;

/** Components draw themselves: they keep only their place and size. */
export const isImportTag = (tag: string): boolean => tag === 'x-import' || tag === 'dc-import';

/** A pixel length: whole when it is nearly whole, else two decimals. */
export function pixels(value: number): string {
  const whole = Math.round(value);
  if (Math.abs(value - whole) < 0.01) return `${whole === 0 ? 0 : whole}px`;
  return `${Number(value.toFixed(2))}px`;
}

const isPositioned = (position: string | undefined): boolean => position === 'absolute' || position === 'fixed';
const isPercent = (value: string | undefined): boolean => Boolean(value && /%\s*$/.test(value));
const hasAuto = (value: string | undefined): boolean => Boolean(value && /\bauto\b/.test(value));
const holes = (value: string | undefined): number => (value?.match(/\{\{/g) ?? []).length;

const INSETS = ['inset', 'inset-inline', 'inset-block', 'inset-inline-start', 'inset-inline-end', 'inset-block-start', 'inset-block-end'];
const GRID_PLACEMENT = ['grid-area', 'grid-column', 'grid-row', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end'];
const MARGINS = ['margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'margin-inline', 'margin-block'];

/**
 * The inline styles that keep an element at its measured box in the new
 * container. `inheritedThere` is what the new place would give it to
 * inherit (computed on the new parent); text styles that would change are
 * written on the element. `null` when the change would take away one of
 * its `{{…}}` expressions: the element is then left as it is.
 */
export function writeBackPatch(element: MeasuredElement, inheritedThere: Readonly<Record<string, string>> | null = null): StylePatch | null {
  const { inline, box, computed } = element;
  const patch: Record<string, string | null> = {};
  const positioned = isPositioned(computed.position);
  let left = box.left;
  let top = box.top;
  if (positioned) {
    // `left` and `top` place the margin box, unless the margin centres it.
    const margin = inline.margin ?? '';
    if (!hasAuto(margin) && !hasAuto(inline['margin-left'])) left -= parseFloat(computed['margin-left'] ?? '0') || 0;
    if (!hasAuto(margin) && !hasAuto(inline['margin-top'])) top -= parseFloat(computed['margin-top'] ?? '0') || 0;
    if (inline.position && inline.position !== computed.position) patch.position = computed.position!;
    const pinnedX = Boolean(inline.left && inline.right && inline.left !== 'auto' && inline.right !== 'auto');
    const pinnedY = Boolean(inline.top && inline.bottom && inline.top !== 'auto' && inline.bottom !== 'auto');
    if (isPercent(inline.width) || ((!inline.width || inline.width === 'auto') && pinnedX)) patch.width = pixels(box.width);
    if (isPercent(inline.height) || ((!inline.height || inline.height === 'auto') && pinnedY)) patch.height = pixels(box.height);
  } else {
    patch.position = 'absolute';
    for (const name of MARGINS) if (inline[name] !== undefined && name !== 'margin') patch[name] = null;
    patch.margin = '0px';
    patch.width = pixels(box.width);
    if ((inline.height && inline.height !== 'auto') || isPercent(inline.height)) patch.height = pixels(box.height);
  }
  for (const name of INSETS) if (inline[name] !== undefined) patch[name] = null;
  patch.left = pixels(left);
  patch.top = pixels(top);
  if (inline.right !== undefined) patch.right = 'auto';
  if (inline.bottom !== undefined) patch.bottom = 'auto';
  const placed = GRID_PLACEMENT.filter((name) => inline[name] !== undefined);
  for (const name of placed) patch[name] = null;
  if (placed.length) patch['grid-area'] = 'auto';
  if (!isImportTag(element.tag)) Object.assign(patch, carriedStyles(element, inheritedThere));
  // Nothing written may take away an expression.
  for (const [name, value] of Object.entries(patch)) if (holes(inline[name]) > holes(value ?? undefined)) return null;
  return patch;
}

/** Splits a style on `;` outside parentheses, quotes and `{{…}}`. */
function stylePieces(style: string): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < style.length; i++) {
    const ch = style[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || (ch === '{' && style[i + 1] === '{')) depth++;
    else if (ch === ')' || (ch === '}' && style[i + 1] === '}')) depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) {
      pieces.push(style.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(style.slice(start));
  return pieces;
}

const propertyOf = (piece: string): string | null => {
  const match = /^\s*(--[\w-]+|[a-zA-Z-]+)\s*:/.exec(piece);
  return match ? (match[1]!.startsWith('--') ? match[1]! : match[1]!.toLowerCase()) : null;
};

/**
 * True when a style holds an expression that rewriting its declarations
 * would lose: the whole value, or one standing where a declaration would.
 */
export function styleHasLooseHoles(style: string): boolean {
  return stylePieces(style).some((piece) => propertyOf(piece) === null && holes(piece) > 0);
}

/**
 * `patch` written into `style` where each property stands (removed ones
 * taken out, new ones added at the end); every other piece, expressions
 * included, stays as written.
 */
export function patchStyleKeepingHoles(style: string, patch: StylePatch): string {
  const rest = new Map(Object.entries(patch));
  const pieces: string[] = [];
  for (const piece of stylePieces(style)) {
    const property = propertyOf(piece);
    if (property === null || !rest.has(property)) {
      if (piece.trim()) pieces.push(piece.trim());
      continue;
    }
    const value = rest.get(property);
    rest.delete(property);
    if (value) pieces.push(`${property}: ${value}`);
  }
  for (const [property, value] of rest) if (value) pieces.push(`${property}: ${value}`);
  return pieces.join('; ');
}

/**
 * The style an ungroup writes on a child whose style holds a loose
 * expression: none (it is left as it is) unless it is positioned at its own
 * `left` and `top`; a child repeated from data gets only those two.
 */
export function ungroupedTemplateStyle(style: string, patch: StylePatch, positioned: boolean, repeated: boolean): string | null {
  const own = new Set(stylePieces(style).map(propertyOf));
  if (!positioned || !own.has('left') || !own.has('top')) return null;
  const written: StylePatch = repeated ? { left: patch.left ?? null, top: patch.top ?? null } : patch;
  if (repeated && !written.left && !written.top) return null;
  const next = patchStyleKeepingHoles(style, repeated ? Object.fromEntries(Object.entries(written).filter(([, value]) => value)) : written);
  return holes(next) < holes(style) ? null : next;
}

/**
 * The styles an element takes with it to keep looking the same: text
 * styles it inherited, and the background, border and corners its old
 * place gave it, wherever the new place (`element.there`, else the new
 * parent's `inheritedThere` for text) would differ. What the author wrote
 * inline stays theirs; a border goes only with a width to show and all of
 * its parts, corners all four together.
 */
export function carriedStyles(element: MeasuredElement, inheritedThere: Readonly<Record<string, string>> | null = null): Record<string, string> {
  const { inline, computed, there } = element;
  const out: Record<string, string> = {};
  const differs = (name: string): boolean => {
    const own = computed[name];
    const other = there ? there[name] : undefined;
    return Boolean(own) && other !== undefined && own !== other;
  };
  const written = (prefix: string): boolean => Object.keys(inline).some((name) => name === prefix || name.startsWith(`${prefix}-`));
  if (!inline.font) {
    for (const name of INHERITED_TEXT) {
      if (inline[name] !== undefined) continue;
      const own = computed[name];
      const other = there ? there[name] : inheritedThere?.[name];
      if (own && other !== undefined && own !== other) out[name] = own;
    }
  }
  if (!there) return out;
  if (!written('background') && differs('background-color')) out['background-color'] = computed['background-color']!;
  const radiusWritten = written('border-radius') || RADIUS_STYLES.some((name) => inline[name] !== undefined);
  const borderWritten = Object.keys(inline).some((name) => name.startsWith('border') && !name.endsWith('radius'));
  const showsBorder = BORDER_STYLES.slice(2).some((name) => (parseFloat(computed[name] ?? '') || 0) > 0);
  if (!borderWritten && showsBorder && BORDER_STYLES.some(differs) && BORDER_STYLES.every((name) => computed[name])) {
    for (const name of BORDER_STYLES) out[name] = computed[name]!;
  }
  if (!radiusWritten && RADIUS_STYLES.some(differs) && RADIUS_STYLES.every((name) => computed[name])) {
    for (const name of RADIUS_STYLES) out[name] = computed[name]!;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Groups                                                                      */
/* -------------------------------------------------------------------------- */

/** Why the selection cannot be grouped, in the words the toast uses. */
export const GROUP_REFUSALS = {
  tableParts: uiText('List items and table cells can\u2019t join a group.'),
  fixed: uiText('Can\u2019t group these: one is fixed to the window.'),
  transformed: uiText('Can\u2019t group these: one is inside a rotated or scaled box.'),
  unmeasured: uiText('Couldn\u2019t group these right now. Try again.'),
  here: uiText('Can\u2019t group these elements together here.'),
} as const;

/** Why the selection cannot be ungrouped. */
export const UNGROUP_REFUSALS = {
  nothing: uiText('Nothing to ungroup. Select a group, or a layer that holds other layers.'),
  managed: uiText('This component manages itself, so it can\u2019t be ungrouped'),
  instance: uiText('A component instance can\u2019t be ungrouped'),
  data: uiText('A repeated or conditional layer follows the layout\u2019s data, so it can\u2019t be ungrouped'),
  drawing: uiText('Parts of a drawing can\u2019t be ungrouped'),
  unmeasured: uiText('Couldn\u2019t ungroup these right now. Try again.'),
} as const;

/** What a move out of a grid says when its boxes could not be measured. */
export const MOVE_UNMEASURED = uiText('Couldn\u2019t move. Nothing changed.');

const TABLE_PARTS = new Set(['li', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'col', 'colgroup']);

/** True for elements that only make sense inside a list or table. */
export const isTablePart = (tag: string, display = ''): boolean => TABLE_PARTS.has(tag) || display === 'list-item' || display.startsWith('table');

/** The flex layout a group copies from the parent its members share. */
export interface FlexLayout {
  'flex-direction'?: string;
  gap?: string;
  'justify-content'?: string;
  'align-items'?: string;
}

/** How a new group is made. */
export type GroupPlan =
  /** A plain box, or one that lays out like the flex parent. */
  | { kind: 'flow'; style: string }
  /** A positioned box around the members, which are placed inside it. */
  | { kind: 'positioned'; style: string; members: StylePatch[] };

/** Inline style of a plain group, laid out like `flex` when it is given. */
export function flowGroupStyle(flex: FlexLayout | null): string {
  if (!flex) return 'box-sizing: border-box';
  const value = (name: keyof FlexLayout, fallback: string) => flex[name] || fallback;
  return [
    'box-sizing: border-box',
    'display: flex',
    `flex-direction: ${value('flex-direction', 'row')}`,
    `gap: ${value('gap', '0px')}`,
    `justify-content: ${value('justify-content', 'flex-start')}`,
    `align-items: ${value('align-items', 'stretch')}`,
  ].join('; ');
}

/**
 * A positioned group around measured members (boxes against the group's
 * container): the group takes their bounds and highest stacking, each
 * member is placed inside it. `null` when a member's styles can't be
 * written back (an expression would go).
 */
export function positionedGroup(members: readonly MeasuredElement[]): Extract<GroupPlan, { kind: 'positioned' }> | null {
  const left = Math.min(...members.map((member) => member.box.left));
  const top = Math.min(...members.map((member) => member.box.top));
  const right = Math.max(...members.map((member) => member.box.left + member.box.width));
  const bottom = Math.max(...members.map((member) => member.box.top + member.box.height));
  const stacks = members.map((member) => member.computed['z-index']).filter((z): z is string => Boolean(z) && z !== 'auto');
  const z = stacks.length ? Math.max(...stacks.map(Number).filter(Number.isFinite)) : null;
  const style = [
    'box-sizing: border-box',
    'position: absolute',
    'margin: 0px',
    `left: ${pixels(left)}`,
    `top: ${pixels(top)}`,
    `width: ${pixels(right - left)}`,
    `height: ${pixels(bottom - top)}`,
    ...(z !== null && Number.isFinite(z) ? [`z-index: ${z}`] : []),
  ].join('; ');
  const patches: StylePatch[] = [];
  for (const member of members) {
    const patch = writeBackPatch({ ...member, box: { ...member.box, left: member.box.left - left, top: member.box.top - top } });
    if (!patch) return null;
    patches.push(patch);
  }
  return { kind: 'positioned', style, members: patches };
}

/**
 * Whether an element moved into a container leaves the flow to stay where
 * it was: the container is free (a block whose other children are all
 * positioned, or an empty positioned one or the artboard itself) and the
 * element can leave the flow.
 */
export function staysByPosition(element: { tag: string; display: string; repeated: boolean }, container: { display: string; positioned: boolean; root: boolean; others: readonly string[] }): boolean {
  if (!canLeaveFlow(element)) return false;
  if (container.display !== 'block' && container.display !== 'flow-root') return false;
  if (container.others.length) return container.others.every(isPositioned);
  return container.root || container.positioned;
}

/** Whether a flowing element can be taken out of the flow and kept in place: not repeated, not a table part, not inline. */
export function canLeaveFlow(element: { tag: string; display: string; repeated: boolean }): boolean {
  return !element.repeated && !isTablePart(element.tag, element.display) && element.display !== 'inline';
}

/**
 * Which children of an ungrouped group are written back to stay where they
 * were, by position: positioned ones always; flowing ones only when the
 * group itself was absolute or fixed and every child can leave the flow
 * (`blocked` when one of them cannot be measured as one element). Hidden
 * children are left as they are.
 */
export function liftedOnUngroup(group: { position: string; blocked?: boolean }, children: readonly { tag: string; position: string; display: string; repeated: boolean }[]): boolean[] {
  const hidden = (child: { display: string }): boolean => child.display === 'none';
  const lifts = isPositioned(group.position) && !group.blocked && children.every((child) => isPositioned(child.position) || hidden(child) || canLeaveFlow(child));
  return children.map((child) => !hidden(child) && (isPositioned(child.position) || lifts));
}
