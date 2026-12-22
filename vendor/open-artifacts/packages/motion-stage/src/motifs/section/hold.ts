import { plainText, within, wordCount } from './basics.ts';
import { combine, drift, landing, leaving } from './motion.ts';
import { fitted, grid, shrink } from './rects.ts';
import type { Rect } from './rects.ts';
import type { Ctx } from './shell.ts';

/** The line, then a hero figure; pictures slide in and change on the beat, or their product large, or two side by side. */
export function hold(ctx: Ctx): void {
  const { W, H, U, beat, B, o, wide } = ctx;
  const items = ctx.things('items');
  const labels = Array.isArray(o['compare']) ? o['compare'].map((x: unknown) => plainText(String(x))) : [];
  const asked = o['compare'] != null;
  const duo = labels.length >= 2 && items.length >= 2;
  if (asked && !duo) ctx.said("compare takes two labels and two items, as compare: ['August', 'Today'] with items: [before, after]; this one shows as a plain hold.");
  if (duo && (labels.length > 2 || items.length > 2)) ctx.said('compare shows the first two items under the first two labels; the rest are left out.');
  if (duo && labels.slice(0, 2).some((x) => wordCount(x) > 2)) ctx.said("compare's labels are a word or two each (up to 4 characters of Chinese or Japanese).");
  const side = ctx.layout(duo ? ['top'] : ['middle', 'left', 'right', 'top', 'bottom']);
  const hero = o['hero'] != null ? String(o['hero']) : null;
  const { words, pictures } = ctx.split(side, duo ? 0.24 : hero && side === 'middle' ? 0.5 : 0.42);
  if (side === 'middle') {
    const lineBox: Rect = hero ? { ...words, h: words.h * 0.4 } : words;
    ctx.line(lineBox, ctx.b(1));
    if (hero) ctx.words(hero, { x: words.x, y: words.y + words.h * 0.42, w: words.w, h: words.h * 0.58 }, ctx.b(2), { role: 'hero' });
  } else if (side === 'left' || side === 'right') {
    const lineBox: Rect = hero ? { ...words, h: words.h * 0.45 } : words;
    ctx.line(lineBox, ctx.b(1), 'left');
    if (hero) ctx.words(hero, { x: words.x, y: words.y + words.h * 0.48, w: words.w, h: words.h * 0.52 }, ctx.b(2), { role: 'hero', align: 'left' });
  } else if (hero) {
    // Over or under the pictures the band is low: the hero number stands beside the line, its full height.
    const gap = U * 0.03;
    ctx.line({ ...words, w: words.w * 0.58 - gap }, ctx.b(1), 'left');
    ctx.words(hero, { ...words, x: words.x + words.w * 0.58 + gap, w: words.w * 0.42 - gap }, ctx.b(2), { role: 'hero', align: 'right' });
  } else ctx.line(words, ctx.b(1));
  const room = shrink(pictures, U * 0.04);
  if (duo) {
    const halves: Rect[] = wide ? [{ ...room, w: room.w / 2 - U * 0.02 }, { ...room, x: room.x + room.w / 2 + U * 0.02, w: room.w / 2 - U * 0.02 }] : [{ ...room, h: room.h / 2 - U * 0.02 }, { ...room, y: room.y + room.h / 2 + U * 0.02, h: room.h / 2 - U * 0.02 }];
    halves.forEach((half, i) => {
      const labelBox: Rect = { ...half, h: Math.min(U * 0.1, half.h * 0.16) };
      const picBox: Rect = { ...half, y: half.y + labelBox.h + U * 0.01, h: half.h - labelBox.h - U * 0.01 };
      const at = ctx.b(i === 0 ? 1 : 2);
      const thing = items[i];
      if (!thing) return;
      const el = ctx.put(thing, fitted(picBox, thing.w / thing.h));
      ctx.pose(el, (t) => landing(t, at, beat * 0.5, 'rise', picBox.h));
      ctx.words(labels[i] ?? '', labelBox, at, { most: U * 0.07, weight: 800, landing: 'rise', role: 'label' });
    });
    return;
  }
  if (o['large'] === true) {
    const each = 2;
    const fits = Math.max(1, Math.floor((B - 1) / each));
    if (items.length > fits) ctx.said(`large shows ${fits} of its ${items.length} items: give the chapter one more bar, or show fewer.`);
    items.slice(0, fits).forEach((thing, i) => {
      const box = fitted(room, thing.w / thing.h);
      const el = ctx.put(thing, box, thing.photo ? 'cover' : 'contain');
      const at = ctx.b(1 + i * each);
      const last = i === Math.min(fits, items.length) - 1;
      ctx.pose(el, (t) => combine(landing(t, at, beat * 0.5, i % 2 ? 'left' : 'right', W * 0.4), last ? {} : leaving(t, at + each * beat - beat * 0.25, beat * 0.25, 'fade', 0), { k: 1 + 0.03 * within(t, at, at + each * beat) }));
    });
    ctx.around(pictures, fitted(room, (items[0]?.w ?? 1) / (items[0]?.h ?? 1)), ctx.b(2));
    return;
  }
  // Pictures slide in on half beats, then each spot changes on the beat.
  const m = Math.min(6, items.length);
  const spots = grid(room, m, 1, 0.14);
  const changes = ctx.b(1 + m * 0.5);
  spots.forEach((spot, k) => {
    const own = items.filter((_, i) => i % m === k);
    own.forEach((thing, j) => {
      const el = ctx.put(thing, spot);
      ctx.pose(el, (t) => {
        const step = t < changes ? 0 : Math.floor((t - changes) / beat) + 1;
        const showing = step % own.length === j;
        const first = j === 0 ? ctx.b(1 + k * 0.5) : changes + (j - 1) * beat;
        return combine(landing(t, first, beat * 0.4, j === 0 ? 'up' : 'pop', spot.h), { o: showing ? 1 : 0 }, drift(t, k, U * 0.004));
      });
      ctx.turn(el, ctx.b(Math.max(2, B - 2)) + k * beat * 0.2);
    });
  });
  const carried = ctx.carry();
  if (carried) {
    const s = U * 0.13;
    const el = ctx.put(carried, { x: room.x + room.w - s, y: room.y, w: s, h: s }, 'contain', ctx.layers.top);
    ctx.pose(el, (t) => combine(landing(t, ctx.b(0.5), beat * 0.5, 'pop', s), { y: Math.sin(t * 2.2) * s * 0.06, r: Math.sin(t * 1.4) * 6 }));
  }
}
