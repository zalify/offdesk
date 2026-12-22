import { within } from './basics.ts';
import { combine, landing } from './motion.ts';
import { grid, shrink } from './rects.ts';
import type { Ctx } from './shell.ts';

/** Their photos: they fill the frame, then cut beside the line on each beat, then stand as a wall. */
export function photos(ctx: Ctx): void {
  const { W, H, U, beat, B } = ctx;
  const list = ctx.things('photos', 4).slice(0, 8);
  const side = ctx.layout(['left', 'right', 'top', 'bottom']);
  const { words, pictures } = ctx.split(side, 0.42);
  ctx.line(words, ctx.b(2), side === 'top' || side === 'bottom' ? 'center' : 'left');
  const wallAt = ctx.b(Math.max(3, B - 3));
  // Full frame on the half beats, then the picture side on each beat.
  list.forEach((thing, i) => {
    const big = ctx.put(thing, { x: 0, y: 0, w: W, h: H }, 'cover');
    ctx.pose(big, (t) => {
      const k = Math.floor((t - ctx.b(0)) / (beat / 2));
      const on = t < ctx.b(2) && ((k % list.length) + list.length) % list.length === i;
      return { o: on ? 1 : 0, k: 1 + 0.04 * within(t, ctx.b(0), ctx.b(2)) };
    });
    const side2 = ctx.put(ctx.thing(thing.source), pictures, 'cover');
    ctx.pose(side2, (t) => {
      const k = Math.floor((t - ctx.b(2)) / beat);
      const on = t >= ctx.b(2) && t < wallAt && ((k + 2) % list.length) === i;
      return { o: on ? 1 : 0, k: 1.02 + 0.03 * within(t, ctx.b(2) + k * beat, ctx.b(3) + k * beat) };
    });
  });
  const cells = grid(shrink(pictures, U * 0.03), list.length, pictures.w / pictures.h > 1.4 ? 4 / 3 : 3 / 4, 0.06);
  list.forEach((thing, i) => {
    const cell = cells[i];
    if (!cell) return;
    const el = ctx.put(ctx.thing(thing.source), cell, 'cover');
    el.style.borderRadius = `${U * 0.02}px`;
    el.style.overflow = 'hidden';
    ctx.pose(el, (t) => combine(landing(t, wallAt + i * beat * 0.15, beat * 0.4, 'pop', cell.w)));
  });
  const carried = ctx.carry();
  if (carried) {
    const size = U * 0.15;
    const el = ctx.put(carried, { x: pictures.x + pictures.w - size * 1.2, y: pictures.y + size * 0.2, w: size, h: size }, 'contain', ctx.layers.top);
    ctx.pose(el, (t) => combine(landing(t, ctx.b(2.5), beat * 0.5, 'pop', size), { r: Math.sin(t * 2) * 5 }));
  }
}
