import { attributeValue, elementPath, holeRanges, type HtmlElement, type HtmlNode, type PropsSpec, type TemplateModel } from '@openartifactsai/dc';
import { lockMark } from './locks.ts';
import { continuesLine, spaceMode, WordLine, type SpaceMode } from './find-text.ts';
import type { Address } from './ops.ts';

/** A board may render a given layer several times, or skip it altogether. */
export interface DisplayRun {
  tid: number;
  instance: number;
  ordinal: number;
  spacing?: SpaceMode;
  value: string;
}

export interface BoardWords {
  props?: PropsSpec | null;
  overrides?: Record<string, unknown>;
  rendered?: DisplayRun[][];
}

export interface TextOrigin {
  target: Address;
  child: number;
  instance: number;
  before: string;
  writable: boolean;
  field?: string;
}

const hiddenTags = new Set(['script', 'style', 'template', 'noscript', 'helmet', 'defs', 'title', 'desc', 'metadata', 'symbol', 'textarea', 'iframe']);

/** A bulk text edit must not reach through a lock on a containing layer. */
export function blockedText(element: HtmlElement): boolean {
  for (let node: HtmlElement | null = element; node; node = node.parent) {
    if (lockMark(node) === 'locked' || attributeValue(node, 'sc-text') !== undefined) return true;
  }
  return false;
}

/** Changing a shared prop changes its locked uses too, even in an attribute. */
export function protectedFields(model: TemplateModel): Set<string> {
  const out = new Set<string>();
  for (const node of model.elements) {
    if (lockMark(node) !== 'locked') continue;
    for (const { hole } of holeRanges(model.text.slice(node.start, node.end))) {
      if (hole.kind === 'path') out.add(hole.segments[0]!);
      if (hole.kind === 'condition') {
        for (const key of hole.raw.match(/[a-z_$][\w$]*/gi) ?? []) out.add(key);
      }
    }
  }
  return out;
}

export function textField(props: PropsSpec | null | undefined, name: string): string | undefined {
  const field = props && Object.hasOwn(props, name) ? props[name] : undefined;
  if (!field || !('default' in field) || (field.editor != null && field.editor !== 'text')) return;
  return typeof field.default === 'string' ? field.default : undefined;
}

/** Walk the template in display order. Markup separates runs only at a block boundary. */
export function boardLines(model: TemplateModel, fields: BoardWords = {}): WordLine<TextOrigin>[] {
  const lines: WordLine<TextOrigin>[] = [];
  let current = new WordLine<TextOrigin>();
  const flush = () => {
    if (current.text) lines.push(current);
    current = new WordLine();
  };
  const protectedKeys = fields.props ? protectedFields(model) : new Set<string>();
  function read(element: HtmlElement, tid: number, source: string, child: number, spacing: SpaceMode, live?: DisplayRun) {
    const target = { tid, path: elementPath(model, element) };
    const origin: TextOrigin = { target, child, instance: live?.instance ?? 0, before: source, writable: child >= 0 && !blockedText(element) };
    const append = (text: string, part: TextOrigin, offset = 0) => current.append(text, part, offset, spacing);
    const actual = live?.value;
    if (child < 0 || attributeValue(element, 'sc-text') !== undefined || (actual !== undefined && actual !== source && !source.includes('{{'))) {
      append(actual ?? source, { ...origin, writable: false });
      return;
    }
    // An expression can supply different words than its default. Bind only
    // the pieces we can place exactly, leaving computed values searchable.
    const substitutions = [...holeRanges(source)].map(({ hole, start, end }) => {
      const key = hole.raw;
      const spec = fields.props && Object.hasOwn(fields.props, key) ? fields.props[key] : undefined;
      const saved = spec && 'default' in spec ? spec.default : undefined;
      const value = fields.overrides && Object.hasOwn(fields.overrides, key) ? fields.overrides[key] : saved;
      const word = typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
      return { key, word, at: start, end, simple: hole.kind === 'path' && hole.segments.length === 1 };
    });
    if (actual !== undefined && substitutions.length) {
      const part = substitutions[0]!;
      const prefix = source.slice(0, part.at), suffix = source.slice(part.end);
      if (substitutions.length === 1 && actual.length >= prefix.length + suffix.length && actual.startsWith(prefix) && actual.endsWith(suffix)) {
        part.word = actual.slice(prefix.length, actual.length - suffix.length);
      } else {
        let expected = '', from = 0;
        for (const piece of substitutions) {
          expected += source.slice(from, piece.at) + (piece.word ?? '');
          from = piece.end;
        }
        if (expected + source.slice(from) !== actual) {
          append(actual, { ...origin, writable: false });
          return;
        }
      }
    }
    let cursor = 0;
    for (const { key, word, at, end, simple } of substitutions) {
      append(source.slice(cursor, at), origin, cursor);
      if (word !== undefined) {
        append(word, {
          ...origin, field: key, before: word,
          writable: simple && origin.writable && !protectedKeys.has(key) && textField(fields.props, key) === word,
        });
      } else flush();
      cursor = end;
    }
    append(source.slice(cursor), origin, cursor);
  }
  if (fields.rendered) {
    for (const row of fields.rendered) {
      for (const run of row) {
        const el = model.elements[run.tid];
        if (!el) { flush(); continue; }
        let ordinal = 0;
        const child = el.children.findIndex(n => n.type === 'text' && ordinal++ === run.ordinal);
        const node = el.children[child];
        read(el, run.tid, node?.type === 'text' ? node.value : run.value, child, run.spacing ?? 'normal', run);
      }
      flush();
    }
    return lines;
  }
  // Boards on other pages or still mounting have no live text yet.
  function walk(nodes: HtmlNode[], parent?: HtmlElement, spacing: SpaceMode = 'normal'): void {
    for (const [i, node] of nodes.entries()) {
      if (node.type === 'text' && parent) {
        read(parent, model.tidOf.get(parent)!, node.value, i, spacing);
      } else if (node.type === 'element' && !hiddenTags.has(node.tag) && attributeValue(node, 'hidden') === undefined) {
        const style = attributeValue(node, 'style') ?? '';
        if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?)\s*(?:!important\s*)?(?:;|$)/i.test(style)) continue;
        const separate = !continuesLine(node.tag);
        if (separate) flush();
        const rule = style.match(/(?:^|;)\s*white-space\s*:\s*([\w-]+)/i)?.[1];
        walk(node.children, node, spaceMode(rule, node.tag === 'pre' ? 'pre' : spacing));
        if (separate) flush();
      }
    }
  }
  walk(model.nodes);
  flush();
  return lines;
}
