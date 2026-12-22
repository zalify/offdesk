import { rng } from '../numbers.ts';
import { wobble } from './inks.ts';
import { quartInOut } from './timing.ts';

/** How the next sheet comes over this one: `k` from 0 to 1, `art` draws it whole. */
export type JoinDraw = (c: CanvasRenderingContext2D, w: number, h: number, k: number, art: () => void, how: JoinHow) => void;
export interface JoinHow {
  dir: unknown;
  ink?: unknown;
}
export interface SheetJoin {
  /** Beats it takes, ending at the cut. */
  beats: number;
  draw: JoinDraw;
}

const box = (w: number, h: number): Path2D => {
  const p = new Path2D();
  p.rect(0, 0, w, h);
  return p;
};

/** The joins between sheets, given the film's inks. */
export function sheetJoins(hexOf: (ink: string) => string, rgba: (hex: string, a: number) => string): Readonly<Record<string, SheetJoin>> {
  const tearEdge = wobble(rng(9), 60, 46);
  return {
    // Thrown down from a corner, turning and shrinking onto the sheet, which darkens under it.
    slap: {
      beats: 0.55,
      draw(c, w, h, k, art, how) {
        const e = Math.pow(k, 2.2);
        const side = Number(how.dir) < 0 ? -1 : 1;
        const zoom = 1.55 - 0.55 * e;
        c.fillStyle = rgba(hexOf('key'), 0.5 * k);
        c.fillRect(0, 0, w, h);
        c.translate(w / 2 + side * w * 0.95 * (1 - e), h / 2 - h * 0.5 * (1 - e));
        c.rotate(side * 0.3 * (1 - e));
        c.scale(zoom, zoom);
        c.translate(-w / 2, -h / 2);
        c.clip(box(w, h));
        art();
      },
    },
    // Slid in from an edge, a soft shadow ahead of it.
    deal: {
      beats: 0.6,
      draw(c, w, h, k, art, how) {
        const e = quartInOut(k);
        const ways: Record<string, [number, number]> = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] };
        const [dx, dy] = (typeof how.dir === 'string' ? ways[how.dir] : undefined) ?? [0, 1];
        c.translate(dx * (w + 60) * (1 - e), dy * (h + 60) * (1 - e));
        c.fillStyle = rgba(hexOf('key'), 0.45);
        c.fillRect(-dx * 34, -dy * 34, w, h);
        c.clip(box(w, h));
        art();
      },
    },
    // The old sheet torn away on a slant, a white fringe of paper along the tear.
    tear: {
      beats: 0.8,
      draw(c, w, h, k, art, how) {
        const side = Number(how.dir) < 0 ? -1 : 1;
        const reach = w + h * 0.5 + 260;
        const front = quartInOut(k) * reach - 130;
        const edge = (fringe: number): Path2D => {
          const p = new Path2D();
          const outside = side > 0 ? -99 : w + 99;
          p.moveTo(outside, -20);
          tearEdge.forEach((d, i) => {
            const u = front + d + fringe * (1 + 0.5 * Math.sin(i * 0.7)) - (1 - i / 60) * h * 0.5;
            p.lineTo(side > 0 ? u : w - u, (i * (h + 40)) / 60 - 20);
          });
          p.lineTo(outside, h + 20);
          p.closePath();
          return p;
        };
        c.fillStyle = hexOf('paper');
        c.fill(edge(46));
        c.save();
        try {
          const torn = edge(0);
          c.clip(torn);
          art();
          c.lineWidth = 44;
          c.strokeStyle = rgba(hexOf('key'), 0.35);
          c.stroke(torn);
        } finally {
          c.restore();
        }
      },
    },
    // A squeegee pulled down (or up) the sheet, printing the next as it goes.
    pull: {
      beats: 0.7,
      draw(c, w, h, k, art, how) {
        const done = quartInOut(k) * (h + 150);
        const upward = how.dir === 'up';
        const at = (v: number): number => (upward ? h - v : v);
        c.save();
        try {
          const printed = new Path2D();
          if (upward) printed.rect(0, h - done + 60, w, done);
          else printed.rect(0, -60, w, done);
          c.clip(printed);
          art();
        } finally {
          c.restore();
        }
        c.fillStyle = hexOf('key');
        c.fillRect(0, Math.min(at(done - 62), at(done - 20)), w, 42);
        c.fillStyle = hexOf(typeof how.ink === 'string' && how.ink ? how.ink : 'c');
        c.fillRect(0, Math.min(at(done - 130), at(done - 62)), w, 68);
      },
    },
  };
}
