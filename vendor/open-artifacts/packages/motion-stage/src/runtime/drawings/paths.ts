/** Coordinates in a scene are already expressed in stage pixels. Round only when writing SVG. */
export type Point = readonly [number, number, number?];
export const coord = (n: number) => String(Math.round(n * 1000) / 1000);
const pair = ([x, y]: Point) => coord(x) + ' ' + coord(y);
export function svg<T extends keyof SVGElementTagNameMap>(name: T, parent?: SVGElement) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  parent?.append(el);
  return el;
}

export function ellipse(x: number, y: number, rx: number, ry = rx): string {
  const w = Math.abs(rx),
    h = Math.abs(ry);
  const arc = `A${coord(w)} ${coord(h)} 0 1 0 `;
  return `M${pair([x - w, y])}${arc}${pair([x + w, y])}${arc}${pair([x - w, y])}Z`;
}

function middle([x, y]: Point, [a, b]: Point): Point {
  return [(x + a) / 2, (y + b) / 2];
}

/** A closed quadratic spline with its joins at the midpoints between control points. */
export function curve(points: readonly Point[], angular = false): string {
  if (!points.length) return '';
  if (angular || points.length < 3) return 'M' + points.map(pair).join('L') + 'Z';
  let d = 'M' + pair(middle(points[0]!, points.at(-1)!));
  for (const [i, pt] of points.entries()) d += 'Q' + pair(pt) + ' ' + pair(middle(pt, points[(i + 1) % points.length]!));
  return d + 'Z';
}

/** Cut corners back by the requested radius. Repeated vertices stay sharp. */
export function round(points: readonly Point[], radius = 0): string {
  if (points.length < 3) return curve(points, true);
  let d = '';
  for (const [i, [x, y, r = radius]] of points.entries()) {
    const trim = ([a, b]: Point): Point => {
      const length = Math.hypot(a - x, b - y);
      const f = length > 0 ? Math.min(0.5, Math.max(0, r) / length) : 0;
      return [x + (a - x) * f, y + (b - y) * f];
    };
    d += (i ? 'L' : 'M') + pair(trim(points.at(i - 1)!));
    if (r > 0) d += 'Q' + pair([x, y]) + ' ' + pair(trim(points[(i + 1) % points.length]!));
  }
  return d + 'Z';
}

export function path(group: SVGElement, fill: string, opacity = 1) {
  const item = svg('path', group);
  item.setAttribute('fill', fill);
  if (opacity !== 1) item.setAttribute('opacity', coord(opacity));
  return item;
}
