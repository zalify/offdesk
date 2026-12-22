/**
 * Lining selected things up with each other: the six actions, their ⌥-letter shortcuts, and the offsets that put each
 * box on the edge or centre line of the box around them all.
 */

export type AlignAction = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

export interface AlignInfo {
  action: AlignAction;
  /** The button's name. */
  label: string;
  /** What is announced once it is done. */
  done: string;
  /** The letter pressed with ⌥ / Alt. */
  letter: string;
  axis: 'x' | 'y';
}

export const ALIGN_ACTIONS: readonly AlignInfo[] = [
  { action: 'left', label: 'Align left', done: 'Aligned left', letter: 'a', axis: 'x' },
  { action: 'hcenter', label: 'Align horizontal centers', done: 'Aligned horizontal centers', letter: 'h', axis: 'x' },
  { action: 'right', label: 'Align right', done: 'Aligned right', letter: 'd', axis: 'x' },
  { action: 'top', label: 'Align top', done: 'Aligned top', letter: 'w', axis: 'y' },
  { action: 'vcenter', label: 'Align vertical centers', done: 'Aligned vertical centers', letter: 'v', axis: 'y' },
  { action: 'bottom', label: 'Align bottom', done: 'Aligned bottom', letter: 's', axis: 'y' },
];

export const alignInfo = (action: AlignAction): AlignInfo => ALIGN_ACTIONS.find((info) => info.action === action)!;

/** The shortcut shown in a button's tooltip, such as `⌥A`. */
export const alignShortcut = (action: AlignAction): string => `⌥${alignInfo(action).letter.toUpperCase()}`;

/**
 * The action an ⌥-letter press asks for: Alt alone (no ⌘, Ctrl or Shift),
 * the letter read from `key` when it is a–z, otherwise from the physical
 * key (`code`), so other keyboard layouts (and ⌥ turning A into å) work.
 */
export function alignActionOfKey(press: { key: string; code: string; alt: boolean; ctrl: boolean; meta: boolean; shift: boolean }): AlignAction | null {
  if (!press.alt || press.ctrl || press.meta || press.shift) return null;
  const letter = /^[a-z]$/i.test(press.key) ? press.key.toLowerCase() : /^Key[A-Z]$/.test(press.code) ? press.code.slice(3).toLowerCase() : null;
  return ALIGN_ACTIONS.find((info) => info.letter === letter)?.action ?? null;
}

export interface AlignBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const tenth = (value: number): number => {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? 0 : rounded;
};

/** How far each box moves (rounded to 0.1px) to line up on `action` with the box around them all. */
export function alignOffsets(boxes: readonly AlignBox[], action: AlignAction): { dx: number; dy: number }[] {
  if (!boxes.length) return [];
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  const right = Math.max(...boxes.map((b) => b.left + b.width));
  const bottom = Math.max(...boxes.map((b) => b.top + b.height));
  return boxes.map((b) => {
    switch (action) {
      case 'left':
        return { dx: tenth(left - b.left), dy: 0 };
      case 'hcenter':
        return { dx: tenth((left + right) / 2 - (b.left + b.width / 2)), dy: 0 };
      case 'right':
        return { dx: tenth(right - (b.left + b.width)), dy: 0 };
      case 'top':
        return { dx: 0, dy: tenth(top - b.top) };
      case 'vcenter':
        return { dx: 0, dy: tenth((top + bottom) / 2 - (b.top + b.height / 2)) };
      case 'bottom':
        return { dx: 0, dy: tenth(bottom - (b.top + b.height)) };
    }
  });
}

/** True when nothing would move. */
export const isAligned = (offsets: readonly { dx: number; dy: number }[]): boolean => offsets.every((o) => o.dx === 0 && o.dy === 0);
