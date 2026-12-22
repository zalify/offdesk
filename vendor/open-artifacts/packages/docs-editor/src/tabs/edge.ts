/** The compact outline is the left list reduced to eight pixels per row. Keep the current section in view on long lists. */
export interface EdgeRow {
  kind: 'tab' | 'heading';
  depth: number;
  current: boolean;
  changed?: boolean;
}

export function edgeLayout(rows: readonly EdgeRow[], height: number, writable: boolean) {
  const pitch = rows.filter(row => row.kind === 'heading').length > rows.length / 2 ? 29 : 33;
  const scale = 8 / pitch;
  let bottom = 8;
  const lines = rows.map((row, index) => {
    const heading = row.kind === 'heading';
    if (heading && rows[index - 1]?.kind !== 'heading') bottom += 3;
    const mid = bottom + (heading ? 14 : 16);
    bottom += heading ? 29 : 33;
    const width = heading ? Math.max(2, 8 >> row.depth) : row.depth ? 12 : 16;
    return { ...row, mid, width };
  });
  const total = bottom + (writable ? 33 : 0) + 7;
  const room = Math.min(320, Math.floor(height * 0.7 / 8) * 8);
  const spill = Math.max(0, Math.ceil((total * scale - room) / 16) * 8);
  const index = lines.findLastIndex(line => line.current);
  const progress = index > 0 ? index / (lines.length - 1) : 0;
  const slide = spill - Math.round(2 * spill * progress);
  const marks = lines.map(line => {
    const y = Math.round((line.mid - total / 2) * scale) + slide;
    const clipped = y < 0 ? spill - slide : spill + slide;
    const opacity = clipped ? Math.max(0, Math.min(1, (room / 2 - Math.abs(y) + Math.max(0, 24 - clipped)) / 24)) : 1;
    return { ...line, y, opacity };
  });
  return { marks, scale, total, slide, current: lines[index]?.mid ?? 0, height: Math.max(44, Math.min(total * scale, room) + 24) };
}

/** Open near the mark under the pointer, keeping the current row in reach if both fit. */
export function edgeScroll(layout: ReturnType<typeof edgeLayout>, height: number, pointer: number | null): number {
  const { current, total, slide, scale } = layout;
  const pitch = 8 / scale;
  const target = pointer === null ? current : (pointer - slide) / scale + total / 2;
  let top = target - height / 2 - (pointer ?? 0);
  if (Math.abs(target - current) <= height - 2 * pitch) top = Math.max(current + pitch - height, Math.min(current - pitch, top));
  return Math.max(0, Math.min(total - height, top));
}
