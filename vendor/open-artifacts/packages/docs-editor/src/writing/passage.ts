import { closeHistory } from 'prosemirror-history';
import { Mark, type Node as PMNode } from 'prosemirror-model';
import { type EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { isSuggestionMark, schema } from '../editor/schema.ts';
import type { StructuralTask } from './requests.ts';

interface Line {
  from: number;
  to: number;
  text: string;
  marks: readonly Mark[];
}

export interface Passage {
  doc: PMNode;
  lines: Line[];
  before: string;
  after: string;
}

/** Each paragraph keeps its identity and styling. A rewrite never flattens a chip, link or proposed change. */
export function passageOf({ doc, selection }: EditorState, insert: boolean): Passage | null {
  if (!(selection instanceof TextSelection) || selection.empty !== insert) return null;
  const { from, to, $from } = selection;
  const lines: Line[] = [];
  let safe = true;
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.attrs.suggestId || node.isLeaf) safe = false;
    if (!node.isTextblock) return safe;
    if (node.type !== schema.nodes.paragraph) safe = false;
    const start = Math.max(pos + 1, from);
    const end = Math.min(pos + node.nodeSize - 1, to);
    let marks: readonly Mark[] | null = null;
    doc.nodesBetween(start, end, child => {
      if (!child.isInline) return true;
      if (!child.isText || child.marks.some(isSuggestionMark) || (marks && !Mark.sameSet(marks, child.marks))) safe = false;
      marks = child.marks;
      return false;
    });
    lines.push({ from: start, to: end, text: doc.textBetween(start, end), marks: marks ?? [] });
    return false;
  });
  if (insert && $from.marks().some(isSuggestionMark)) return null;
  if (!safe || !lines.length || (!insert && lines.some(line => !line.text.trim()))) return null;
  return { doc, lines, before: doc.textBetween(0, from, '\n', ' ').slice(-1200), after: doc.textBetween(to, doc.content.size, '\n', ' ').slice(0, 800) };
}

/** A single undo step, separate from typing on both sides. */
export function applyWording(state: EditorState, passage: Passage, replacements: readonly string[]): Transaction | null {
  if (state.doc !== passage.doc || passage.lines.length !== replacements.length) return null;
  const tr = closeHistory(state.tr);
  for (let i = replacements.length - 1; i >= 0; i--) {
    const line = passage.lines[i]!;
    let text = replacements[i]!.trim();
    if (!text || /[\r\n]/.test(text)) return null;
    if (line.from === line.to) {
      const { parent, parentOffset } = state.doc.resolve(line.from);
      const left = parent.textBetween(0, parentOffset);
      const right = parent.textBetween(parentOffset, parent.content.size);
      if (/[\p{Script=Latin}\d.!?]$/u.test(left) && /^[\p{Script=Latin}\d]/u.test(text)) text = ' ' + text;
      if (/[\p{Script=Latin}\d.!?]$/u.test(text) && /^[\p{Script=Latin}\d]/u.test(right)) text += ' ';
    } else {
      text = line.text.match(/^\s*/)![0] + text + line.text.match(/\s*$/)![0];
    }
    if (text !== line.text) tr.replaceWith(line.from, line.to, schema.text(text, line.marks));
  }
  if (!tr.docChanged) return null;
  const end = tr.mapping.map(passage.lines.at(-1)!.to, 1);
  return tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView();
}

function cleanListItemText(raw: string): string {
  return raw.replace(/^\s*(?:[-*\u2022]\s*(?:\[[ xX]\]\s*)?|\d+[.)]\s*)/, '').trim() || raw.trim();
}

