/**
 * The pin stack: pins that would overlap in a row (two comments on the same spot) are laid out side by side, leftwards
 * when the row would run past the window's right edge. Pure.
 */

/**
 * How far each pin moves right (or left) so pins on one spot sit side by side: `gap` px between them (negative: over
 * each other; numbered pins sit 8 px apart, avatar pins 6 px over each other).
 */
export function stackPins(pins: readonly { id: string; x: number; y: number; w: number }[], right: number, size: number, gap = -6): Map<string, number> {
  const near = size * 0.75;
  const overlaps = (a: { w: number; y: number }, ax: number, b: { w: number; y: number }, bx: number) =>
    ax - bx < b.w - size + near && bx - ax < a.w - size + near && Math.abs(b.y - a.y) < near;
  const sorted = [...pins].sort((a, b) => a.x - b.x || a.y - b.y);
  const groups: (typeof sorted)[] = [];
  for (const pin of sorted) {
    const group = groups.find(g => g.some(other => overlaps(pin, pin.x, other, other.x)));
    if (group) group.push(pin);
    else groups.push([pin]);
  }
  const layout = (group: typeof sorted): number[] => {
    if (group.length < 2) return group.map(p => p.x);
    const start = group[0]!.x;
    if (start + group.reduce((sum, p) => sum + p.w + gap, -gap) > right) {
      const xs: number[] = [];
      let edge = start + group[0]!.w;
      for (const p of group) {
        xs.push(edge - p.w);
        edge -= p.w + gap;
      }
      return xs;
    }
    let x = start;
    return group.map(p => {
      const at = x;
      x += p.w + gap;
      return at;
    });
  };
  let merged = true;
  while (merged && groups.length > 1) {
    merged = false;
    const xs = groups.map(layout);
    outer: for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        if (groups[i]!.some((a, ai) => groups[j]!.some((b, bi) => overlaps(a, xs[i]![ai]!, b, xs[j]![bi]!)))) {
          groups[i] = [...groups[i]!, ...groups[j]!].sort((a, b) => a.x - b.x || a.y - b.y);
          groups.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  const shift = new Map<string, number>();
  for (const group of groups) {
    if (group.length < 2) continue;
    const xs = layout(group);
    group.forEach((p, i) => shift.set(p.id, xs[i]! - p.x));
  }
  return shift;
}
