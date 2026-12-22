import { twinkle } from './food.ts';
import { pane } from './places.ts';
import { each, oval, path, place, poly, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

const GOLD = '#E7B23A';

/** A streak of light that sweeps across a shiny thing once it turns. */
const sweep = (p: Pen, d: string): string => p.lit(p.moving('shine', p.fill(path(d), '#fff', 'opacity:.35')));

export function coin(p: Pen): string {
  const face = p.n % 2 === 0 ? GOLD : p.a;
  return (
    p.shadow(120, 140) +
    p.body(oval(124, 120, 82), p.darker(face, 26)) +
    p.body(oval(116, 116, 82), face) +
    p.fill(oval(116, 116, 62), p.darker(face, 10)) +
    `<circle cx="116" cy="116" r="62" style="fill:none;stroke:${p.lighter(face, 30)};stroke-width:4;stroke-dasharray:3 7"/>` +
    p.fill(path('M116 76c-22 0-30 14-30 24 0 26 54 16 54 40 0 12-10 22-24 22-14 0-26-6-30-16'), 'none') +
    p.line('M100 92c4-8 10-12 18-12 10 0 18 6 18 14M98 140c4 8 12 12 20 12 10 0 18-6 18-14M116 70v12M116 150v12', p.lighter(face, 40), 9) +
    p.line('M100 104c0 22 36 12 36 34', p.lighter(face, 40), 9) +
    p.glint('M54 98q12-40 52-52', 9, 0.45) +
    sweep(p, 'M70 190L150 40h24L94 190z')
  );
}

export function chip(p: Pen): string {
  const face = p.n % 2 === 0 ? GOLD : p.a;
  return (
    p.shadow(120, 170, 196) +
    p.body(path('M40 150v22c0 14 36 26 80 26s80-12 80-26v-22z'), p.darker(face, 24)) +
    each(9, (i) => p.fill(rect(48 + i * 17, 160 + Math.abs(4 - i) * 1.5, 6, 22 - Math.abs(4 - i)), p.darker(face, 38))) +
    p.body(oval(120, 150, 80, 26), face) +
    p.fill(oval(120, 150, 58, 18), p.darker(face, 10)) +
    p.glint('M62 142q24-14 60-16', 6, 0.45) +
    twinkle(p, 176, 120, 0.8)
  );
}

export function cash(p: Pen): string {
  const bill = (color: string): string =>
    p.body(rect(-84, -46, 168, 92, 8), color) +
    p.fill(rect(-74, -36, 148, 72, 5), 'none') +
    `<rect x="-74" y="-36" width="148" height="72" rx="5" style="fill:none;stroke:${p.darker(color, 22)};stroke-width:3"/>` +
    p.fill(oval(0, 0, 22, 26), p.lighter(color, 30)) +
    p.fill(oval(-56, -20, 8), p.lighter(color, 30)) +
    p.fill(oval(56, 20, 8), p.lighter(color, 30));
  const green = '#5E9E6E';
  return (
    p.shadow(120, 190) +
    place(118, 140, bill(p.darker(green, 10)), 1, -14) +
    place(122, 128, bill(green), 1, 4) +
    p.lit(p.body(rect(104, 70, 30, 116, 4), p.b) + p.fill(rect(104, 70, 30, 10), p.darker(p.b, 20))) +
    twinkle(p, 196, 76)
  );
}

export function card(p: Pen): string {
  return (
    p.shadow(120, 190) +
    place(120, 124, p.body(rect(-92, -58, 184, 116, 14), p.a) +
      p.fill(path('M-92-6c60-30 120 26 184-6v64h-184z'), p.darker(p.a, 14)) +
      p.body(rect(-70, -30, 34, 26, 5), GOLD) +
      p.line('M-70-17h34M-53-30v26', p.darker(GOLD, 25), 2) +
      p.bars(-70, 14, [40, 40, 40], p.paper, 8, 0).replace(/x="-70"/g, 'x="-70"') +
      p.bars(-70, 14, [36], p.paper, 8) +
      p.bars(-26, 14, [36], p.paper, 8) +
      p.bars(18, 14, [36], p.paper, 8) +
      p.bars(-70, 34, [60], p.lighter(p.a, 40), 7) +
      p.fill(oval(60, -34, 14), p.b, 'opacity:.9') +
      p.fill(oval(74, -34, 14), p.lighter(p.b, 30), 'opacity:.8') +
      p.lit(p.moving('shine', p.fill(path('M-30 58L30-58h26L-4 58z'), '#fff', 'opacity:.3'))), 1, -6)
  );
}

export function wallet(p: Pen): string {
  return (
    p.shadow(120, 190) +
    p.lit(place(132, 86, p.body(rect(-56, -34, 112, 68, 9), p.b) + p.body(rect(-42, -18, 20, 16, 3), GOLD), 1, -10)) +
    p.body(rect(30, 86, 180, 120, 18), p.a) +
    p.fill(rect(30, 86, 180, 22, 18), p.darker(p.a, 18)) +
    p.body(path('M120 112h90v56h-90c-12 0-20-8-20-20v-16c0-12 8-20 20-20z'), p.darker(p.a, 12)) +
    p.body(oval(140, 140, 10), GOLD) +
    `<path d="M44 102v92" style="fill:none;stroke:${p.lighter(p.a, 30)};stroke-width:3;stroke-dasharray:6 6"/>` +
    p.glint('M48 98h60', 5, 0.35)
  );
}

export function reader(p: Pen): string {
  const body = p.c;
  return (
    p.shadow(120, 120) +
    p.body(path('M74 30h92c8 0 14 6 14 14v150c0 8-6 14-14 14H74c-8 0-14-6-14-14V44c0-8 6-14 14-14z'), body) +
    p.fill(rect(76, 46, 88, 58, 6), STUFF.glass) +
    p.lit(p.fill(rect(76, 46, 88, 58, 6), '#DDF5E6') + p.fill(oval(120, 74, 16), '#1E9A55') + p.line('M112 74l6 6 12-12', '#fff', 4)) +
    each(12, (i) => p.body(rect(80 + (i % 3) * 28, 118 + Math.floor(i / 3) * 20, 22, 13, 4), p.lighter(body, 20 + (i === 11 ? 20 : 0)))) +
    p.line('M92 22h56', p.darker(body, 20), 6) +
    p.glint('M70 52v110', 5, 0.3)
  );
}

export function vault(p: Pen): string {
  return (
    p.shadow(120, 200) +
    p.body(rect(24, 26, 192, 182, 14), p.darker(STUFF.steel, 18)) +
    p.fill(rect(34, 36, 172, 162, 10), p.darker(STUFF.steel, 30)) +
    p.lit(each(3, (i) => p.fill(oval(120, 117, 92 - i * 18), STUFF.warm, `opacity:${0.25 + i * 0.12}`))) +
    p.body(oval(120, 117, 74), STUFF.steel) +
    p.fill(oval(120, 117, 58), p.darker(STUFF.steel, 10)) +
    p.unlit(p.moving('spin', each(3, (i) => place(120, 117, p.line('M0-44V44', p.darker(STUFF.steel, 45), 9), 1, i * 60)) + p.body(oval(120, 117, 14), p.a))) +
    p.lit(place(120, 117, p.line('M0-44V44M-38-22L38 22M-38 22L38-22', p.darker(STUFF.steel, 45), 9), 1, 40) + p.body(oval(120, 117, 14), p.b)) +
    p.body(rect(196, 80, 16, 26, 4), p.darker(STUFF.steel, 40)) +
    p.body(rect(196, 130, 16, 26, 4), p.darker(STUFF.steel, 40)) +
    p.glint('M58 84q14-30 44-38', 7, 0.45)
  );
}

export function bank(p: Pen): string {
  return (
    p.shadow(120, 210) +
    p.body(poly([[18, 78], [120, 26], [222, 78]]), p.a) +
    p.fill(oval(120, 62, 14, 12), p.paper) +
    p.body(rect(24, 78, 192, 16, 2), p.darker(p.a, 14)) +
    each(5, (i) => p.body(rect(36 + i * 36, 98, 22, 88, 3), p.paper) + p.fill(rect(36 + i * 36, 98, 6, 88), '#000', 'opacity:.08')) +
    each(4, (i) => pane(p, 62 + i * 36, 110, 14, 64)) +
    p.body(rect(16, 186, 208, 12, 2), p.darker(p.a, 14)) +
    p.body(rect(8, 198, 224, 12, 2), p.darker(p.a, 28)) +
    p.lit(p.fill(oval(120, 216, 100, 12), STUFF.glow, 'opacity:.4'))
  );
}

export const MONEY = { coin, chip, cash, card, wallet, reader, vault, bank };