function buildStructuredNodes(tool: StructuralTask, lines: readonly string[]): PMNode[] {
  const { nodes } = schema;
  const para = (text: string) => nodes.paragraph!.create(null, text ? schema.text(text) : undefined);

  if (tool === 'paragraph') {
    const joined = lines.map(l => l.trim()).filter(Boolean).join(' ');
    return joined ? [para(joined)] : [];
  }

  if (tool === 'tasks' || tool === 'bullets') {
    const kind = tool === 'tasks' ? 'check' : 'bullet';
    const items = lines
      .map(cleanListItemText)
      .filter(Boolean)
      .map(text => nodes.listItem!.create(tool === 'tasks' ? { checked: false } : null, [para(text)]));
    return items.length ? [nodes.list!.create({ kind }, items)] : [];
  }

  if (tool === 'table') {
    const parsedRows = lines
      .map(line => line.replace(/^\|\s*/, '').replace(/\s*\|$/, '').split('|').map(cell => cell.trim()))
      .filter(cells => cells.some(Boolean) && !cells.every(c => /^:?-{2,}:?$/.test(c)));
    if (!parsedRows.length) return [];
    const colCount = Math.max(1, ...parsedRows.map(r => r.length));
    const tableRows = parsedRows.map((cells, rowIdx) => {
      const padded = Array.from({ length: colCount }, (_, i) => cells[i] ?? '');
      return nodes.tableRow!.create(
        null,
        padded.map(text => nodes.cell!.create(rowIdx === 0 ? { header: true } : null, [para(text)])),
      );
    });
    return [nodes.table!.create(null, tableRows)];
  }

  // plan / brainstorm: render as a tidy bulleted list if > 1 line, else a paragraph
  const cleaned = lines.map(cleanListItemText).filter(Boolean);
  if (cleaned.length <= 1) return cleaned.length ? [para(cleaned[0]!)] : [];
  const listKind = tool === 'plan' ? 'ordered' : 'bullet';
  return [nodes.list!.create({ kind: listKind }, cleaned.map(text => nodes.listItem!.create(null, [para(text)])))];
}

/** Replaces the selected paragraph range (or empty paragraph at caret) with a structured block (checklist, bullets, table, plan, brainstorm). */
export function applyStructured(state: EditorState, passage: Passage, tool: StructuralTask, lines: readonly string[]): Transaction | null {
  if (state.doc !== passage.doc || !lines.length) return null;
  const built = buildStructuredNodes(tool, lines);
  if (!built.length) return null;

  const firstFrom = passage.lines[0]!.from;
  const lastTo = passage.lines.at(-1)!.to;
  const $start = state.doc.resolve(firstFrom);
  const $end = state.doc.resolve(lastTo);

  // Replace the enclosing top-level paragraph block(s) when at depth 1; otherwise insert after the block.
  const tr = closeHistory(state.tr);
  if ($start.depth === 1 && $end.depth === 1) {
    const blockStart = $start.before(1);
    const blockEnd = $end.after(1);
    tr.replaceWith(blockStart, blockEnd, built);
    const endPos = Math.min(tr.doc.content.size, blockStart + built.reduce((sum, n) => sum + n.nodeSize, 0) - 1);
    return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(1, endPos)), -1)).scrollIntoView();
  }
  const textFallback = lines.map(cleanListItemText).join('; ');
  tr.replaceWith(firstFrom, lastTo, schema.text(textFallback));
  return tr.scrollIntoView();
}

/** Only jump to a review note's exact words when they point to a single place. */
export function uniqueQuote(doc: PMNode, quote: string): { from: number; to: number } | null {
  if (!quote) return null;
  const hits: number[] = [];
  doc.descendants((node, pos) => {
    if (hits.length > 1 || !node.isTextblock) return hits.length <= 1;
    const text = node.textBetween(0, node.content.size, '', '\ufffc');
    const first = text.indexOf(quote);
    if (first >= 0) {
      hits.push(pos + 1 + first);
      if (text.lastIndexOf(quote) !== first) hits.push(-1);
    }
    return false;
  });
  return hits.length === 1 ? { from: hits[0]!, to: hits[0]! + quote.length } : null;
}
