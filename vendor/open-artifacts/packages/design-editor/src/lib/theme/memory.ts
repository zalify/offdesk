/**
 * What an artboard remembers of the looks it had, in a `<!--dc-theme …-->`
 * comment at the end of its markup: the latest look and the one before it,
 * each with its slots' colors and text.
 */

import { splitHex } from './color.ts';
import { isLookId, isPlainFamily, isSlotName } from './names.ts';
import { COLOR_ROLES, TYPE_ROLES, type LookRecord, type PlanFamily, type TextValue } from './look.ts';

export const THEME_COMMENT_PREFIX = '<!--dc-theme ';
export const MAX_COMMENT = 16000;
const MAX_RECORDS = 2;
const MAX_ENTRIES = 128;
export const MIN_LETTER_SPACING = -24;
export const MAX_LETTER_SPACING = 32;
const TRANSFORMS = ['uppercase', 'lowercase', 'capitalize'];

const STATUS_SLOTS = new Set(
  ['good', 'warn', 'bad', 'info'].flatMap((meaning) => ['', '-soft', '-text', '-on'].map((part) => `status-${meaning}${part}`)),
);

const isOwnSlot = (id: string): boolean => /^own(-\d+)?$/.test(id);

export function isMemoryColorSlot(id: string): boolean {
  if (id.startsWith('page-')) {
    const rest = id.slice(5);
    return isSlotName(id) && !rest.startsWith('page-') && /inverse/.test(rest.replace(/-alt\d*$/, '').replace(/-\d+$/, '')) && isMemoryColorSlot(rest);
  }
  const base = id.replace(/-alt\d*$/, '').replace(/-\d+$/, '');
  return isSlotName(id) && ((base === 'own' && !isOwnSlot(id)) || (COLOR_ROLES as readonly string[]).includes(base) || STATUS_SLOTS.has(base));
}

export const isMemoryTextSlot = (id: string): boolean => isSlotName(id) && (TYPE_ROLES as readonly string[]).includes(id.replace(/-\d+$/, ''));

function encodeText(look: TextValue, fonts: string[]): string {
  const family = look.family;
  const font = family === undefined ? '' : `${isPlainFamily(family.name) ? family.name : ''}/${family.generic}${family.backup !== undefined && isPlainFamily(family.backup) ? '/' + family.backup : ''}`;
  if (font !== '' && !fonts.includes(font)) fonts.push(font);
  const fields: (number | string)[] = [look.fontSize, look.fontWeight, look.lineHeight, fonts.indexOf(font), look.letterSpacing, look.textTransform ?? '', look.italic ? 1 : 0];
  while (fields.length > 4 && (fields[fields.length - 1] === 0 || fields[fields.length - 1] === '')) fields.pop();
  return fields.join(',');
}

interface StoredRecord {
  look: string;
  colors: string;
  fonts: string;
  text: string;
  faces?: Record<string, PlanFamily>;
}

function encode(records: readonly LookRecord[]): StoredRecord[] {
  return records.map((record) => {
    const fonts: string[] = [];
    const text = Object.entries(record.text)
      .slice(0, MAX_ENTRIES)
      .map(([id, look]) => `${id}:${encodeText(look, fonts)}`)
      .join(' ');
    return {
      look: record.look,
      colors: Object.entries(record.colors)
        .slice(0, MAX_ENTRIES)
        .map(([id, hex]) => `${id}:${hex}`)
        .join(' '),
      fonts: fonts.join(','),
      text,
      ...(record.faces !== undefined ? { faces: record.faces } : {}),
    };
  });
}

/** The comment remembering these records, or undefined when it would be too long. */
export function printThemeComment(records: readonly LookRecord[]): string | undefined {
  const json = JSON.stringify(encode(records)).replace(/-(?=-)/g, '\\u002d').replace(/>/g, '\\u003e');
  const text = `${THEME_COMMENT_PREFIX}${json}-->`;
  return text.length <= MAX_COMMENT ? text : undefined;
}

/** `template` with the comment for these records after its last non-space character. */
export function appendThemeComment(template: string, records: readonly LookRecord[]): string {
  const comment = printThemeComment(records);
  if (comment === undefined) return template;
  let end = template.length;
  while (end > 0 && /\s/.test(template[end - 1]!)) end--;
  return `${template.slice(0, end)}\n${comment}${template.slice(end)}`;
}

const pairs = (text: unknown, valid: (id: string) => boolean): [string, string][] =>
  (typeof text === 'string' ? text.split(' ', MAX_ENTRIES * 2) : [])
    .map((pair): [string, string] => [pair.slice(0, pair.indexOf(':')), pair.slice(pair.indexOf(':') + 1)])
    .filter(([id]) => valid(id))
    .slice(0, MAX_ENTRIES);

function decodeText(text: string, fonts: readonly string[]): TextValue | undefined {
  const parts = text.split(',');
  const num = (i: number): number => Number(parts[i]);
  const [size, weight, lh, index] = [num(0), num(1), num(2), num(3)];
  const ls = parts[4] === undefined ? 0 : num(4);
  const transform = parts[5] ?? '';
  const italic = parts[6] === undefined ? undefined : num(6);
  const within = (n: number, low: number, high: number): boolean => Number.isFinite(n) && n >= low && n <= high;
  if (!within(size, 8, 400) || !within(weight, 100, 900) || !within(lh, 0.5, 4) || !within(ls, MIN_LETTER_SPACING, MAX_LETTER_SPACING)) return undefined;
  const [name, generic, backup] = fonts[index]?.split('/') ?? [];
  if (name !== undefined && name !== '' && !isPlainFamily(name)) return undefined;
  const family: PlanFamily | undefined =
    name !== undefined && (generic === 'sans' || generic === 'serif' || generic === 'mono')
      ? { name, generic, ...(backup !== undefined && isPlainFamily(backup) ? { backup } : {}) }
      : undefined;
  return {
    ...(family !== undefined ? { family } : {}),
    fontSize: size,
    fontWeight: weight,
    italic: italic === 1,
    lineHeight: lh,
    letterSpacing: ls,
    ...(TRANSFORMS.includes(transform) ? { textTransform: transform } : {}),
  };
}

/** The records a theme comment holds, or undefined when it holds none. */
export function parseThemeComment(comment: string): LookRecord[] | undefined {
  if (!comment.startsWith(THEME_COMMENT_PREFIX) || !comment.endsWith('-->') || comment.length > MAX_COMMENT) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(comment.slice(THEME_COMMENT_PREFIX.length, -3));
  } catch {
    return undefined;
  }
  if (!Array.isArray(data)) return undefined;
  const out: LookRecord[] = [];
  for (const item of data.slice(0, MAX_RECORDS)) {
    const record = (typeof item === 'object' && item !== null ? item : {}) as Partial<Record<keyof StoredRecord, unknown>>;
    if (typeof record.look !== 'string' || !isLookId(record.look)) break;
    const fonts = typeof record.fonts === 'string' ? record.fonts.split(',', 64) : [];
    const colors = Object.fromEntries(pairs(record.colors, isMemoryColorSlot).filter(([, hex]) => splitHex(hex) !== undefined && hex === hex.toLowerCase()));
    const text = Object.fromEntries(
      pairs(record.text, isMemoryTextSlot).flatMap(([id, value]): [string, TextValue][] => {
        const look = decodeText(value, fonts);
        return look ? [[id, look]] : [];
      }),
    );
    out.push({ look: record.look, colors, text });
  }
  return out.length ? out : undefined;
}
