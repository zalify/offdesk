import { easeInOut, listOf, mix, plainText, readingSeconds, within } from './basics.ts';
import { combine, drift, landing } from './motion.ts';
import { centre, fitted, shrink } from './rects.ts';
import type { Rect } from './rects.ts';
import { showScreen } from './screens.ts';
import type { Ctx } from './shell.ts';

/** Lifts a piece out beside its screen at `at`: from where it sits to `to`, large and shadowed. */
export function liftPiece(ctx: Ctx, piece: { thing: import('./things.ts').Thing; from: Rect }, to: Rect, at: number): HTMLElement {
  const el = ctx.put(piece.thing, to, 'contain', ctx.layers.top);
  el.style.filter = `drop-shadow(0 ${(ctx.U * 0.02).toFixed(1)}px ${(ctx.U * 0.04).toFixed(1)}px rgba(0,0,0,.3))`;
  el.setAttribute('data-motif-words', 'piece');
  const [fx, fy] = centre(piece.from);
  const [tx, ty] = centre(to);
  const k0 = piece.from.w / Math.max(1, to.w);
  ctx.pose(el, (t) => {
    const u = easeInOut(within(t, at, at + ctx.beat * 0.5));
    return { x: mix(fx - tx, 0, u), y: mix(fy - ty, 0, u), k: mix(k0, 1, u), o: t < at ? 0 : 1 };
  });
  return el;
}

/** Where a lifted piece goes beside a screen: about 520 px wide, on the side with more room. */
export function liftSpot(ctx: Ctx, screen: Rect, room: Rect, w: number, h: number): Rect {
  const width = Math.min(520 * (ctx.U / 1080), room.w * 0.6);
  const height = (width * h) / Math.max(1, w);
  const rightRoom = room.x + room.w - (screen.x + screen.w);
  const leftRoom = screen.x - room.x;
  const x = rightRoom >= leftRoom ? Math.min(room.x + room.w - width, screen.x + screen.w - width * 0.25) : Math.max(room.x, screen.x - width * 0.75);
  const edge = ctx.U * 0.03;
  return {
    x: Math.max(edge, Math.min(ctx.W - width - edge, x)),
    y: Math.max(edge, Math.min(ctx.H - height - edge, screen.y + screen.h * 0.35)),
    w: width,
    h: height,
  };
}

/** Things slam down, the frame whips to their screen and the line, a piece lifts out and the things fly to it. */
export function slam(ctx: Ctx): void {
  const { W, H, U, beat, B, o } = ctx;
  const things = ctx.things('things', 2).slice(0, 4);
  const side = ctx.layout(['left', 'right']);
  const { words, pictures } = ctx.split(side, 0.42);
  ctx.line(words, ctx.b(2), 'left');
  const n = things.length;
  const size = Math.min(H * 0.5, (W * 0.84) / n);
  const screens = listOf(o['screen']);
  const room = shrink(pictures, U * 0.05);
  const shown = screens.length > 0 ? showScreen(ctx, screens[0], room) : null;
  const target = shown ? shown.rect : fitted(room, 1);
  if (shown) ctx.pose(shown.box, (t) => combine(landing(t, ctx.b(2), beat * 0.35, side === 'left' ? 'right' : 'left', W * 0.6), { o: screens.length > 1 && t >= ctx.b(4) ? 0 : 1 }));
  else {
    const el = ctx.put(ctx.thing(things[0]?.source), target);
    ctx.pose(el, (t) => landing(t, ctx.b(2), beat * 0.35, 'slam', target.w));
  }
  screens.slice(1).forEach((s, i) => {
    const more = showScreen(ctx, s, room);
    const at = ctx.b(4 + i);
    ctx.pose(more.box, (t) => combine(landing(t, at, beat * 0.35, 'slam', more.rect.w), { o: t < at || (i + 2 < screens.length && t >= at + beat) ? 0 : 1 }));
  });
  const [tx, ty] = centre(target);
  things.forEach((thing, i) => {
    const r = { x: (W - n * size) / 2 + i * size, y: (H - size) / 2, w: size, h: size };
    const el = ctx.put(thing, r);
    const [x0, y0] = centre(r);
    const corner = [target.x - size * 0.2, target.x + target.w - size * 0.3][i % 2] ?? 0;
    const cy = target.y + (i < 2 ? -size * 0.1 : target.h - size * 0.4);
    ctx.pose(el, (t) => {
      const away = easeInOut(within(t, ctx.b(2) - beat * 0.15, ctx.b(2.3)));
      const into = screens.length <= 1 ? easeInOut(within(t, ctx.b(4 + i * 0.5), ctx.b(4.5 + i * 0.5))) : 0;
      const k = mix(1, 0.4, away) * mix(1, 0.2, into);
      const x = mix(0, corner + size * 0.2 - x0 + size * 0.3, away) + into * (tx - corner - size * 0.5);
      const y = mix(0, cy + size * 0.2 - y0 + size * 0.3, away) + into * (ty - cy - size * 0.5);
      return combine(landing(t, ctx.b(i * 0.5), beat * 0.35, 'slam', size), { x, y, k, o: 1 - within(t, ctx.b(4.4 + i * 0.5), ctx.b(4.6 + i * 0.5)) * (screens.length <= 1 ? 1 : 0) }, drift(t, i, U * 0.003));
    });
  });
  const carried = ctx.carry();
  if (carried) {
    const s = U * 0.14;
    const el = ctx.put(carried, { x: target.x + target.w - s * 0.7, y: target.y - s * 0.3, w: s, h: s }, 'contain', ctx.layers.top);
    ctx.pose(el, (t) => combine(landing(t, ctx.b(2.5), beat * 0.45, 'drop', H * 0.4), { r: Math.sin(t * 2) * 6 }));
  }
  if (shown && o['lift'] != null) {
    const piece = shown.piece(o['lift']);
    if (piece) {
      const to = liftSpot(ctx, shown.rect, pictures, piece.thing.w, piece.thing.h);
      liftPiece(ctx, piece, to, ctx.b(3));
      const text = plainText(piece.thing.el.textContent ?? '');
      const has = (B - 3) * beat;
      if (text && has < readingSeconds(text)) ctx.said(`shows a lifted piece for ${has.toFixed(1)} s, less than its words take to read: cut words, lift one piece, or give the chapter one more bar.`);
    }
  }
  ctx.around(pictures, target, ctx.b(3));
}
