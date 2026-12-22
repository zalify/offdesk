import { coord, ellipse } from '../drawings/paths.ts';
import { land } from './land.ts';
import type { Location, Position, Projection } from './projection.ts';

interface Ring {
  west: number;
  east: number;
  north: number;
  south: number;
  points: Location[];
}

let decoded: Ring[] | undefined;

function continents(): Ring[] {
  if (decoded) return decoded;
  const data = atob(land);
  let cursor = 0;
  const read = (): number => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (cursor >= data.length) throw new Error('Incomplete coastline data.');
      const byte = data.charCodeAt(cursor++);
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
    }
  };
  const signed = (value: number) => (value >>> 1) ^ -(value & 1);
  const rings: Ring[] = [];
  while (cursor < data.length) {
    const n = read();
    let x = 0, y = 0;
    const lon: number[] = [], lat: number[] = [];
    const points: Location[] = [];
    for (let i = 0; i < n; i++) {
      x += signed(read());
      y += signed(read());
      lon.push(x / 100);
      lat.push(y / 100);
      points.push([x / 100, y / 100]);
    }
    rings.push({ west: Math.min(...lon), east: Math.max(...lon), south: Math.min(...lat), north: Math.max(...lat), points });
  }
  decoded = rings;
  return rings;
}

function crosses(x: number, y: number, a: number, b: number, c: number, d: number): boolean {
  if ((b > y) === (d > y)) return false;
  return x < a + ((y - b) / (d - b)) * (c - a);
}

/** Parity across all rings leaves inland seas unfilled. */
export function onLand([lon, lat]: Location): boolean {
  let inside = false;
  for (const { west, east, south, north, points } of continents()) {
    if (lat < south || lat > north) continue;
    const x = lon - 360 * Math.floor((lon - west) / 360);
    if (x > east) continue;
    let prev = points.at(-1)!;
    for (const pt of points) {
      if (crosses(x, lat, prev[0], prev[1], pt[0], pt[1])) inside = !inside;
      prev = pt;
    }
  }
  return inside;
}

export interface Coastlines {
  fill: string;
  stroke: string;
}

function pair({ x, y }: Position): string {
  return `${coord(x)} ${coord(y)}`;
}

function trim(points: readonly Location[], edge: number): Location[] {
  const output: Location[] = [];
  let previous = points.at(-1)!;
  const visible = (lon: number) => edge > 0 ? lon <= edge : lon >= edge;
  for (const pt of points) {
    if (visible(pt[0]) !== visible(previous[0])) {
      const f = (edge - previous[0]) / (pt[0] - previous[0]);
      output.push([edge, previous[1] + (pt[1] - previous[1]) * f]);
    }
    if (visible(pt[0])) output.push(pt);
    previous = pt;
  }
  return output;
}

function flat(view: Projection): Coastlines {
  let fill = '', stroke = '';
  const origin = view.center[0];
  for (const { west, east, points } of continents()) {
    const first = Math.ceil((origin - 180 - east) / 360);
    const last = Math.floor((origin + 180 - west) / 360);
    for (let offset = first; offset <= last; offset++) {
      const shift = 360 * offset - origin;
      let ring = points.map(([x, y]): Location => [x + shift, y]);
      if (west + shift < -180) ring = trim(ring, -180);
      if (east + shift > 180) ring = trim(ring, 180);
      if (ring.length < 3) continue;
      let [a, b] = ring.at(-1)!;
      const start = 'M' + pair(view.flat(a, b));
      fill += start;
      stroke += start;
      for (const [x, y] of ring) {
        // Follow the curved edge of the world. The cut and the pole are not coastlines.
        const seam = a === x && Math.abs(x) === 180;
        const pole = b === -90 || y === -90;
        if (seam && view.kind === 'earth') {
          const steps = Math.ceil(Math.abs(b - y) / 2);
          for (let i = 1; i < steps; i++) fill += 'L' + pair(view.flat(x, b + (y - b) * i / steps));
        }
        const p = pair(view.flat(x, y));
        fill += 'L' + p;
        stroke += (pole || seam ? 'M' : 'L') + p;
        a = x;
        b = y;
      }
      fill += 'Z';
    }
  }
  return { fill, stroke };
}

function horizon(view: Projection, a: Position, b: Position): Position {
  const fraction = a.facing / (a.facing - b.facing);
  const dx = a.x - view.x + (b.x - a.x) * fraction;
  const dy = a.y - view.y + (b.y - a.y) * fraction;
  const k = view.scale / Math.hypot(dx, dy);
  return { x: view.x + k * dx, y: view.y + k * dy, facing: 0 };
}

// Choose a probe well inside the visible disc, away from a shoreline even when
// the camera is aimed at an exact coastal vertex.
function probe(view: Projection): Location {
  const [lon, lat] = view.focus();
  if (Math.abs(lat) > 45) return [0, Math.sign(lat) * 89];
  return [90 * Math.round(lon / 90), 0];
}

function sphere(view: Projection): Coastlines {
  let fill = '', stroke = '', inside = false;
  const location = probe(view);
  const { x, y } = view.project(location);
  // The eastward ray through the probe hits the rim at one point.
  const rimY = y - view.y, rimX = Math.sqrt(view.scale ** 2 - rimY ** 2);
  const radius = coord(view.scale);
  for (const ring of continents()) {
    const surface = ring.south === -90 ? ring.points.filter((p) => p[1] !== -90) : ring.points;
    const points = surface.map((pt) => view.project(pt));
    const start = points.findIndex((p) => p.facing >= 0);
    if (start < 0) continue;
    let prev = points[start]!, last = prev;
    const move = 'M' + pair(prev);
    fill += move;
    stroke += move;
    const extend = (next: Position, gap: boolean) => {
      const point = pair(next);
      if (gap) {
        const ax = last.x - view.x, ay = last.y - view.y;
        const bx = next.x - view.x, by = next.y - view.y;
        const turn = ax * by - ay * bx;
        const from = ax * rimY - ay * rimX, to = rimX * by - rimY * bx;
        if (turn > 0 ? from >= 0 && to > 0 : from < 0 && to <= 0) inside = !inside;
        fill += `A${radius} ${radius} 0 0 ${turn > 0 ? 1 : 0} ${point}`;
        stroke += 'M' + point;
      } else {
        if (crosses(x, y, last.x, last.y, next.x, next.y)) inside = !inside;
        fill += 'L' + point;
        stroke += 'L' + point;
      }
      last = next;
    };
    for (let i = 1; i <= points.length; i++) {
      const next = points[(i + start) % points.length]!;
      if ((prev.facing < 0) !== (next.facing < 0)) extend(horizon(view, prev, next), prev.facing < 0);
      if (next.facing >= 0) extend(next, false);
      prev = next;
    }
    fill += 'Z';
  }
  // Each gap closes on the shorter arc. The probe chooses the correct side of the coast.
  if (inside !== onLand(location)) fill += ellipse(view.x, view.y, view.scale);
  return { fill, stroke };
}

export function coastlines(view: Projection): Coastlines {
  return view.kind === 'globe' ? sphere(view) : flat(view);
}
