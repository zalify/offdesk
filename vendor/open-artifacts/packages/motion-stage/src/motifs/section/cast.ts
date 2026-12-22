import { isRecord, listOf } from './basics.ts';
import { fitted, rectCss, type Rect } from './rects.ts';
import type { Ctx, Options } from './shell.ts';

interface Performance {
  draw(c: CanvasRenderingContext2D, t: number, look: Options): void;
}
const drawable = (value: unknown): value is Performance => isRecord(value) && typeof value['draw'] === 'function';

export function sectionPerformances(ctx: Pick<Ctx, 'beat' | 'said'>, shot: Options): Performance[] {
  const given = listOf(shot['people']);
  if (!given.length) return [];
  if (given.length > 3) ctx.said('can fit three characters in the picture. Use a second shot for the others.');
  const visible = given.slice(0, 3);
  // Share the floor and scale so that a child stays shorter than an adult in the same shot.
  const tallest = Math.max(
    1.7,
    ...visible.map((item) => {
      const who = isRecord(item) ? (item['who'] ?? item) : item;
      const h = isRecord(who) ? who['height'] : null;
      return typeof h === 'number' && Number.isFinite(h) ? h : 0;
    }),
  );
  const players: Performance[] = [];
  for (const [i, item] of visible.entries()) {
    const options = isRecord(item) && 'who' in item ? item : {};
    const who = options['who'] ?? item;
    const x = 550 + (i - (visible.length - 1) / 2) * 321;
    const facing = (550 - x) / 6;
    if (isRecord(who) && typeof who['act'] === 'function') {
      const performance: unknown = who['act']([
        { t: 0, x, y: 900, meter: 737 / tallest, facing },
        { t: ctx.beat * (1.34 + i * 0.21), do: options['do'] ?? 'stand', ...options },
      ]);
      if (drawable(performance)) players.push(performance);
    } else if (drawable(who)) players.push(who);
    else ctx.said('takes a cast member, a { who, do } entry or a performance for each person.');
  }
  return players;
}

/** Keep an authored performance in its own 1100 by 1000 coordinate system. Scale the entire set as one layer. */
export function cast(ctx: Ctx, shot: Options, space: Rect, start: number, parent = ctx.layers.pictures): void {
  const players = sectionPerformances(ctx, shot);
  if (!players.length) return;
  const surface = document.createElement('canvas');
  surface.width = 1100;
  surface.height = 1000;
  surface.style.cssText = rectCss(fitted(space, 1.1)) + 'pointer-events:none';
  surface.dataset['motifCast'] = '1';
  const c = surface.getContext('2d');
  if (!c) return;
  parent.append(surface);
  const look = shot['look'] ?? ctx.o['look'];
  ctx.on((t) => {
    if (parent.style.display === 'none') return;
    c.clearRect(0, 0, surface.width, surface.height);
    for (const actor of players) actor.draw(c, Math.max(t - start, 0), isRecord(look) ? look : {});
  });
}
