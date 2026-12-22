import type { Backdrop } from './backdrop.ts';

type Coordinate = [number, number];
interface World {
  flat?: boolean;
  open(files: unknown, style: unknown): Promise<unknown>;
  draw(width: number, height: number, view: Record<string, unknown>): CanvasImageSource;
  spot(point: unknown, w: number, h: number, view: Record<string, unknown>): Coordinate | null;
}

/** A homogeneous transform that sends the four corners of a rectangle to a quadrilateral, in order. */
export function projection(points: Array<Coordinate | null>, width: number, height: number): number[] | null {
  const [tl, tr, br, bl] = points;
  if (points.length !== 4 || !tl || !tr || !br || !bl || !(width > 0 && height > 0)) return null;
  const side = [tr[0] - br[0], tr[1] - br[1]] as const;
  const base = [bl[0] - br[0], bl[1] - br[1]] as const;
  const area = side[0] * base[1] - side[1] * base[0];
  if (Math.abs(area) < 1e-9) return null;
  const dx = tl[0] - bl[0] - side[0],
    dy = tl[1] - bl[1] - side[1];
  const u = (dx * base[1] - dy * base[0]) / area;
  const v = (dy * side[0] - dx * side[1]) / area;
  const col = (end: Coordinate, s: number, length: number) => [
    (end[0] * (1 + s) - tl[0]) / length,
    (end[1] * (1 + s) - tl[1]) / length,
    0,
    s / length,
  ];
  const matrix = [...col(tr, u, width), ...col(bl, v, height), 0, 0, 1, 0, ...tl, 0, 1];
  return matrix.every(Number.isFinite) ? matrix : null;
}

export function flatWorld() {
  const blank = document.createElement('canvas');
  blank.width = blank.height = 1;
  return {
    flat: true,
    async open() {
      return this;
    },
    draw: () => blank,
    spot: () => null,
    box: () => null,
  };
}

/** A scene may supply its own projector. In flat mode the existing backdrop remains visible. */
export async function project(bg: Backdrop, clock: () => number, world: World, initial: Record<string, unknown> = {}, files: unknown = {}) {
  const first = { style: 'Gouache', ...initial };
  const view = (settings?: Record<string, unknown>) => ({ ...first, ...settings, style: first.style, start: () => first });
  let stopped = !!world.flat;
  if (!stopped) {
    try {
      await world.open(files, first.style);
    } catch (error) {
      stopped = true;
      console.error('Could not open the projected view', error);
    }
  }
  let when = -1,
    camera = view();
  const paint = bg.paintStep((c: CanvasRenderingContext2D, d: Record<string, unknown>, f: { W: number; H: number; pw: number; ph: number }) => {
    c.drawImage(world.draw(f.pw, f.ph, d), 0, 0, f.W, f.H);
  }, {});
  const show = (settings?: Record<string, unknown>) => {
    when = clock();
    camera = view(settings);
    if (!stopped) paint(camera);
  };
  const spot = (point: unknown, settings?: Record<string, unknown>) =>
    stopped ? null : world.spot(point, bg.W, bg.H, settings || clock() !== when ? view(settings) : camera);
  const onto = (node: HTMLElement, corners: unknown[], settings?: Record<string, unknown>) => {
    const cs = getComputedStyle(node);
    const m = projection(
      corners.map((p) => spot(p, settings)),
      parseFloat(cs.width),
      parseFloat(cs.height),
    );
    if (!m) return false;
    Object.assign(node.style, {
      position: 'absolute',
      left: '0px',
      top: '0px',
      margin: '0px',
      transformOrigin: '0 0',
      transform: `matrix3d(${m.join(',')})`,
    });
    return true;
  };
  return Object.assign(show, { spot, onto });
}
