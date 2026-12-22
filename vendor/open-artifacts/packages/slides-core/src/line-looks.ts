/**
 * Per-line text formatting (`data-lines`), inter-line spacing (`data-space`),
 * multi-column text (`data-columns`), and tab stops (`data-tabs`).
 */

import { parseColor } from './css/color.ts';
import type { TextAlign } from './model.ts';

export interface TextTabStop {
  at: number;
  to?: 'r' | 'c' | 'd';
}

export interface TextColumns {
  count: number;
  gap: number;
}

export interface LineMarkerFont {
  size?: number;
  gap?: number;
  face?: string;
}

export interface LineLook {
  align?: TextAlign;
  shift?: number;
  end?: number;
  first?: number;
  line?: number;
  type?: string;
  color?: string;
  font?: LineMarkerFont;
  inside?: boolean;
  start?: number;
  step?: number;
  image?: string;
}

const VALID_ALIGNS = new Set<string>(['left', 'center', 'right', 'justify', 'start', 'end']);

function normalizeAlign(raw: string | undefined): TextAlign | undefined {
  if (!raw || !VALID_ALIGNS.has(raw)) return undefined;
  return raw as TextAlign;
}

function finiteNumber(raw: string | undefined, lo: number, hi: number): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < lo || n > hi) return undefined;
  return Math.round(n * 1000) / 1000;
}

/** Parses `data-space="24"` or `data-space="12 24 0"` (px above each line after the first). */
export function parseLineSpaces(raw: string | undefined): number[] | undefined {
  if (!raw) return undefined;
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 200) return undefined;
  const out: number[] = [];
  for (const token of tokens) {
    const n = finiteNumber(token, 0, 1000);
    if (n === undefined) return undefined;
    out.push(n);
  }
  return out;
}

export function serializeLineSpaces(spaces: readonly number[]): string {
  return spaces.map((n) => String(Math.round(n * 100) / 100)).join(' ');
}

/** Parses `data-columns="2 48"` (column count 2–8, gap 0–400 px). */
export function parseTextColumns(raw: string | undefined): TextColumns | undefined {
  if (!raw) return undefined;
  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 2) return undefined;
  const count = Number(parts[0]);
  const gap = Number(parts[1]);
  if (!Number.isInteger(count) || count < 2 || count > 8) return undefined;
  if (!Number.isFinite(gap) || gap < 0 || gap > 400) return undefined;
  return { count, gap: Math.round(gap * 100) / 100 };
}

export function serializeTextColumns(columns: TextColumns): string {
  return `${columns.count} ${Math.round(columns.gap * 100) / 100}`;
}

/** Parses `data-tabs="300 r1200 c600 d900"` into sorted tab stop definitions. */
export function parseTextTabs(raw: string | undefined): TextTabStop[] | undefined {
  if (!raw) return undefined;
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 32) return undefined;
  const stops: TextTabStop[] = [];
  for (const token of tokens) {
    const m = /^([rcd])?(\d{1,5}(?:\.\d{1,2})?)$/i.exec(token);
    if (!m) return undefined;
    const at = Number(m[2]);
    if (!Number.isFinite(at) || at <= 0 || at > 10000) return undefined;
    const kind = m[1]?.toLowerCase() as 'r' | 'c' | 'd' | undefined;
    stops.push(kind ? { at, to: kind } : { at });
  }
  return stops;
}

export function serializeTextTabs(stops: readonly TextTabStop[]): string {
  return stops.map((s) => `${s.to ?? ''}${Math.round(s.at * 100) / 100}`).join(' ');
}

