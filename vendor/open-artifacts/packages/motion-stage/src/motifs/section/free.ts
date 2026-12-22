import { easeInOut, listOf, mix, within } from './basics.ts';
import { cast } from './cast.ts';
import { combine, landing } from './motion.ts';
import { fitted, shrink } from './rects.ts';
import type { Ctx } from './shell.ts';

/** The film's own picture, whole beside the line, moved by its code on the beats; the carried object rides its path. */
export function free(ctx: Ctx): void {
  const { W, H, U, beat, o } = ctx;
  if (o['picture'] == null && !listOf(o['people']).length) {
    ctx.said('takes picture: the SVG or markup the chapter moves, drawn about 1100 by 1000 beside the words, or 1920 by 650 over or under them.');
    return;
  }
  const given = listOf(o['path']);
  const isStop = (p: unknown): p is number[] => Array.isArray(p) && p.length >= 3 && p.every((v: unknown) => typeof v === 'number' && Number.isFinite(v));
  const stops = given.filter(isStop);
  if (stops.length < given.length) ctx.fail('free takes path as [beat, x, y] stops, three numbers each.');
  const side = ctx.lines.length > 0 ? ctx.layout(['left', 'right']) : 'middle';
  const { words, pictures } = ctx.lines.length > 0 ? ctx.split(side, 0.38) : { words: null, pictures: { x: 0, y: 0, w: W, h: H } };
  if (words) ctx.line(words, ctx.b(1), 'left');
  const thing = o['picture'] == null ? null : ctx.thing(o['picture']);
  const box = fitted(shrink(pictures, U * 0.03), thing ? thing.w / thing.h : 1.1);
  if (thing) {
    const el = ctx.put(thing, box);
    ctx.pose(el, (t) => landing(t, ctx.b(0) - 0.001, beat * 0.4, 'fade', 0));
    ctx.picture = el.querySelector('svg') ?? thing.el;
  }
  cast(ctx, o, box, ctx.at);
  const carried = ctx.carry();
  if (carried && stops.length > 0) {
    const s = U * 0.12;
    const path = stops;
    const at = (x: number, y: number): [number, number] => [box.x + x * box.w, box.y + y * box.h];
    const [x0, y0] = at(path[0]?.[1] ?? 0.5, path[0]?.[2] ?? 0.5);
    const c = ctx.put(carried, { x: x0 - s / 2, y: y0 - s / 2, w: s, h: s }, 'contain', ctx.layers.top);
    ctx.pose(c, (t) => {
      const beatNow = (t - ctx.at) / beat;
      let k = 0;
      while (k + 1 < path.length && beatNow >= (path[k + 1]?.[0] ?? Infinity)) k++;
      const a = path[k] ?? [0, 0.5, 0.5];
      const b = path[Math.min(path.length - 1, k + 1)] ?? a;
      const u = easeInOut(within(beatNow, a[0] ?? 0, Math.max((a[0] ?? 0) + 0.001, Math.min(b[0] ?? 0, (a[0] ?? 0) + 0.8))));
      const [ax, ay] = at(a[1] ?? 0.5, a[2] ?? 0.5);
      const [bx, by] = at(b[1] ?? 0.5, b[2] ?? 0.5);
      return combine(landing(t, ctx.b((path[0]?.[0] ?? 1) - 0.5), beat * 0.4, 'pop', s), { x: mix(ax, bx, u) - x0, y: mix(ay, by, u) - y0 - Math.sin(u * Math.PI) * s * 0.3 });
    });
  }
}
