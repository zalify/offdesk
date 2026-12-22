/** The Theme tab's color rows: the slots of every artboard in reach, merged by role and color. */

import { uiText } from '../../i18n/locale.ts';
import { COLOR_ROLES, type ColorRole } from './look.ts';
import type { ReadingColor, ReadStyle } from './read.ts';

export interface ColorRow {
  /** Role and color: the same on every artboard. */
  key: string;
  /** Stable across an edit: the key the row had before its color changed. */
  id: string;
  role: ColorRole;
  value: string;
  token?: string;
  uses: number;
  boards: number;
  /** Its place among rows of the same role, from 1. */
  nth: number;
  slot: string;
}

export const MAX_ROLE_ROWS = 16;
export const MAX_OTHER_ROWS = 4;

/** The colors of a reading that get a row: used, not a legibility alternate, not a mix of two others. */
export const listedColors = (colors: readonly ReadingColor[]): ReadingColor[] =>
  colors.filter((color) => color.count > 0 && !/-alt\d*$/.test(color.id) && !(color.mix !== undefined && color.id !== color.role));

export const rowKey = (color: { role: string; value: string }): string => `${color.role} ${color.value}`;

/** Rows for these readings; `aliases` keeps a row's id after its color was edited. */
export function buildRows(readings: readonly { file: string; style: ReadStyle }[], aliases: ReadonlyMap<string, string> = new Map()): { rows: ColorRow[]; more: number } {
  interface Acc {
    key: string;
    role: ColorRole;
    value: string;
    token?: string;
    uses: number;
    files: Set<string>;
    slots: Set<string>;
  }
  const byKey = new Map<string, Acc>();
  for (const reading of readings)
    for (const color of listedColors(reading.style.colors)) {
      const key = rowKey(color);
      const acc = byKey.get(key) ?? { key, role: color.role, value: color.value, uses: 0, files: new Set<string>(), slots: new Set<string>() };
      if (color.token !== undefined && acc.token === undefined) acc.token = color.token;
      acc.uses += color.count;
      acc.files.add(reading.file);
      acc.slots.add(color.id);
      byKey.set(key, acc);
    }
  const ranked = [...byKey.values()].sort((a, b) => b.files.size - a.files.size || b.uses - a.uses);
  // The most used colors of each kind, then grouped by role.
  const room = { other: MAX_OTHER_ROWS, role: MAX_ROLE_ROWS };
  const kept = ranked
    .filter((acc) => {
      const kind = acc.role === 'other' ? 'other' : 'role';
      room[kind] -= 1;
      return room[kind] >= 0;
    })
    .sort((a, b) => COLOR_ROLES.indexOf(a.role) - COLOR_ROLES.indexOf(b.role));
  const nth = new Map<string, number>();
  const ids = new Set<string>();
  const rows = kept.map((acc): ColorRow => {
    nth.set(acc.role, (nth.get(acc.role) ?? 0) + 1);
    const alias = aliases.get(acc.key);
    const id = alias !== undefined && !byKey.has(alias) && !ids.has(alias) ? alias : acc.key;
    ids.add(id);
    return {
      key: acc.key,
      role: acc.role,
      value: acc.value,
      ...(acc.token !== undefined ? { token: acc.token } : {}),
      uses: acc.uses,
      boards: acc.files.size,
      id,
      nth: nth.get(acc.role)!,
      slot: [...acc.slots][0]!,
    };
  });
  return { rows, more: ranked.length - kept.length };
}

const ROLE_LABELS: Record<ColorRole, string> = {
  background: uiText('Background'),
  text: uiText('Text'),
  muted: uiText('Muted text'),
  accent: uiText('Accent'),
  inverse: uiText('Background'),
  'on-inverse': uiText('Text'),
  'on-inverse-muted': uiText('Muted text'),
  'inverse-accent': uiText('Accent'),
  surface: uiText('Surface'),
  border: uiText('Lines'),
  'accent-soft': uiText('Accent tint'),
  'on-accent': uiText('On accent'),
  status: uiText('Status'),
  other: uiText('Other'),
};

const STATUS_LABELS: Record<string, { base: string; soft: string; text: string; on: string }> = {
  good: { base: uiText('Success'), soft: uiText('Success tint'), text: uiText('Success text'), on: uiText('Success, text on it') },
  warn: { base: uiText('Warning'), soft: uiText('Warning tint'), text: uiText('Warning text'), on: uiText('Warning, text on it') },
  bad: { base: uiText('Error'), soft: uiText('Error tint'), text: uiText('Error text'), on: uiText('Error, text on it') },
  info: { base: uiText('Info'), soft: uiText('Info tint'), text: uiText('Info text'), on: uiText('Info, text on it') },
};

/** The name of a role, or of a status slot by what it means. */
export function slotLabel(role: ColorRole, slot: string): string {
  const word = (text: string): string | undefined => /^[a-z]+/.exec(text)?.[0];
  const meaning = slot.startsWith('status-') ? word(slot.slice(7)) : undefined;
  if (meaning === undefined) return ROLE_LABELS[role];
  const labels = Object.hasOwn(STATUS_LABELS, meaning) ? STATUS_LABELS[meaning] : undefined;
  if (labels === undefined) return ROLE_LABELS.status;
  const rest = slot.slice(7 + meaning.length);
  const part = rest.startsWith('-') ? word(rest.slice(1)) : undefined;
  return part === 'soft' || part === 'text' || part === 'on' ? labels[part] : labels.base;
}

export function rowLabel(row: Pick<ColorRow, 'role' | 'slot' | 'nth'>): string {
  const name = slotLabel(row.role, row.slot);
  return row.nth > 1 && !/^status-[a-z]/.test(row.slot) ? `${name} ${row.nth}` : name;
}

/** Rows for the inverse sections of a page: dark bands on a light page, or the other way round. */
export const isContrastRow = (row: { role: string }): boolean => row.role.includes('inverse');

const CONTRAST_LABELS: Partial<Record<ColorRole, string>> = {
  inverse: uiText('Contrast areas, background'),
  'on-inverse': uiText('Contrast areas, text'),
  'on-inverse-muted': uiText('Contrast areas, muted text'),
  'inverse-accent': uiText('Contrast areas, accent'),
};

/** The row's full name, as its swatch button and announcements say it. */
export function rowTitle(row: Pick<ColorRow, 'role' | 'slot' | 'nth'>): string {
  if (!isContrastRow(row)) return rowLabel(row);
  const label = CONTRAST_LABELS[row.role]!;
  return row.nth > 1 ? `${label} ${row.nth}` : label;
}
