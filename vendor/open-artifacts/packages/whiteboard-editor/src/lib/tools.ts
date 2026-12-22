/**
 * The board's tools: what a press on empty board does. Tool picks, their
 * single-key shortcuts (active only when the viewer turns them on) and the
 * shape tray's order.
 */

import { uiText } from '../i18n/locale.ts';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { SHAPE_KIND_LABELS, type ShapeKind } from '@openartifactsai/whiteboard-core';
import { SLOT_NAMES, type PenSlot } from './pen-kit.ts';

/** Every tool. `shape` carries a kind in {@link ToolPick}. */
export type ToolName = 'select' | 'hand' | 'text' | 'note' | 'pen' | 'arrow' | 'sticker' | 'container' | 'shape' | 'table';

/** A tool choice: a tool, plus the shape kind for `shape` and the pen in hand for `pen`. */
export interface ToolPick {
  tool: ToolName;
  kind?: ShapeKind;
  pen?: PenSlot;
}

/** A single-key tool shortcut. */
export interface ToolShortcut extends ToolPick {
  /** `V`, `shift+T`… (letters compared case-insensitively). */
  key: string;
  label: string;
}

/** Tools a read-only viewer has. */
export const READ_ONLY_TOOLS: readonly ToolName[] = ['select', 'hand'];

/** Tools that type text where the person clicks. */
export const TEXT_BEARING_TOOLS: readonly ToolName[] = ['text', 'shape'];

/** Tools in the Draw tray. */
export const DRAW_TOOLS: readonly ToolName[] = ['pen', 'arrow'];

/** Single-key shortcuts, first match wins (the first entry per tool is the one shown). */
export const TOOL_SHORTCUTS: readonly ToolShortcut[] = [
  { key: 'V', tool: 'select', label: uiText('Select') },
  { key: 'H', tool: 'hand', label: uiText('Hand') },
  { key: 'T', tool: 'text', label: uiText('Text') },
  { key: 'S', tool: 'note', label: uiText('Note') },
  { key: 'P', tool: 'pen', pen: 'pen', label: uiText('Pen') },
  { key: 'E', tool: 'sticker', label: uiText('Sticker') },
  { key: 'A', tool: 'container', label: uiText('Section') },
  { key: 'R', tool: 'shape', kind: 'rect', label: uiText(SHAPE_KIND_LABELS.rect) },
  { key: 'O', tool: 'shape', kind: 'ellipse', label: uiText(SHAPE_KIND_LABELS.ellipse) },
  { key: 'D', tool: 'shape', kind: 'diamond', label: uiText('Diamond') },
  { key: 'L', tool: 'arrow', label: uiText('Arrow') },
  { key: 'shift+T', tool: 'table', label: uiText('Table') },
  { key: 'N', tool: 'note', label: uiText('Note') },
  { key: 'shift+L', tool: 'arrow', label: uiText('Arrow') },
  { key: 'X', tool: 'arrow', label: uiText('Arrow') },
  { key: 'F', tool: 'container', label: uiText('Section') },
  { key: 'shift+S', tool: 'container', label: uiText('Section') },
  { key: 'M', tool: 'pen', pen: 'pen', label: uiText('Pen') },
  { key: 'shift+P', tool: 'pen', pen: 'pen', label: uiText('Pen') },
  { key: 'U', tool: 'pen', pen: 'highlighter', label: SLOT_NAMES.highlighter },
  { key: 'W', tool: 'pen', pen: 'eraser', label: SLOT_NAMES.eraser },
];

/** The shortcut shown for a tool (when single keys are on). */
export function toolShortcutKey(tool: ToolName, keysOn: boolean, kind?: ShapeKind): string | undefined {
  return keysOn ? TOOL_SHORTCUTS.find((shortcut) => shortcut.tool === tool && shortcut.kind === kind)?.key : undefined;
}

/** The shortcut shown for a pen of the drawing tools (when single keys are on). */
export function penShortcutKey(pen: PenSlot, keysOn: boolean): string | undefined {
  return keysOn ? TOOL_SHORTCUTS.find((shortcut) => shortcut.tool === 'pen' && shortcut.pen === pen)?.key : undefined;
}

/** The tool a key press picks, if single keys are on and the viewer may use it. */
export function toolShortcutOf(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>, options: { enabled: boolean; readOnly: boolean }): ToolShortcut | undefined {
  if (!options.enabled || event.metaKey || event.ctrlKey || event.altKey) return undefined;
  const combo = (event.shiftKey ? 'shift+' : '') + event.key.toLowerCase();
  const shortcut = TOOL_SHORTCUTS.find((candidate) => candidate.key.toLowerCase() === combo);
  if (shortcut === undefined) return undefined;
  return !options.readOnly || READ_ONLY_TOOLS.includes(shortcut.tool) ? shortcut : undefined;
}

