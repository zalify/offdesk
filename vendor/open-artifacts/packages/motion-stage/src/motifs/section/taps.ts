import { easeOut, listOf, mix, plainText, readingSeconds, within } from './basics.ts';
import { combine, drift, landing } from './motion.ts';
import { centre, grid, shrink } from './rects.ts';
import type { Rect } from './rects.ts';
import { showScreen } from './screens.ts';
import type { Ctx } from './shell.ts';
import { liftPiece, liftSpot } from './slam.ts';

/** Their things ripple in and the carried object taps each in turn; then their screen, its button tapped, a flood and a burst. */
export function taps(ctx: Ctx): void {
  const { W, H, U, beat, B, o } = ctx;
  const items = ctx.things('items', 9).slice(0, 18);
  const side = ctx.layout(['left', 'right', 'top']);
  const { words, pictures } = ctx.split(side, 0.4);
  const said = ctx.line(words, ctx.b(1), side === 'top' ? 'center' : 'left');
  const floods = ctx.b(B - 1.5);
  if (said) ctx.pose(said, (t) => ({ o: 1 - within(t, floods + beat * 0.3, floods + beat * 0.5) }));
  if (o['screen'] != null && o['button'] == null) ctx.said('shows its screen only with button: the piece of it that is tapped.');
  const room = shrink(pictures, U * 0.04);
  const cells = grid(room, items.length, 1, 0.12);
  const [mx, my] = centre(room);
  const tapEnd = B - 2;
  const buttonText = o['button'] == null ? '' : plainText(typeof o['button'] === 'string' && !o['button'].trim().startsWith('<') ? '' : String(o['button']));
  const screenAt = o['screen'] != null ? Math.max(3, Math.floor(tapEnd - 1 - readingSeconds(buttonText || 'Go') / beat)) : tapEnd;
  const order = cells.map((c, i) => ({ i, d: Math.hypot(c.x + c.w / 2 - mx, c.y + c.h / 2 - my) })).sort((a, b) => a.d - b.d);
  const tapped: Rect[] = [];
  items.forEach((thing, i) => {
    const cell = cells[i];
    if (!cell) return;
    const el = ctx.put(thing, cell);
    const ring = order.findIndex((x) => x.i === i);
    const tapAt = ctx.b(1.5 + ring * 0.5);
    if (tapAt < ctx.b(screenAt)) tapped.push(cell);
    ctx.pose(el, (t) => combine(landing(t, ctx.b(0) + ring * beat * 0.06, beat * 0.4, 'pop', cell.w), { k: 1 + 0.12 * Math.sin(within(t, tapAt, tapAt + beat * 0.25) * Math.PI) }, drift(t, i, U * 0.003), { o: (o['screen'] != null || o['button'] != null) && t >= ctx.b(screenAt) ? 1 - within(t, ctx.b(screenAt), ctx.b(screenAt) + beat * 0.3) : 1 }));
    ctx.turn(el, tapAt + beat * 0.1);
  });
  // The carried object hops from thing to thing on the half beats.
  const carried = ctx.carry();
  const s = U * 0.12;
  let buttonSpot: Rect | null = null;
  let buttonEl: HTMLElement | null = null;
  if (o['screen'] != null) {
    const shown = showScreen(ctx, o['screen'], { ...room, w: room.w * 0.6, x: room.x + room.w * 0.05 });
    ctx.pose(shown.box, (t) => landing(t, ctx.b(screenAt), beat * 0.4, 'up', H * 0.5));
    const piece = o['button'] != null ? shown.piece(o['button']) : null;
    if (piece) {
      const to = liftSpot(ctx, shown.rect, room, piece.thing.w, piece.thing.h);
      liftPiece(ctx, piece, to, ctx.b(screenAt + 0.5));
      buttonSpot = to;
      const text = plainText(piece.thing.el.textContent ?? '');
      const has = (B - 1.5 - screenAt - 0.5) * beat;
      if (text && has < readingSeconds(text)) ctx.said(`shows its button for ${has.toFixed(1)} s, less than its words take to read: cut words, or give the chapter one more bar.`);
    }
  } else if (o['button'] != null) {
    const t = ctx.thing(o['button']);
    const to = { x: mx - room.w * 0.2, y: my - room.h * 0.1, w: room.w * 0.4, h: room.h * 0.2 };
    const el = ctx.put(t, to, 'contain', ctx.layers.top);
    buttonEl = el;
    ctx.pose(el, (tt) => landing(tt, ctx.b(screenAt), beat * 0.4, 'pop', to.w));
    buttonSpot = to;
  }
  if (carried) {
    const el = ctx.put(carried, { x: mx - s / 2, y: my - s / 2, w: s, h: s }, 'contain', ctx.layers.top);
    const stops = tapped.map((c) => centre(c));
    ctx.pose(el, (t) => {
      const u = (t - ctx.b(1.5)) / (beat / 2);
      let x = mx;
      let y = my;
      if (u >= 0 && stops.length > 0) {
        const k = Math.min(stops.length - 1, Math.floor(u));
        const [ax, ay] = stops[Math.max(0, k - 1)] ?? [mx, my];
        const [bx, by] = stops[k] ?? [mx, my];
        const hop = easeOut(Math.min(1, (u - k) * 2.5));
        x = mix(ax, bx, k === 0 ? 1 : hop);
        y = mix(ay, by, k === 0 ? 1 : hop) - Math.sin(hop * Math.PI) * s * 0.6;
      }
      if (buttonSpot) {
        const go = easeOut(within(t, ctx.b(tapEnd - 0.5), ctx.b(tapEnd)));
        const [bx, by] = centre(buttonSpot);
        x = mix(x, bx + buttonSpot.w * 0.3, go);
        y = mix(y, by + buttonSpot.h * 0.3, go);
      }
      return combine(landing(t, ctx.b(1), beat * 0.4, 'pop', s), { x: x - mx, y: y - my - s * 0.4, k: 1 - 0.3 * Math.sin(within(t, ctx.b(tapEnd), ctx.b(tapEnd) + beat * 0.25) * Math.PI) });
    });
  }
  // The flood from what was tapped, and the burst.
  const [fx, fy] = buttonSpot ? centre(buttonSpot) : [mx, my];
  const floodAt = floods;
  const flood = document.createElement('div');
  const R = Math.hypot(W, H);
  flood.style.cssText = `position:absolute;left:${fx - R}px;top:${fy - R}px;width:${R * 2}px;height:${R * 2}px;border-radius:50%;background:${typeof o['flood'] === 'string' ? o['flood'] : ctx.ground2};transform:scale(0)`;
  ctx.layers.top.insertBefore(flood, ctx.layers.top.firstChild);
  ctx.on((t) => {
    flood.style.transform = `scale(${easeOut(within(t, floodAt, floodAt + beat * 0.6)).toFixed(4)})`;
  });
  const burst = listOf(o['burst']).length > 0 ? listOf(o['burst']) : o['carry'] != null ? [o['carry']] : [];
  for (let k = 0; k < 12 && burst.length > 0; k++) {
    const size = U * 0.12;
    const el = ctx.put(ctx.thing(burst[k % burst.length], { inList: true }), { x: fx - size / 2, y: fy - size / 2, w: size, h: size }, 'contain', ctx.layers.top);
    const a = (k / 12) * Math.PI * 2;
    ctx.pose(el, (t) => {
      const u = easeOut(within(t, floodAt, floodAt + beat * 1.2));
      return { x: Math.cos(a) * u * W * 0.4, y: Math.sin(a) * u * H * 0.42, k: mix(0.3, 1.1, u), r: u * 120, o: t < floodAt ? 0 : 1 };
    });
  }
  // The button stays over its burst.
  if (buttonEl) ctx.layers.top.appendChild(buttonEl);
}
