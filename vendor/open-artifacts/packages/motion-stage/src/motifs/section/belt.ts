import { makeLogo } from '../logo.ts';
import { easeOut, listOf, mix, within } from './basics.ts';
import { combine, landing } from './motion.ts';
import { fitted, rectCss, shrink } from './rects.ts';
import type { Rect } from './rects.ts';
import type { Ctx } from './shell.ts';
import { emMeter, fitSize } from './words.ts';

/** The close: belts of their things step and turn, the carried object lands as their logo, the tag follows. */
export function belt(ctx: Ctx): void {
  const { W, H, U, beat, B, o, wide } = ctx;
  const street = o['row'] != null;
  const side = ctx.layout(street ? ['top'] : ['top', 'middle', 'left', 'bottom', 'right']);
  const moved = Math.round((ctx.at - (typeof o['at'] === 'number' ? o['at'] : 0)) / beat);
  const asked = typeof o['mark'] === 'number' && o['mark'] > 0 ? o['mark'] : ctx.lines.length > 0 ? 8 : ctx.end - ctx.at < 2 * beat + 2.98 ? 1 : 2;
  const mark = Math.max(0.5, Math.min(B - 1, asked - moved));
  let tagText = o['tag'] != null ? String(o['tag']) : '';
  if (o['logo'] == null || o['logo'] === '') {
    if (!tagText) ctx.fail("belt takes logo: their logo (an asset's name or SVG), or their name in words.");
    ctx.said("takes logo: their logo (an asset's name or SVG), or their name in words.");
    o['logo'] = tagText;
    tagText = '';
  }
  const at = ctx.b(mark);
  const holds = ctx.end - at;
  if (holds < 2.98) ctx.said(`the logo holds ${holds.toFixed(1)} s and needs 3: lengthen the last chapter.`);

  const down = side === 'left' || side === 'right';
  const along = down ? H : W;
  const across = down ? W : H;
  const gap = U * 0.02;
  const thin = down ? W * 0.2 : H * (wide ? 0.19 : 0.125);
  const rows = wide ? 2 : 4;
  const before = street ? 0 : side === 'middle' ? rows / 2 : side === 'bottom' || side === 'right' ? Math.min(rows, 3) : 0;
  const after = street ? 0 : side === 'middle' ? rows / 2 : before > 0 ? 0 : Math.min(rows, 3);
  const items = street ? listOf(o['row']) : ctx.things('items').map((t) => t.source);
  const lined = ctx.lines.length > 0;

  // How many cells a belt has stepped by `t`: on every beat until the logo when there is a line, then every other beat.
  const stepped = (t: number, from: number): number => {
    // Each step comes in 0.16 s at the start of its beat; the first beat holds still.
    const count = (seconds: number, unit: number): number => {
      const k = Math.floor(seconds / unit);
      return k <= 0 ? 0 : k - 1 + easeOut(Math.min(1, (seconds - k * unit) / 0.16));
    };
    if (t < from) return 0;
    if (!lined) return count(t - from, 2 * beat);
    if (t < at) return count(t - from, beat);
    return count(at - from, beat) + count(t - at + 2 * beat, 2 * beat);
  };
  const lastSteps = Math.ceil(lined ? mark + (ctx.end - at) / (2 * beat) : (ctx.end - ctx.at) / (2 * beat)) + 2;

  const runBelt = (p: number, size: number, way: number, skip: number): void => {
    const n = Math.max(wide ? 3 : 2, Math.min(down ? 5 : 11, Math.round(along / size)));
    const cw = along / n;
    const strip = document.createElement('div');
    strip.setAttribute('data-motif-belt', '1');
    strip.style.cssText = rectCss(down ? { x: p, y: 0, w: size, h: H } : { x: 0, y: p, w: W, h: size }) + 'overflow:hidden';
    ctx.layers.pictures.appendChild(strip);
    const track = document.createElement('div');
    track.style.cssText = 'position:absolute;left:0;top:0;will-change:transform';
    strip.appendChild(track);
    const total = n + lastSteps;
    const start = way > 0 ? 0 : -(total - n) * cw;
    for (let i = 0; i < total; i++) {
      const source = items[(i + skip) % Math.max(1, items.length)];
      if (source == null) break;
      const slot = way > 0 ? i : total - 1 - i;
      const cell = down ? { x: 0, y: slot * cw + gap / 2, w: size, h: cw - gap } : { x: slot * cw + gap / 2, y: 0, w: cw - gap, h: size };
      const el = ctx.put(ctx.thing(source, { inList: true }), cell, 'contain', track);
      const enters = i < n ? ctx.b(0.5 + i * 0.5) : ctx.b((i - n + 1) * (lined ? 1 : 2) + 0.5);
      ctx.turn(el, enters);
    }
    ctx.on((t) => {
      const s = stepped(t, ctx.b(0));
      const shift = start - way * s * cw;
      const rise = 1 - easeOut(within(t, ctx.b(0) - 0.2, ctx.b(0)));
      track.style.transform = down ? `translate(${(rise * size * way).toFixed(1)}px,${shift.toFixed(1)}px)` : `translate(${shift.toFixed(1)}px,${(rise * size * way).toFixed(1)}px)`;
    });
  };

  const spots: number[] = [];
  for (let i = 0; i < before; i++) spots.push(gap + i * (thin + gap));
  for (let i = 0; i < after; i++) spots.push(across - (i + 1) * (thin + gap));
  const sign = ctx.dir === 'left' ? -1 : 1;
  spots.forEach((p, i) => runBelt(p, thin, i % 2 ? -sign : sign, 1 + 5 * i));
  if (street) runBelt(H * 0.6, H * 0.34, sign, 0);

  // The words, between the belts.
  const lo = street ? 0 : before * (thin + gap) + (before > 0 ? 2 * gap : H > W * 1.1 ? H * 0.135 : 70);
  const hi = street ? H * 0.56 - gap : across - after * (thin + gap) - (after > 0 ? 2 * gap : 70);
  const box: Rect = down ? { x: lo + 20, y: H * 0.12, w: hi - lo - 40, h: H * 0.76 } : { x: wide ? 80 : 120, y: lo, w: W - (wide ? 160 : 240), h: hi - lo };
  if (lined) {
    const el = ctx.line(box, ctx.b(1));
    if (el) ctx.pose(el, (t) => ({ o: 1 - within(t, at - beat * 0.5, at - beat * 0.2) }));
  }
  const room = shrink(box, 0, box.h * 0.04);
  const top: Rect = { ...room, h: room.h * (tagText ? 0.62 : 1) };
  const logo = makeLogo(ctx.kit, o['logo'], 'motifs.section');
  if (logo.picture && o['ground'] == null) ctx.said('has no ground, so the ground under the logo is picked with no look at its colors.');
  let logoRect: Rect;
  if (logo.words !== null) {
    const size = fitSize([logo.words], emMeter(ctx.layers.top, ctx.font, 800), top, U * 0.3, 1.04);
    logo.el.style.cssText = rectCss(top) + `display:flex;align-items:${tagText ? 'flex-end' : 'center'};justify-content:center;font:800 ${size.toFixed(1)}px/1.04 ${ctx.font.replace(/"/g, "'")};letter-spacing:-0.02em;color:${ctx.ink};white-space:nowrap`;
    logoRect = top;
  } else {
    logoRect = fitted(shrink(top, top.w * 0.06, top.h * 0.06), logo.w / logo.h);
    logo.el.style.cssText = rectCss(logoRect);
  }
  ctx.layers.words.appendChild(logo.el);
  logo.el.setAttribute('data-motif-logo', '1');
  ctx.pose(logo.el, (t) => landing(t, at, beat * 0.4, 'slam', logoRect.h));
  if (tagText) ctx.words(tagText, { x: room.x, y: room.y + room.h * 0.67, w: room.w, h: room.h * 0.33 }, at + beat, { most: U * 0.1, weight: 700, landing: 'rise', role: 'tag' });

  // The carried object: beside the line, or large in the middle, until it shrinks into the logo.
  const carried = ctx.carry();
  if (carried) {
    const big = lined ? U * 0.24 : Math.min(U * 0.42, box.h * 0.8);
    const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
    const home: Rect = lined ? { x: box.x + box.w - big, y: box.y + box.h - big, w: big, h: big } : { x: mx - big / 2, y: my - big / 2, w: big, h: big };
    const el = ctx.put(carried, home, 'contain', ctx.layers.top);
    const comes = lined ? ctx.b(1) - 0.06 : ctx.b(Math.min(1, mark - 0.6));
    const [lx, ly] = [logoRect.x + logoRect.w / 2, logoRect.y + logoRect.h / 2];
    const [hx, hy] = [home.x + home.w / 2, home.y + home.h / 2];
    ctx.pose(el, (t) => {
      const go = easeOut(within(t, at - beat * 0.4, at));
      return combine(landing(t, comes, beat * 0.4, 'pop', big), { x: mix(0, lx - hx, go), y: mix(0, ly - hy, go), k: mix(1, (U * 0.05) / big, go), o: t >= at ? 0 : 1 });
    });
  }
}
