import { isPlainObject } from '../json.ts';
import { isFilmName } from '../names.ts';
import { FONT_SLOTS, type FontSlot } from './builtin.ts';

/** At most this many files are read from one slot's `files`. */
export const MAX_SLOT_FONT_FILES = 24;

/** A family name the film may give its own files: letters, digits and a few marks, never one of the stage's own. */
const OWN_FAMILY = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’&+-]{0,63}$/u;

/** One font file a slot lists: the asset's name, its style, and the weights it holds (low and high). */
export interface SlotFontFile {
  file: string;
  style: 'normal' | 'italic';
  holds: readonly [number, number];
}

/** A family the film supplies the files for, as one slot of `fonts` names it. */
export interface SlotFontFamily {
  family: string;
  files: SlotFontFile[];
  /** Entries of `files` that could not be read, or lay past the limit. */
  skipped: number;
}

const clampWeight = (value: number): number => Math.min(1000, Math.max(1, Math.round(value)));

/** The weights an entry says its file holds: a number, "bold", "300 800" for a variable file; 400 when it says none. */
function weightsOf(weight: unknown): readonly [number, number] | null {
  if (weight === undefined) return [400, 400];
  if (weight === 'bold') return [700, 700];
  if (typeof weight === 'number' && Number.isFinite(weight)) return [clampWeight(weight), clampWeight(weight)];
  if (typeof weight !== 'string') return null;
  const parts = weight.trim().split(/\s+/).map(Number);
  if (parts.length < 1 || parts.length > 2 || parts.some((part) => !Number.isFinite(part))) return null;
  const [a, b = a] = parts.map(clampWeight) as [number, number?];
  return a <= b ? [a, b] : [b, a];
}

function readFileEntry(entry: unknown): SlotFontFile | null {
  if (!isPlainObject(entry) || typeof entry.file !== 'string') return null;
  const file = entry.file.slice(entry.file.lastIndexOf('/') + 1);
  const holds = weightsOf(entry.weight);
  if (!isFilmName(file) || holds === null) return null;
  return { file, holds, style: entry.style === 'italic' || entry.style === 'oblique' ? 'italic' : 'normal' };
}

const isOwnFamily = (family: string): boolean => OWN_FAMILY.test(family) && !/^film /i.test(family);

/** Each slot of `fonts` (scenes.json) that names a family and lists that family's files. */
export function readSlotFontFiles(fonts: unknown): Partial<Record<FontSlot, SlotFontFamily>> {
  const out: Partial<Record<FontSlot, SlotFontFamily>> = {};
  if (!isPlainObject(fonts)) return out;
  for (const slot of FONT_SLOTS) {
    const value = fonts[slot];
    if (!isPlainObject(value) || typeof value.family !== 'string' || !Array.isArray(value.files) || !isOwnFamily(value.family)) continue;
    const files: SlotFontFile[] = [];
    let skipped = 0;
    value.files.forEach((entry: unknown, index: number) => {
      const file = index < MAX_SLOT_FONT_FILES ? readFileEntry(entry) : null;
      if (file === null) skipped += 1;
      else if (files.every((other) => other.file !== file.file)) files.push(file);
    });
    out[slot] = { family: value.family, files, skipped };
  }
  return out;
}

/**
 * The weight range each file is declared with, so that no weight in between is faked by the browser: the lightest
 * file reaches down to 1, the heaviest up to 1000, and a gap between two files is split at its middle. A file whose
 * weights another file already covers keeps its own. Keyed by file name; styles are ranged apart.
 */
export function slotFontWeights(files: readonly SlotFontFile[]): Map<string, string> {
  const ranges = new Map<string, string>();
  for (const style of ['normal', 'italic'] as const) {
    const list = files.filter((file) => file.style === style).sort((a, b) => a.holds[0] - b.holds[0] || a.holds[1] - b.holds[1]);
    let covered = 0;
    list.forEach((file, index) => {
      const [low, high] = file.holds;
      if (index > 0 && high <= covered) {
        ranges.set(file.file, `${low} ${high}`);
        return;
      }
      const from = index === 0 ? 1 : covered >= low ? low : Math.floor((covered + low) / 2) + 1;
      const later = list.slice(index + 1);
      const next = later.find((other) => other.holds[0] > high);
      const to = later.every((other) => other.holds[1] <= high) ? 1000 : next === undefined ? high : Math.floor((high + next.holds[0]) / 2);
      ranges.set(file.file, `${from} ${to}`);
      covered = Math.max(covered, high);
    });
  }
  return ranges;
}
