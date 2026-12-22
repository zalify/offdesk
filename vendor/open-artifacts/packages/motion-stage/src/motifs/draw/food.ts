import { each, oval, path, place, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

/** Three short strokes of light at `x`, `y`: a thing catching the light as it turns. */
export const twinkle = (p: Pen, x: number, y: number, k = 1): string =>
  p.lit(place(x, y, p.line('M0-6v-12M9-2l10-8M-9-2l-10-8', '#fff', 5), k));

/** Three wisps that rise from a hot thing once it turns. */
export const steam = (p: Pen, x: number, y: number): string =>
  p.lit(p.moving('rise', each(3, (i) => p.line(`M${x - 22 + i * 22} ${y - (i % 2) * 8}c-10-12 10-20 0-32`, '#fff', 6, 'opacity:.8'))));

const leaf = (p: Pen, x: number, y: number, k: number, degrees: number): string =>
  place(x, y, p.body(path('M0 0C-15-12-17-38 0-56C17-38 15-12 0 0z'), STUFF.leaf) + p.line('M0-6V-46', '#fff', 2, 'opacity:.35'), k, degrees);

const dish = (p: Pen, color = STUFF.sheet): string =>
  p.shadow(120, 190, 200) + p.body(oval(120, 176, 96, 26), color) + p.fill(oval(120, 172, 70, 16), p.darker(color, 8));

const MEALS: ReadonlyArray<(p: Pen) => string> = [
  // noodles
  (p) => p.body(path('M60 168c4-46 116-46 120 0z'), '#F0C04C') + each(5, (i) => p.line(`M${70 + i * 8} ${164 - i * 6}q${50 - i * 6} 20 ${100 - i * 16} 0`, i % 2 ? '#D69A2A' : '#FFE28C', 5)) + p.body(oval(98, 134, 14, 10), '#D6452F') + leaf(p, 140, 132, 0.45, 30),
  // burger
  (p) => p.body(path('M68 166h104c0 8-10 14-52 14s-52-6-52-14z'), '#D8913F') + p.body(rect(66, 146, 108, 18, 8), '#6B3A22') + p.line('M64 144q14 8 28 0t28 0t28 0t28 0', STUFF.leaf, 7) + p.body(path('M66 140c0-40 108-40 108 0z'), '#E7A64B') + each(5, (i) => p.fill(oval(84 + i * 18, 118 + (i % 2) * 6, 3, 2), '#FFF3D0')),
  // salad
  (p) => each(6, (i) => leaf(p, 70 + i * 20, 170, 0.7, -50 + i * 20)) + each(3, (i) => p.body(oval(92 + i * 28, 146 - (i % 2) * 10, 12), '#E0473C')) + p.fill(oval(120, 158, 10, 6), '#F6E27A'),
  // cake slice
  (p) => p.body(path('M70 170V126l100-22v66z'), '#F7E2B8') + p.fill(path('M70 146l100-22v12L70 158z'), p.b) + p.body(path('M70 126l100-22-26-14L70 116z'), p.lighter(p.b, 40)) + p.body(oval(146, 96, 10), '#D6303F'),
  // sushi
  (p) => each(3, (i) => p.body(oval(82 + i * 38, 158, 20, 14), STUFF.ink) + p.fill(oval(82 + i * 38, 154, 15, 9), STUFF.sheet) + p.fill(oval(82 + i * 38, 154, 7, 5), '#F07C5A')),
  // pancakes
  (p) => each(4, (i) => p.body(oval(120, 166 - i * 13, 58, 13), '#D99447')) + p.fill(path('M86 124c10 16 40 22 70 4c-6 18-4 26 4 34c-20-8-44-10-74-38z'), '#8A4416', 'opacity:.85') + p.body(rect(108, 106, 24, 14, 3), '#FFE7A1'),
];

export function plate(p: Pen): string {
  const meal = MEALS[p.n % MEALS.length] ?? MEALS[0];
  return dish(p) + (meal ? meal(p) : '') + steam(p, 120, 100) + twinkle(p, 182, 120, 0.8);
}

export function cup(p: Pen): string {
  const v = p.n % 3;
  if (v === 1)
    return (
      p.shadow(120, 110) +
      p.body(path('M78 70h84l-12 138H90z'), p.a) +
      p.body(rect(70, 54, 100, 20, 6), p.paper) +
      p.body(path('M84 110h72l-4 48H88z'), p.b) +
      p.glint('M92 80l6 116', 6, 0.35) +
      steam(p, 120, 44)
    );
  const tea = v === 2;
  return (
    p.shadow(120, tea ? 170 : 130) +
    (tea ? p.body(oval(120, 196, 84, 14), p.paper) : '') +
    p.line(tea ? 'M168 120c34 0 34 44 0 44' : 'M166 98c40 0 40 64 0 64', p.darker(p.a, 20), 14) +
    p.body(path(tea ? 'M64 108h112c0 52-24 84-56 84s-56-32-56-84z' : 'M66 76h108v104c0 16-12 26-28 26H94c-16 0-28-10-28-26z'), p.a) +
    p.fill(oval(120, tea ? 108 : 76, 56, tea ? 10 : 12), '#5A3420') +
    p.fill(oval(120, tea ? 108 : 76, 40, tea ? 5 : 6), '#8A5634') +
    p.fill(rect(66, tea ? 130 : 120, tea ? 0 : 108, 26), p.b) +
    p.glint(tea ? 'M78 122q2 30 18 50' : 'M80 92v70', 6, 0.35) +
    steam(p, 120, tea ? 84 : 52)
  );
}

export function can(p: Pen): string {
  return (
    p.shadow(120, 110) +
    p.body(path('M74 52c0-10 92-10 92 0v148c0 10-92 10-92 0z'), p.a) +
    p.fill(rect(74, 96, 92, 64), p.b) +
    p.fill(oval(120, 128, 24, 20), p.paper) +
    p.fill(oval(120, 128, 12, 10), p.a) +
    p.body(oval(120, 52, 46, 11), STUFF.steel) +
    p.fill(oval(130, 50, 12, 5), p.darker(STUFF.steel, 30)) +
    p.glint('M88 62v130', 8, 0.35) +
    p.lit(p.moving('rise', each(6, (i) => p.fill(oval(98 + (i * 37) % 46, 34 - (i % 3) * 12, 3 + (i % 2)), '#fff', 'opacity:.7')))) +
    twinkle(p, 172, 62)
  );
}

export function bottle(p: Pen): string {
  const v = p.n % 3;
  const glass = v === 1 ? '#3E7D5C' : v === 2 ? '#8C4A22' : p.a;
  return (
    p.shadow(120, 90) +
    p.body(path('M104 24h32v40c0 12 26 22 26 52v86c0 6-4 10-10 10H88c-6 0-10-4-10-10v-86c0-30 26-40 26-52z'), glass) +
    p.body(rect(100, 16, 40, 16, 4), p.b) +
    p.fill(rect(80, 124, 80, 54, 4), p.paper) +
    p.bars(92, 138, [56, 36], p.b, 8, 16) +
    p.glint('M92 106v90', 7, 0.4) +
    p.lit(p.moving('rise', each(5, (i) => p.fill(oval(104 + (i * 13) % 32, 118 - i * 16, 3), '#fff', 'opacity:.55')))) +
    twinkle(p, 156, 56)
  );
}

export function jar(p: Pen): string {
  const v = p.n % 3;
  const inside = v === 0 ? '#C8314A' : v === 1 ? '#E5A62B' : '#6A9B3A';
  return (
    p.shadow(120, 130) +
    p.body(path('M72 74h96v118c0 12-10 20-22 20H94c-12 0-22-8-22-20z'), '#EAF3F7') +
    p.fill(path('M76 104h88v86c0 10-8 16-18 16H94c-10 0-18-6-18-16z'), inside) +
    p.body(rect(68, 48, 104, 30, 8), p.a) +
    p.fill(rect(68, 60, 104, 6), p.darker(p.a, 22)) +
    p.fill(rect(88, 128, 64, 46, 6), p.paper) +
    p.bars(98, 140, [44, 28], p.a, 7, 14) +
    p.glint('M84 92v100', 7, 0.5) +
    twinkle(p, 176, 50)
  );
}

const FRUITS: ReadonlyArray<(p: Pen) => string> = [
  // apple
  (p) => p.line('M120 70q0-24 12-34', '#6B3A22', 7) + leaf(p, 128, 58, 0.7, 60) + p.body(path('M120 76c-36-24-80-2-76 52c4 50 40 84 76 70c36 14 72-20 76-70c4-54-40-76-76-52z'), '#D9372F') + p.glint('M66 108q8-24 30-30', 8, 0.5),
  // orange with a slice
  (p) => p.body(oval(96, 132, 66), '#F28C1F') + leaf(p, 98, 66, 0.7, 20) + p.body(oval(162, 160, 46), '#F28C1F') + p.fill(oval(162, 160, 38), '#FFF1D6') + each(8, (i) => place(162, 160, p.fill(path('M0-5L-11-32Q0-38 11-32z'), '#FFB44F'), 1, i * 45)) + p.glint('M48 112q8-28 32-38', 8, 0.45),
  // pear
  (p) => p.line('M120 46q2-16 10-24', '#6B3A22', 6) + p.body(path('M120 48c-20 0-24 26-30 48c-10 12-30 30-30 62c0 32 28 52 60 52s60-20 60-52c0-32-20-50-30-62c-6-22-10-48-30-48z'), '#B5C93A') + p.glint('M82 132q2-22 18-32', 7, 0.45),
  // cherries
  (p) => p.line('M120 40q-10 50-40 96M120 40q10 50 44 92', '#5D7A2A', 5) + leaf(p, 124, 44, 0.6, 70) + p.body(oval(80, 156, 34), '#B4162B') + p.body(oval(164, 150, 34), '#C91E33') + p.glint('M62 146q4-16 18-20', 6, 0.5) + p.glint('M146 140q4-16 18-20', 6, 0.5),
  // lemon
  (p) => leaf(p, 120, 70, 0.7, 30) + p.body(path('M40 134c0-36 40-62 80-62s80 26 80 62-40 62-80 62-80-26-80-62z'), '#F5D63D') + p.body(oval(36, 134, 8, 10), '#F5D63D') + p.glint('M66 112q18-22 50-24', 8, 0.45),
  // strawberry
  (p) => p.body(path('M120 204C80 176 54 140 60 104c6-28 38-36 60-28c22-8 54 0 60 28c6 36-20 72-60 100z'), '#E0303F') + each(10, (i) => p.fill(oval(84 + (i % 4) * 24 + (Math.floor(i / 4) % 2) * 12, 112 + Math.floor(i / 4) * 26, 3, 4), '#FFE07A')) + each(5, (i) => place(120, 82, p.fill(path('M0 0L-8-28L8-28z'), STUFF.leaf), 1, -60 + i * 30)),
];

export function fruit(p: Pen): string {
  const one = FRUITS[p.n % FRUITS.length] ?? FRUITS[0];
  return p.shadow(120, 150, 206) + (one ? one(p) : '') + twinkle(p, 184, 70);
}

export const FOOD = { plate, cup, can, bottle, jar, fruit };
export { rect };