/** Every shape kind the Shapes menu and tray offer, in order (a rounded rectangle is offered as the plain one). */
export const SHAPE_MENU_KINDS: readonly ShapeKind[] = ['rect', 'ellipse', 'pill', 'diamond', 'hexagon', 'parallelogram', 'database', 'queue', 'document', 'cloud', 'person'];

/** The kind a shape is shown and spoken as: a rounded rectangle reads as a rectangle. */
export function shownShapeKind(kind: ShapeKind): ShapeKind {
  return kind === 'rounded' ? 'rect' : kind;
}

/** Tools grouped under the Shapes button (the section moves there on touch). */
export function shapesButtonTools(touch: boolean): readonly ToolName[] {
  return touch ? ['shape', 'table', 'container'] : ['shape', 'table'];
}

/** The pick a shape-tray entry makes (`text` is the text tool). */
export function toolPickForShapeKind(kind: ShapeKind | 'text'): ToolPick {
  return kind === 'text' ? { tool: 'text' } : { tool: 'shape', kind };
}

/**
 * Where an arrow key moves focus in a grid of `count` items laid `across`
 * to a row: Left and Right one item (mirrored right to left), Up and Down a
 * row (one item when they all fit on one row). Down onto a short last row
 * lands on its last item. `undefined` past the ends or for another key.
 */
export function gridStep(at: number, count: number, across: number, key: string, rtl = false): number | undefined {
  const row = count > across ? across : 1;
  const steps: Record<string, number> = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: row, ArrowUp: -row };
  const step = steps[key];
  if (step === undefined || at < 0 || at >= count) return undefined;
  const next = at + step;
  if (next >= 0 && next < count) return next;
  const lastRow = Math.floor((count - 1) / across);
  return step === across && Math.floor(at / across) < lastRow ? count - 1 : undefined;
}

/** Same pick. */
export function samePick(a: ToolPick, b: ToolPick): boolean {
  return a.tool === b.tool && (a.tool !== 'shape' || a.kind === b.kind);
}

/** Alignment edges and their ⌥ shortcut letters. */
export const ALIGN_SHORTCUT_LETTERS = { left: 'A', hcenter: 'H', right: 'D', top: 'W', vcenter: 'V', bottom: 'S' } as const;

/** An alignment edge. */
export type AlignEdge = keyof typeof ALIGN_SHORTCUT_LETTERS;

/** The alignment a ⌥-letter press asks for. */
export function alignShortcutOf(event: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): AlignEdge | undefined {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  const letter = /^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : event.code.replace('Key', '');
  return (Object.keys(ALIGN_SHORTCUT_LETTERS) as AlignEdge[]).find((edge) => ALIGN_SHORTCUT_LETTERS[edge] === letter);
}

/** Layer moves: one step or all the way. */
export type LayerMove = 'front' | 'back' | 'forward' | 'backward';

/**
 * The layer move a key press asks for: `]`/`[` (single keys on) to front or
 * back; ⌘]/⌘[ one step; ⌘⌥] / ⌘⌥[ all the way. Elsewhere Ctrl stands for ⌘
 * and Ctrl+Shift goes all the way: by the typed `}`/`{` when the layout types
 * a symbol there, else by the key's place. On Apple platforms Ctrl alone is
 * not a layer key.
 */
export function layerOrderShortcutOf(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  keysOn: boolean,
  apple: boolean = isApplePlatform(),
): LayerMove | undefined {
  const bracket = event.key === ']' ? 1 : event.key === '[' ? -1 : 0;
  const toEnd = (direction: number): LayerMove | undefined => (direction === 0 ? undefined : direction === 1 ? 'front' : 'back');
  if (!event.metaKey && (!event.ctrlKey || event.altKey)) return keysOn && !(apple && event.ctrlKey) ? toEnd(bracket) : undefined;
  if (!event.metaKey && apple) return undefined;
  if (!event.metaKey && event.shiftKey && /^[^\p{L}\p{N}]$/u.test(event.key)) return toEnd(event.key === '}' ? 1 : event.key === '{' ? -1 : 0);
  const bracketCode = event.code === 'BracketRight' ? 1 : event.code === 'BracketLeft' ? -1 : 0;
  if (event.metaKey ? event.altKey && !event.shiftKey : event.shiftKey) return toEnd(bracketCode);
  return bracket === 0 || event.shiftKey || event.altKey ? undefined : bracket === 1 ? 'forward' : 'backward';
}

/** The zoom a Shift+digit press asks for (single keys on). */
export function zoomShortcutOf(event: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, keysOn: boolean): 'actual' | 'board' | 'selection' | undefined {
  if (!keysOn || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return undefined;
  return event.code === 'Digit0' ? 'actual' : event.code === 'Digit1' ? 'board' : event.code === 'Digit2' ? 'selection' : undefined;
}

/** Platform key labels (`@openartifactsai/editor-kit`). */
export { isApplePlatform, modKey } from '@openartifactsai/editor-kit';