function parseSingleLineLook(chunk: string): LineLook | null {
  const declarations = chunk
    .split(';')
    .map((segment) => {
      const idx = segment.indexOf(':');
      if (idx <= 0) return null;
      return [segment.slice(0, idx).trim().toLowerCase(), segment.slice(idx + 1).trim()] as const;
    })
    .filter((pair): pair is readonly [string, string] => Boolean(pair && pair[1]));
  if (declarations.length === 0) return null;
  const look: LineLook = {};
  for (const [key, val] of declarations) {
    switch (key) {
      case 'align': {
        const a = normalizeAlign(val.toLowerCase());
        if (a) look.align = a;
        break;
      }
      case 'shift': {
        const n = finiteNumber(val, -1920, 1920);
        if (n !== undefined) look.shift = n;
        break;
      }
      case 'end': {
        const n = finiteNumber(val, -1920, 1920);
        if (n !== undefined) look.end = n;
        break;
      }
      case 'first': {
        const n = finiteNumber(val, -1920, 1920);
        if (n !== undefined) look.first = n;
        break;
      }
      case 'line': {
        const n = finiteNumber(val, 0.5, 4);
        if (n !== undefined) look.line = n;
        break;
      }
      case 'type':
        look.type = val.slice(0, 64);
        break;
      case 'color': {
        const c = parseColor(val);
        if (c) look.color = c;
        break;
      }
      case 'inside':
        if (val === 'true' || val === 'false') look.inside = val === 'true';
        break;
      case 'start': {
        const n = finiteNumber(val, 0, 9999);
        if (n !== undefined && Number.isInteger(n)) look.start = n;
        break;
      }
      case 'step': {
        const n = finiteNumber(val, 0, 50);
        if (n !== undefined && Number.isInteger(n)) look.step = n;
        break;
      }
      case 'image':
        if (/^(?:\/_blob\/[0-9a-f]{32}|project\/ds\/[^\s"<>]+)$/.test(val)) look.image = val;
        break;
      case 'font': {
        const parts = val.split(',');
        const font: LineMarkerFont = {};
        for (const p of parts) {
          const [k, v] = p.split('=').map((s) => s.trim());
          if (k === 'size') {
            const n = finiteNumber(v, 0.2, 5);
            if (n !== undefined) font.size = n;
          } else if (k === 'gap') {
            const n = finiteNumber(v, 0, 5);
            if (n !== undefined) font.gap = n;
          } else if (k === 'face' && v) {
            font.face = v.slice(0, 80);
          }
        }
        if (Object.keys(font).length > 0) look.font = font;
        break;
      }
    }
  }
  return Object.keys(look).length > 0 ? look : null;
}

/** Parses `data-lines="align:center | | shift:40; start:6"` into per-line override entries. */
export function parseLineLooks(raw: string | undefined): Array<LineLook | null> | undefined {
  if (!raw) return undefined;
  const entries = raw.split('|').slice(0, 500).map(parseSingleLineLook);
  return entries.some((e) => e !== null) ? entries : undefined;
}

function serializeSingleLineLook(look: LineLook | null): string {
  if (!look) return '';
  const parts: string[] = [];
  if (look.align !== undefined) parts.push(`align:${look.align}`);
  if (look.shift !== undefined) parts.push(`shift:${look.shift}`);
  if (look.end !== undefined) parts.push(`end:${look.end}`);
  if (look.first !== undefined) parts.push(`first:${look.first}`);
  if (look.line !== undefined) parts.push(`line:${look.line}`);
  if (look.type !== undefined) parts.push(`type:${look.type}`);
  if (look.color !== undefined) parts.push(`color:${look.color}`);
  if (look.font !== undefined) {
    const f: string[] = [];
    if (look.font.size !== undefined) f.push(`size=${look.font.size}`);
    if (look.font.gap !== undefined) f.push(`gap=${look.font.gap}`);
    if (look.font.face !== undefined) f.push(`face=${look.font.face}`);
    if (f.length > 0) parts.push(`font:${f.join(',')}`);
  }
  if (look.inside !== undefined) parts.push(`inside:${look.inside}`);
  if (look.start !== undefined) parts.push(`start:${look.start}`);
  if (look.step !== undefined) parts.push(`step:${look.step}`);
  if (look.image !== undefined) parts.push(`image:${look.image}`);
  return parts.join('; ');
}

export function serializeLineLooks(looks: readonly (LineLook | null)[]): string {
  let last = looks.length - 1;
  while (last >= 0 && looks[last] === null) last--;
  if (last < 0) return '';
  return looks.slice(0, last + 1).map(serializeSingleLineLook).join(' | ');
}

/** Updates a line-look array when lines are inserted, removed, or split during editing. */
export function remapLineLooks(
  previous: readonly (LineLook | null)[] | undefined,
  beforeCount: number,
  afterCount: number,
  atLine: number,
): Array<LineLook | null> | undefined {
  if (!previous || previous.length === 0) return undefined;
  const out = [...previous];
  while (out.length < beforeCount) out.push(null);
  const delta = afterCount - beforeCount;
  if (delta > 0) {
    const template = out[Math.min(atLine, out.length - 1)] ?? null;
    const inserted: Array<LineLook | null> = Array.from({ length: delta }, () =>
      template ? { ...template } : null,
    );
    out.splice(Math.min(atLine + 1, out.length), 0, ...inserted);
  } else if (delta < 0) {
    out.splice(Math.min(atLine + 1, out.length), Math.min(-delta, Math.max(0, out.length - atLine - 1)));
  }
  return out.some((item) => item !== null) ? out.slice(0, afterCount) : undefined;
}

export function formatLineSpaces(spaces: readonly number[] | undefined): string | undefined {
  if (!spaces || spaces.length === 0) return undefined;
  return serializeLineSpaces(spaces);
}

export function formatLineLooks(looks: readonly (LineLook | null)[] | undefined): string | undefined {
  if (!looks || looks.length === 0) return undefined;
  const text = serializeLineLooks(looks);
  return text || undefined;
}

export function formatTextColumns(columns: TextColumns | undefined): string | undefined {
  return columns ? serializeTextColumns(columns) : undefined;
}

export function formatTextTabs(stops: readonly TextTabStop[] | undefined): string | undefined {
  if (!stops || stops.length === 0) return undefined;
  return serializeTextTabs(stops);
}
