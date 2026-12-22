import { twinkle } from './food.ts';
import { each, oval, path, place, poly, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

export function bag(p: Pen): string {
  const kraft = p.n % 2 === 0;
  const color = kraft ? STUFF.kraft : p.a;
  return (
    p.shadow(120, 150) +
    p.line('M90 74c0-40 60-40 60 0', p.darker(color, 35), 8) +
    p.lit(p.body(path('M92 70c-4-26 12-40 22-40s14 18 8 40z'), STUFF.warm) + p.body(oval(146, 62, 16, 22), STUFF.leaf)) +
    p.body(path('M60 72h120l10 132H50z'), color) +
    p.fill(path('M180 72l10 132h-26l-6-132z'), '#000', 'opacity:.12') +
    p.fill(rect(84, 114, 72, 46, 8), kraft ? p.a : p.paper) +
    p.fill(oval(120, 137, 14), kraft ? p.paper : p.b) +
    p.glint('M70 86l-6 100', 6, 0.35) +
    twinkle(p, 186, 70)
  );
}

export function parcel(p: Pen): string {
  return (
    p.shadow(120, 180) +
    p.body(path('M40 96l80-30 80 30v100l-80 18-80-18z'), STUFF.kraft) +
    p.fill(path('M120 114v100l80-18V96z'), '#000', 'opacity:.14') +
    p.body(path('M40 96l80 18 80-18-80-30z'), p.lighter(STUFF.kraft, 18)) +
    p.fill(path('M74 84l80 18v22l-14 4v-20L60 90z'), p.a) +
    p.fill(rect(140, 150, 46, 30, 4), p.paper) +
    p.bars(146, 158, [32, 20], p.darker(STUFF.kraft, 40), 6, 11) +
    p.lit(p.fill(rect(140, 150, 46, 30, 4), STUFF.glow, 'opacity:.4')) +
    twinkle(p, 196, 80)
  );
}

export function gift(p: Pen): string {
  const box = p.a;
  const ribbon = p.b;
  const lid = (y: number): string =>
    p.body(rect(48, y, 144, 30, 6), p.lighter(box, 14)) +
    p.fill(rect(108, y, 24, 30), ribbon) +
    place(120, y, p.body(path('M0 0C-30-36-58-14-36 0z'), ribbon) + p.body(path('M0 0C30-36 58-14 36 0z'), ribbon) + p.body(oval(0, -2, 10, 8), p.darker(ribbon, 15)));
  return (
    p.shadow(120, 170) +
    p.body(rect(58, 110, 124, 98, 6), box) +
    p.fill(rect(150, 110, 32, 98, 6), '#000', 'opacity:.12') +
    p.fill(rect(108, 110, 24, 98), ribbon) +
    p.unlit(lid(84)) +
    p.lit(place(0, 0, lid(42), 1, -8) + each(5, (i) => p.fill(oval(86 + i * 18, 96 - (i % 2) * 14, 4), [STUFF.warm, '#fff', p.b][i % 3] ?? '#fff'))) +
    p.glint('M66 120v70', 6, 0.35)
  );
}

export function ticket(p: Pen): string {
  const teeth = 'l-6.9 9l-6.9-9'.repeat(9);
  return (
    p.shadow(120, 120) +
    place(120, 112, p.body(path(`M-62-94h124v188${teeth}z`), STUFF.sheet) +
      p.bars(-44, -74, [88, 60, 76, 40, 70], '#9AA1AC', 7, 18) +
      p.line('M-46 20h92', '#C9CED6', 3, 'stroke-dasharray:6 6') +
      p.bars(-44, 36, [46], STUFF.ink, 10) +
      p.bars(14, 36, [30], STUFF.ink, 10) +
      p.lit(place(22, 62, `<circle r="26" style="fill:none;stroke:${p.b};stroke-width:5"/>` + p.line('M-11 1l8 8L13-9', p.b, 6), 1, -14)), 1, -4)
  );
}

export function pass(p: Pen): string {
  return (
    p.shadow(120, 120) +
    p.line('M100 16L112 60M140 16L128 60', p.b, 9) +
    p.body(rect(108, 50, 24, 20, 4), STUFF.steel) +
    p.body(rect(58, 62, 124, 148, 14), p.a) +
    p.fill(rect(58, 62, 124, 40, 14), p.darker(p.a, 18)) +
    p.fill(rect(58, 90, 124, 12), p.darker(p.a, 18)) +
    p.fill(oval(120, 132, 24), p.paper) +
    p.fill(oval(120, 126, 9), p.lighter(p.a, 30)) +
    p.fill(path('M104 150c4-14 28-14 32 0z'), p.lighter(p.a, 30)) +
    p.bars(78, 168, [84, 56], p.paper, 8, 16) +
    p.lit(p.fill(path('M58 140L150 62h26L84 210H58z'), '#fff', 'opacity:.22')) +
    p.glint('M66 74h40', 5, 0.4)
  );
}

export function badge(p: Pen): string {
  return (
    p.shadow(120, 90) +
    p.body(path('M92 120L74 206l26-14 14 24 10-84z'), p.b) +
    p.body(path('M148 120l18 86-26-14-14 24-10-84z'), p.darker(p.b, 12)) +
    p.body(oval(120, 100, 62), p.a) +
    p.fill(oval(120, 100, 46), p.paper) +
    p.fill(path('M120 72l9 18 20 3-15 14 4 20-18-10-18 10 4-20-15-14 20-3z'), p.a) +
    p.lit(p.fill(oval(120, 100, 46), STUFF.glow, 'opacity:.45') + p.fill(path('M120 72l9 18 20 3-15 14 4 20-18-10-18 10 4-20-15-14 20-3z'), STUFF.warm)) +
    p.glint('M72 82q10-26 36-34', 7, 0.4)
  );
}

export function shirt(p: Pen): string {
  const v = p.n % 3;
  const body = 'M84 34l-52 28 20 44 20-10v112h96V96l20 10 20-44-52-28c-6 16-20 24-36 24s-30-8-36-24z';
  return (
    p.shadow(120, 140) +
    p.body(path(body), p.a) +
    (v === 1 ? each(4, (i) => p.fill(rect(72, 104 + i * 26, 96, 10), p.paper, 'opacity:.85')) : '') +
    (v === 2 ? p.fill(oval(120, 120, 26), p.b) + p.fill(oval(120, 120, 12), p.paper) : '') +
    p.fill(path('M84 34c6 16 20 24 36 24s30-8 36-24l-8-4c-6 12-16 18-28 18s-22-6-28-18z'), p.darker(p.a, 25)) +
    p.glint('M80 112v80', 6, 0.3) +
    twinkle(p, 176, 60)
  );
}

export function shoe(p: Pen): string {
  return (
    p.shadow(120, 196, 206) +
    p.body(path('M26 190c-6-24 0-42 18-52l40-22 18-34c10-10 26-10 36 0c14 22 34 36 62 44c20 6 22 30 18 46l-4 18H30z'), p.a) +
    p.body(path('M24 180h194l-2 18c0 6-4 10-10 10H32c-6 0-10-4-10-10z'), p.paper) +
    p.fill(rect(24, 194, 194, 6), p.darker(p.paper, 16)) +
    p.fill(path('M138 92c12 18 28 30 50 38l-10 24c-22-6-40-20-54-40z'), p.b) +
    each(4, (i) => p.line(`M${92 + i * 12} ${104 + i * 4}l16 -12`, p.paper, 5)) +
    p.glint('M46 152q26-14 44-28', 6, 0.4) +
    twinkle(p, 214, 120)
  );
}

export function plant(p: Pen): string {
  const v = p.n % 3;
  const leaves = each(7, (i) => {
    const a = -70 + i * 23;
    return place(120, 126, p.body(path('M0 0C-14-18-14-54 0-80C14-54 14-18 0 0z'), i % 2 ? STUFF.leaf : '#57B26E') + p.line('M0-8V-66', '#fff', 2, 'opacity:.3'), 0.85 + (i % 3) * 0.1, a);
  });
  const bloom = place(v === 2 ? 150 : 120, v === 2 ? 52 : 40, each(5, (i) => place(0, 0, p.body(oval(0, -14, 9, 14), p.b), 1, i * 72)) + p.fill(oval(0, 0, 8), STUFF.warm));
  return (
    p.shadow(120, 110) +
    p.moving('sway', leaves + p.lit(bloom)) +
    p.body(path('M78 126h84l-10 84H88z'), v === 1 ? STUFF.kraft : p.a) +
    p.fill(rect(72, 120, 96, 16, 5), p.darker(v === 1 ? STUFF.kraft : p.a, 18)) +
    p.glint('M90 142l4 58', 6, 0.3)
  );
}

/** A wheel at `x`, `y` with radius `r`, its spokes turning. */
export const wheel = (p: Pen, x: number, y: number, r: number): string =>
  p.fill(oval(x, y, r), STUFF.ink) +
  p.fill(oval(x, y, r * 0.64), STUFF.steel) +
  p.moving('spin', p.line(`M${x - r * 0.6} ${y}h${r * 1.2}M${x} ${y - r * 0.6}v${r * 1.2}M${x - r * 0.42} ${y - r * 0.42}l${r * 0.84} ${r * 0.84}`, '#7B8391', 3)) +
  p.fill(oval(x, y, r * 0.18), STUFF.ink);

export function bike(p: Pen): string {
  const frame = 'M64 164L104 104H160L176 164M104 104L120 164H64M120 164L160 104';
  return (
    p.shadow(120, 200) +
    wheel(p, 64, 164, 40) +
    wheel(p, 176, 164, 40) +
    p.line(frame, p.a, 9) +
    p.line('M100 92h18M160 104l-6-22h20', STUFF.ink, 7) +
    p.body(rect(92, 82, 30, 10, 5), STUFF.ink) +
    p.lit(p.fill(poly([[178, 80], [236, 64], [236, 104]]), STUFF.glow, 'opacity:.45')) +
    p.body(oval(176, 82, 7), STUFF.warm)
  );
}

export function van(p: Pen): string {
  return (
    p.shadow(120, 212) +
    p.body(path('M18 186V86c0-10 8-18 18-18h118c8 0 14 4 18 10l30 44c4 6 18 10 18 24v40z'), p.a) +
    p.fill(rect(18, 130, 202, 16), p.b) +
    p.fill(path('M156 80h10l26 40h-36z'), STUFF.glass) +
    p.lit(p.fill(path('M156 80h10l26 40h-36z'), STUFF.warm)) +
    p.fill(rect(34, 84, 104, 36, 6), p.lighter(p.a, 16)) +
    p.bars(48, 96, [70, 40], p.darker(p.a, 18), 8, 13) +
    p.line('M144 72v114', p.darker(p.a, 25), 3) +
    wheel(p, 62, 186, 24) +
    wheel(p, 180, 186, 24) +
    p.lit(p.fill(poly([[220, 150], [240, 140], [240, 172]]), STUFF.glow, 'opacity:.6')) +
    p.body(rect(212, 148, 10, 12, 3), STUFF.warm) +
    p.glint('M30 84h90', 5, 0.35)
  );
}

export function boat(p: Pen): string {
  const sail = p.n % 2 === 0;
  return (
    p.moving(
      'bob',
      (sail
        ? p.line('M118 38v124', STUFF.ink, 6) + p.body(path('M124 42c40 30 56 70 56 112h-56z'), p.paper) + p.body(path('M112 60c-30 24-46 56-50 94h50z'), p.b)
        : p.body(rect(86, 110, 76, 44, 6), p.paper) + p.fill(rect(96, 120, 18, 16, 3), STUFF.glass) + p.fill(rect(122, 120, 18, 16, 3), STUFF.glass) + p.lit(p.fill(rect(96, 120, 18, 16, 3), STUFF.warm) + p.fill(rect(122, 120, 18, 16, 3), STUFF.warm))) +
        p.lit(p.fill(path('M118 38l26 8-26 8z'), p.b)) +
        p.body(path('M34 154h172l-24 40H58z'), p.a) +
        p.fill(rect(40, 160, 160, 8), p.darker(p.a, 25)),
    ) +
    each(3, (i) => p.line(`M${20 + i * 70} ${206 + (i % 2) * 6}q18-8 36 0t36 0`, '#7FB8E8', 5, 'opacity:.8'))
  );
}

export const GOODS = { bag, parcel, gift, ticket, pass, badge, shirt, shoe, plant, bike, van, boat };
