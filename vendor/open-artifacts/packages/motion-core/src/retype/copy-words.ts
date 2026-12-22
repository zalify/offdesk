/**
 * The words of a duplicate made by hand. Each line of a duplicate is a line of its own in the list: typing into it
 * changes the duplicate's words only, kept with the duplicate. The film's own lines are listed without them.
 */

import { MAX_RETYPED_LINE_CHARS, normalizeRetypedText } from '../records/retyped.ts';
import { unionTextBoxes, type EditableWord, type ShownText } from './editable.ts';

/** A duplicate's line as it stands in the list: its entry, the line's key, and what it says on the stage. */
export interface CopyLine {
  id: string;
  key: string;
  text: string;
  nodes: ShownText[];
}

/** The id a duplicate's line has in the list; it starts with a space, which no line of the film's code does. */
export const copyLineWordId = (line: Pick<CopyLine, 'id' | 'key'>): string => ` ${line.id} ${line.key}`;

/** The duplicate and line a list id names, or null for a line of the film. */
export function parseCopyLineWordId(id: string): { id: string; key: string } | null {
  const parts = id.split(' ');
  return parts.length === 3 && parts[0] === '' && parts[1] !== '' && parts[2] !== '' ? { id: parts[1]!, key: parts[2]! } : null;
}

/** The film's own text nodes: those in a duplicate taken out. */
export const withoutCopyNodes = (nodes: readonly ShownText[]): ShownText[] => nodes.filter((node) => node.copy === undefined);

/** The duplicates' lines among the nodes, each once, in the order they first come. */
export function copyLines(nodes: readonly ShownText[]): CopyLine[] {
  const lines = new Map<string, CopyLine>();
  for (const node of nodes) {
    const copy = node.copy;
    if (copy?.key === undefined) continue;
    const id = copyLineWordId({ id: copy.id, key: copy.key });
    const line = lines.get(id);
    if (line === undefined) lines.set(id, { id: copy.id, key: copy.key, text: copy.text ?? '', nodes: [node] });
    else line.nodes.push(node);
  }
  return [...lines.values()];
}

export interface CopyWordsInput {
  nodes: readonly ShownText[];
  /** The line kept listed though it is not on the picture (the one being edited). */
  keptLine: string | null;
  /** The words a duplicate holds for a line, when it holds its own. */
  says: (id: string, key: string) => string | undefined;
  /** The film's lines the nodes would list, as the list reads them. */
  wordsOf: (nodes: readonly ShownText[]) => readonly EditableWord[];
}

/**
 * A field per line of a duplicate: listed while what it copies is on the picture, or once it holds words of its own;
 * one not on the picture now stays listed only while it is being edited.
 */
export function copyLineWords(input: CopyWordsInput): EditableWord[] {
  return copyLines(input.nodes).flatMap((line) => {
    const own = input.says(line.id, line.key);
    const shows = own !== undefined || input.wordsOf(line.nodes).some((word) => word.group !== 'not-on-screen');
    const boxes = line.nodes.some((node) => node.seen) ? line.nodes.flatMap((node) => (node.box === null ? [] : [node.box])) : [];
    const stageLine = line.nodes[0]?.id;
    if (!shows || (boxes.length === 0 && stageLine !== input.keptLine)) return [];
    return [
      {
        id: copyLineWordId(line),
        text: own ?? line.text,
        boxes: boxes.length === 0 ? [] : [unionTextBoxes(boxes)],
        max: MAX_RETYPED_LINE_CHARS,
        changed: own !== undefined,
        group: null,
        places: 1,
        ...(stageLine !== undefined ? { line: stageLine } : {}),
      },
    ];
  });
}

/**
 * Before the film's line `word` is retyped: the duplicates on the picture that say it and hold no words of their own
 * yet, with the words they say now, so they go on saying them.
 */
export function copiesKeepingWords(input: Omit<CopyWordsInput, 'keptLine'>, word: string): Array<{ id: string; key: string; text: string }> {
  return copyLines(input.nodes).flatMap((line) => {
    const text = normalizeRetypedText(line.text);
    if (input.says(line.id, line.key) !== undefined || text.replace(/\s+/g, '') === '') return [];
    const says = input.wordsOf(line.nodes).some((each) => each.id === word && each.group !== 'not-on-screen');
    return says ? [{ id: line.id, key: line.key, text }] : [];
  });
}
