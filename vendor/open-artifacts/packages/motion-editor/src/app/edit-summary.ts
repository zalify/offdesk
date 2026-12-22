import { uiText } from '../i18n/labels.ts';
import type { FilmDocuments } from '../host/live-film.ts';

export type EditKind =
  | 'retype'
  | 'restyle'
  | 'recolor'
  | 'reface'
  | 'recut'
  | 'rename'
  | 'reorder'
  | 'trim'
  | 'split'
  | 'delete'
  | 'duplicate'
  | 'add'
  | 'change'
  | 'agent-done'
  | 'export-open'
  | 'undo'
  | 'redo'
  | 'linger'
  | 'replay';
export interface EditSummary {
  kind: EditKind;
  scene?: string;
  t?: number;
  what?: string;
  from?: string;
  to?: string;
}
type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
export const shortText = (v: string) => [...v.replace(/\s+/gu, ' ').trim()].slice(0, 80).join('');
function rows(doc: unknown, key: string): Row[] {
  if (!object(doc) || typeof doc.text !== 'string') return [];
  try {
    const data: unknown = JSON.parse(doc.text);
    if (!object(data)) return [];
    if (key === 'slots')
      return Object.entries(data)
        .filter(([slot, entry]) => /^(sans|serif|mono|display)$/.test(slot) && object(entry))
        .map(([slot, entry]) => ({ slot, entry }));
    const values = data[key];
    if (object(values)) return key === 'clips' ? Object.values(values).filter(object) : [values];
    return Array.isArray(values) ? values.filter(object) : [];
  } catch {
    return [];
  }
}
const categories: ReadonlyArray<[string, string, EditKind, string]> = [
  ['retyped', 'lines', 'retype', 'text'],
  ['refaced', 'slots', 'reface', 'font'],
  ['recolored', 'colors', 'recolor', 'color'],
  ['retouched', 'layers', 'restyle', 'layer'],
  ['retouched', 'copies', 'duplicate', 'layer'],
  ['tuned', 'values', 'change', 'control'],
  ['hand-titles', 'titles', 'retype', 'title'],
  ['laid', 'items', 'change', 'object'],
  ['laid', 'mutes', 'change', 'audio'],
  ['laid', 'music', 'change', 'music'],
  ['laid', 'effects', 'change', uiText('sound effect')],
  ['recut', 'scenes', 'recut', 'scene'],
  ['scenes', 'scenes', 'change', 'scene'],
  ['clip-music', 'clips', 'change', uiText('clip audio')],
];
const labels: Record<string, EditKind> = {
  name: 'rename',
  place: 'reorder',
  trim: 'trim',
  split: 'split',
  dur: 'recut',
  enter: 'recut',
  gone: 'delete',
  text: 'retype',
};
function rowKey(row: Row, i: number) {
  return text(row.scene) + '/' + (text(row.id) || text(row.was) || text(row.slot) || text(row.key) || String(i));
}
const asMap = (items: Row[]) => new Map(items.map((row, i) => [rowKey(row, i), row]));
const pair = (value: unknown) => (object(value) ? text(value.v) : text(value));

/** Describe changed editor records. Raw scripts and file references never become suggestions. */
export function summarizeEdits(before: FilmDocuments, after: FilmDocuments): EditSummary[] {
  const result: EditSummary[] = [];
  for (const [name, field, kind, what] of categories) {
    const path = 'modules/' + name + '.json',
      left = before.get(path),
      right = after.get(path);
    if (left === right || (left && right && left.text === right.text)) continue;
    const previous = asMap(rows(left, field)),
      next = asMap(rows(right, field));
    if (
      name === 'scenes' &&
      previous.size === next.size &&
      [...next.keys()].every((k) => previous.has(k)) &&
      [...previous.keys()].some((k, i) => k !== [...next.keys()][i])
    )
      result.push({ kind: 'reorder', what: 'scenes' });
    for (const key of new Set([...previous.keys(), ...next.keys()])) {
      const a = previous.get(key),
        b = next.get(key),
        row = b ?? a;
      if (!row || JSON.stringify(a) === JSON.stringify(b)) continue;
      const scene = text(row.scene) || (what === 'scene' ? text(row.id) : what === 'layer' ? text(row.id).split(':')[0] : '');
      const label = shortText(text(row.label) || text(row.kind) || text(row.slot) || what);
      const property = Object.keys(row).find((k) => Object.hasOwn(labels, k) && JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]));
      const edit: EditSummary = { kind, what: label, ...(scene ? { scene: shortText(scene) } : {}) };
      if ((name === 'scenes' || name === 'laid' || name === 'hand-titles') && (!a || !b)) {
        edit.kind = !b ? 'delete' : /-c[a-z0-9]{3}$/.test(text(b.id)) ? 'duplicate' : 'add';
      } else if (property) {
        edit.kind = labels[property] ?? kind;
        if (what === 'scene')
          edit.what = ({ dur: 'length', place: 'order', enter: 'transition' } as Record<string, string>)[property] ?? property;
      }
      const value = property ?? (what === 'title' ? 'text' : 'v');
      const was = shortText(pair(a?.[value]) || text(row.was));
      const to = shortText(pair(b?.[value]));
      if (was) edit.from = was;
      if (to) edit.to = to;
      result.push(edit);
    }
  }
  return result.slice(-6);
}

export interface Run {
  at: number;
  from: number;
  to: number;
}
export function repeats(history: Run[], run: Run): boolean {
  if (run.to - run.from < 0.5) return false;
  history.push(run);
  while (history.length > 12 || (history[0] && run.at - history[0].at > 120000)) history.shift();
  if (history.filter((r) => Math.abs(r.from - run.from) < 0.5 && Math.abs(r.to - run.to) < 0.5).length < 3) return false;
  history.length = 0;
  return true;
}
