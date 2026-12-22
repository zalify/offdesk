/** The narrow layout's marks beside lines with suggestions: which suggestions share a line, and what a mark says. */

/** Suggestions whose words start within this many pixels of each other share a line. */
const SAME_LINE = 6;

export interface MarkedLine {
  top: number;
  ids: string[];
}

/** Groups suggestions by the line their words start on, top to bottom. */
export function linesOf(anchors: ReadonlyMap<string, number>): MarkedLine[] {
  const lines: MarkedLine[] = [];
  for (const [id, top] of [...anchors].sort((a, b) => a[1] - b[1])) {
    const line = lines.at(-1);
    if (line && top - line.top <= SAME_LINE) line.ids.push(id);
    else lines.push({ top, ids: [id] });
  }
  return lines;
}

export const markerSaid = (count: number): string => (count === 1 ? '1 suggestion on this line' : `${count} suggestions here`);

/** The suggestion a press on a line's mark opens: the one after the looked-at one, else the first. */
export function nextOnLine(ids: readonly string[], current: string | null): string | null {
  if (!ids.length) return null;
  const at = current ? ids.indexOf(current) : -1;
  return ids[(at + 1) % ids.length]!;
}
