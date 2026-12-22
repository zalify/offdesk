/** An artboard file as the Theme tab reads it: its markup's span, its color props, its page-level sheets. */

import { parseDcDocument } from '@openartifactsai/dc';
import { analyze, AnalysisLimit, type Analysis } from './analyze.ts';
import { ScanLimit } from './scan.ts';

const PAGE_START = '/*ask:page*/';
const PAGE_END = '/*ask:page-end*/';

/** Sheets between page-style markers inside the markup. */
function pageRanges(source: string, span: readonly [number, number]): [number, number][] {
  const out: [number, number][] = [];
  let from = source.indexOf(PAGE_START, span[0]);
  while (from >= 0 && from < span[1]) {
    const end = source.indexOf(PAGE_END, from);
    if (end < 0 || end > span[1]) break;
    out.push([from, end + PAGE_END.length]);
    from = source.indexOf(PAGE_START, end);
  }
  return out;
}

export interface BoardSource {
  source: string;
  span: readonly [number, number];
  template: string;
  holes: Record<string, string>;
}

export function boardSource(source: string): BoardSource | null {
  const doc = parseDcDocument(source);
  if (!doc.template) return null;
  const holes: Record<string, string> = {};
  for (const [name, spec] of Object.entries(doc.props ?? {})) {
    if (spec && typeof spec === 'object' && 'editor' in spec && spec.editor === 'color' && typeof spec.default === 'string') holes[name] = spec.default;
  }
  return { source, span: [doc.template.start, doc.template.end], template: doc.template.text, holes };
}

/** The analysis of an artboard file, or null when it can't be read. */
export function analyzeBoard(board: BoardSource): Analysis | null {
  try {
    return analyze(board.source, { span: board.span, holes: board.holes, bare: pageRanges(board.source, board.span) });
  } catch (error) {
    if (error instanceof ScanLimit || error instanceof AnalysisLimit) return null;
    throw error;
  }
}
