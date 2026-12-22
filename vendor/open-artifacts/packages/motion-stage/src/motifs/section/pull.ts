import { drawThings } from '../draw/index.ts';
import { easeInOut, easeOut, listOf, mix, plainText, readingSeconds, within, wordCount } from './basics.ts';
import { combine, landing } from './motion.ts';
import { centre, fitted, shrink } from './rects.ts';
import type { Rect } from './rects.ts';
import { showScreen } from './screens.ts';
import type { Ctx } from './shell.ts';
import { liftPiece, liftSpot } from './slam.ts';

/** Words that can't be read in time, shown as bars where their rows are. */
function asBars(el: HTMLElement, ink: string): void {
  for (const node of [el, ...el.querySelectorAll<HTMLElement>('*')]) {
    if (![...node.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && (c.textContent ?? '').trim() !== '')) continue;
    const s = node.style;
    s.color = 'transparent';
    s.backgroundImage = `linear-gradient(color-mix(in srgb, ${ink} 30%, transparent), color-mix(in srgb, ${ink} 30%, transparent))`;
    s.backgroundSize = '100% 0.55em';
    s.backgroundRepeat = 'repeat-y';
    s.backgroundPosition = '0 0.3em';
    s.backgroundClip = 'content-box';
  }
}

/** A tap, a piece lifting out while a strip rolls, then the swap slams in and the strip snaps back. */
export function pull(ctx: Ctx): void {
  const { U, beat, B, o, palette } = ctx;
  if (o['from'] == null) ctx.fail('pull takes from: the piece that lifts out, a selector in the screen, [x, y, w, h] of a screenshot, or markup.');
  const side = ctx.layout(['left', 'right']);
  const { words, pictures } = ctx.split(side, 0.4);
  ctx.line(words, ctx.b(1), 'left');
  const E = B;
  const lift = B >= 12 ? 3 : 2;
  const swapAt = Math.max(lift + 1, E - 4);
  const stripH = pictures.h * 0.2;
  const room = shrink({ ...pictures, h: pictures.h - stripH }, U * 0.04);
  const shown = o['screen'] != null ? showScreen(ctx, o['screen'], { ...room, w: room.w * 0.62 }) : null;
  const piece = shown ? shown.piece(o['from']) : { thing: ctx.thing(o['from']), from: fitted(shrink(room, room.w * 0.25), 1) };
  if (shown) ctx.pose(shown.box, (t) => landing(t, ctx.b(0), beat * 0.4, 'up', pictures.h * 0.3));
  const textOf = (v: unknown): string => (v == null ? '' : plainText(typeof v === 'string' ? v : v instanceof Element ? v.textContent ?? '' : ''));
  const fromText = piece ? plainText(piece.thing.el.textContent ?? '') : '';
  const swapText = textOf(o['swap']);
  const hush = B < 12 && wordCount(fromText) > 0 && wordCount(swapText) > 0;
  if (hush) ctx.said('shows the words of from as bars, since they and the swap cannot both be read in its time: make one a picture, or give the chapter one more bar.');
  const seen = (E - 1 - lift) * beat;
  if (!o['swap'] && fromText && seen < readingSeconds(fromText)) ctx.said('shows from for less than its words take to read: cut words, or give the chapter one more bar.');
  if (o['swap'] && swapText && (E - 1 - swapAt) * beat < readingSeconds(swapText)) ctx.said(`shows its swap for ${((E - 1 - swapAt) * beat).toFixed(1)} s, less than its words take to read: cut words, or give the chapter one more bar.`);
  let liftedAt: Rect | null = null;
  if (piece) {
    const to = shown ? liftSpot(ctx, shown.rect, room, piece.thing.w, piece.thing.h) : piece.from;
    liftedAt = to;
    if (hush) asBars(piece.thing.el, ctx.ink);
    const el = liftPiece(ctx, piece, to, ctx.b(lift));
    ctx.pose(el, (t) => ({ ...combine(), o: t < ctx.b(lift) ? 0 : 1 - within(t, ctx.b(swapAt) - beat * 0.1, ctx.b(swapAt)) }));
    if (o['swap'] != null) {
      const swap = ctx.put(ctx.thing(o['swap']), to, 'contain', ctx.layers.top);
      swap.setAttribute('data-motif-words', 'piece');
      ctx.pose(swap, (t) => landing(t, ctx.b(swapAt), beat * 0.35, 'slam', to.w));
    }
  }
  // The strip: suns and moons for a number, else their pictures, each word showing its first letter.
  const stripGiven = o['strip'];
  const count = typeof stripGiven === 'number' ? Math.max(3, Math.min(6, Math.round(stripGiven))) : 0;
  const tiles: unknown[] = count > 0 ? Array.from({ length: count * 2 }, (_, i) => (i % 2 ? 'moon' : 'sun')) : listOf(stripGiven);
  if (tiles.length > 0) {
    const size = stripH * 0.86;
    const strip = document.createElement('div');
    strip.style.cssText = `position:absolute;left:${pictures.x}px;top:${pictures.y + pictures.h - stripH}px;width:${pictures.w}px;height:${stripH}px;overflow:hidden`;
    ctx.layers.pictures.appendChild(strip);
    const loop = Math.max(tiles.length, Math.ceil(pictures.w / size) + 2);
    const cells: HTMLElement[] = [];
    for (let k = 0; k < loop * 2; k++) {
      const v = tiles[k % tiles.length];
      const cell = document.createElement('div');
      cell.style.cssText = `position:absolute;left:${k * size * 1.08}px;top:${stripH * 0.07}px;width:${size}px;height:${size}px;border-radius:${size * 0.18}px;background:${ctx.ground2};display:grid;place-items:center;overflow:hidden;font:800 ${size * 0.5}px ${ctx.font};color:${palette.readableOn(ctx.ground2, ['var(--ground)', 'var(--second)', '#fff', '#111'])}`;
      if (v === 'sun' || v === 'moon') {
        const t = ctx.thing(String(drawThings(palette, v, { tile: false, pick: k }, () => undefined)));
        cell.appendChild(t.el);
        t.el.style.cssText += ';width:80%;height:80%';
      } else if (typeof v === 'string' && !/^</.test(v.trim()) && !/\.(png|jpe?g|webp|gif|svg|avif)(@|$)/i.test(v.trim())) cell.textContent = Array.from(plainText(v))[0] ?? '';
      else {
        const t = ctx.thing(v, { inList: true });
        ctx.put(t, { x: 0, y: 0, w: size, h: size }, t.photo ? 'cover' : 'contain', cell);
      }
      strip.appendChild(cell);
      cells.push(cell);
    }
    const snapGiven = o['snap'];
    const snapTo = typeof snapGiven === 'number' ? snapGiven : 0;
    const width = size * 1.08;
    ctx.on((t) => {
      const rolled = easeInOut(within(t, ctx.b(lift), ctx.b(swapAt))) * tiles.length * 0.8 * width;
      const snap = easeOut(within(t, ctx.b(swapAt), ctx.b(swapAt) + beat * 0.4));
      const x = mix(-rolled, -snapTo * width + pictures.w / 2 - size / 2, snap);
      strip.style.transform = `translateX(${x.toFixed(1)}px)`;
      strip.style.opacity = within(t, ctx.b(0), ctx.b(0.5)).toFixed(3);
    });
    if (snapGiven != null && typeof snapGiven !== 'number') {
      const whole = ctx.put(ctx.thing(snapGiven), { x: pictures.x, y: pictures.y + pictures.h - stripH, w: pictures.w, h: stripH }, 'contain', ctx.layers.top);
      ctx.pose(whole, (t) => landing(t, ctx.b(swapAt), beat * 0.35, 'slam', stripH));
      const snapText = textOf(snapGiven);
      if (snapText && o['swap'] && (E - 1 - swapAt) * beat < 0.98 + 0.3 * wordCount(snapText)) ctx.said(`snap holds ${((E - 1 - swapAt) * beat).toFixed(1)} s, less than its reading time.`);
    }
  }
  const carried = ctx.carry();
  if (carried && piece) {
    const s = U * 0.12;
    const [px0, py0] = centre(piece.from);
    const el = ctx.put(carried, { x: px0 - s / 2, y: py0 - s / 2, w: s, h: s }, 'contain', ctx.layers.top);
    const [lx, ly] = liftedAt ? centre(liftedAt) : [px0, py0];
    ctx.pose(el, (t) => {
      const tap = within(t, ctx.b(1), ctx.b(1.25));
      const go = easeInOut(within(t, ctx.b(lift), ctx.b(lift + 0.5)));
      return { ...landing(t, ctx.b(0.5), beat * 0.4, 'pop', s), x: mix(0, lx - px0 + (liftedAt?.w ?? 0) / 2, go), y: mix(s * 0.4, ly - py0 - (liftedAt?.h ?? 0) / 2, go), k: 1 - 0.25 * Math.sin(tap * Math.PI) };
    });
  }
}
