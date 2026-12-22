import { type DocState, walk } from '@openartifactsai/docs-core';

export type VisualPart =
  | { text: string }
  | { anchor: string }
  | { source: string; row: number; column: string };

type Json = Record<string, unknown>;
export const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

/** The width that lays a widget across the whole page, into both margins as far as they reach (`data-size="wide"`). */
export const WIDE_WIDGET = 1200;

/** Whether a widget's width lays it across the whole page. */
export const isWide = (width: unknown): boolean => width === WIDE_WIDGET;

export function visualId(ref: unknown): string | null {
  return typeof ref === 'string' ? /^node\/([a-zA-Z0-9_-]{1,64})$/.exec(ref)?.[1] ?? null : null;
}

export function visualPart(value: unknown): VisualPart | undefined {
  if (!record(value)) return;
  const slug = (name: unknown): name is string => typeof name === 'string' && /^[\w-]{1,64}$/.test(name);
  if (slug(value.text)) return { text: value.text };
  if (slug(value.anchor)) return { anchor: value.anchor };
  const { source, row, column } = value;
  if (typeof source === 'string' && source.length <= 128 && typeof column === 'string' && column.length <= 256 && typeof row === 'number' && Number.isSafeInteger(row) && row >= 0)
    return { source, row, column };
}

export function visualPartName(part: VisualPart, visual: unknown): string {
  if ('text' in part) return part.text;
  if ('anchor' in part) return part.anchor;
  const source = record(visual) && record(visual.sources) ? visual.sources[part.source] : null;
  const row = record(source) && Array.isArray(source.data) ? source.data[part.row] : null;
  const value = record(row) && Object.hasOwn(row, part.column) ? row[part.column] : null;
  const address = `${part.source} · Row ${part.row + 1} · ${part.column}`;
  return typeof value === 'string' || typeof value === 'number' ? `${address} · ${value}` : address;
}

export function proposedVisuals(doc: DocState, ids: readonly string[]): string[] {
  const selected = new Set(ids);
  const visuals = new Set<string>();
  for (const { block } of walk(doc.blocks)) {
    if (block.type !== 'embed' || block.suggest?.op !== 'ins' || !selected.has(block.suggest.id)) continue;
    const id = visualId(block.attrs?.ref);
    if (id) visuals.add(id);
  }
  return [...visuals];
}

/** Review shows invisible and directional characters explicitly, but preserves line breaks. */
export function visibleSource(text: string): string {
  return text.replace(/[\p{Cf}\p{Cc}\p{Zl}\p{Zp}\u00a0\u034f\ufe00-\ufe0f]/gu, ch =>
    ch === '\n' ? ch : `⟦U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟧`,
  );
}

export interface Publication {
  id: string;
  pub: number;
  code?: string;
  visual?: unknown;
  drawing?: { svg: string; title: string };
  pending: boolean;
  description?: string;
}

export function publication(id: string, answer: Json): Publication {
  if (answer.id !== id || typeof answer.pub !== 'number' || !Number.isSafeInteger(answer.pub) || answer.pub < 0) throw new Error('Unknown widget.');
  const { code, visual, drawing, description } = answer;
  return {
    id,
    pub: answer.pub,
    pending: answer.pending === true,
    ...(typeof code === 'string' ? { code } : {}),
    ...(record(visual) ? { visual } : {}),
    ...(typeof description === 'string' ? { description } : {}),
    ...(record(drawing) && typeof drawing.svg === 'string' && typeof drawing.title === 'string' ? { drawing: { svg: drawing.svg, title: drawing.title } } : {}),
  };
}
