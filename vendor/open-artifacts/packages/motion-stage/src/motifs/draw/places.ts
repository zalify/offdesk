import { each, oval, path, place, poly, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

/** A pane of glass: dark until it turns, then warm with a light inside. */
export function pane(p: Pen, x: number, y: number, w: number, h: number, inside = ''): string {
  return (
    p.fill(rect(x - 3, y - 3, w + 6, h + 6, 4), p.darker(p.a, 40)) +
    p.fill(rect(x, y, w, h, 2), STUFF.glass) +
    p.unlit(p.fill(path(`M${x + w * 0.2} ${y + h}L${x + w * 0.55} ${y}h${w * 0.18}L${x + w * 0.38} ${y + h}z`), '#fff', 'opacity:.12')) +
    p.lit(p.fill(rect(x, y, w, h, 2), STUFF.warm) + p.fill(rect(x, y, w, h * 0.3, 2), STUFF.glow) + inside)
  );
}

/** A pool of warm light on the floor in front of `x`, once it turns. */
const pool = (p: Pen, x: number, w = 200): string =>
  p.lit(each(3, (i) => p.fill(oval(x, 214, (w / 2) * (1 - i * 0.25), 18 - i * 4), STUFF.glow, `opacity:${0.18 + i * 0.08}`)));

const door = (p: Pen, x: number, y: number, w: number, color: string): string =>
  p.body(rect(x, y, w, 210 - y, 6), color) + p.fill(oval(x + w - 12, y + (210 - y) * 0.55, 4), STUFF.glow) + p.glint(`M${x + 8} ${y + 10}v${(210 - y) * 0.5}`, 4, 0.35);

export function shop(p: Pen): string {
  const v = p.n % 6;
  const top = 44 + (v % 3) * 12;
  const left = v % 2 === 0;
  const doorX = left ? 46 : 150;
  const glassX = left ? 98 : 46;
  const awnY = 104;
  const awning =
    v % 3 === 0
      ? p.body(path(`M30 ${awnY}h180l10 26H20z`), p.b) + each(8, (i) => p.fill(path(`M${20 + i * 25} ${awnY + 26}h25v4a12.5 9 0 0 1-25 0z`), i % 2 ? p.lighter(p.b, 55) : p.b))
      : v % 3 === 1
        ? p.body(path(`M26 ${awnY}h188l-8 24H34z`), p.b) + each(6, (i) => p.fill(rect(34 + i * 30, awnY + 2, 14, 21), '#fff', 'opacity:.35'))
        : each(3, (i) => p.body(path(`M${30 + i * 62} ${awnY + 28}v-6c0-34 58-34 58 0v6z`), i % 2 ? p.paper : p.b));
  return (
    p.shadow(120, 200) +
    p.body(rect(34, top, 172, 210 - top, 4), p.a) +
    p.fill(rect(34, top, 172, 14, 4), p.darker(p.a, 28)) +
    p.fill(rect(60, top + 18, 120, 24, 6), p.paper) +
    p.bars(72, top + 26, [64, 30], p.darker(p.a, 10), 8, 0) +
    p.lit(p.fill(rect(60, top + 18, 120, 24, 6), STUFF.glow, 'opacity:.55')) +
    awning +
    door(p, doorX, 138, 44, p.c) +
    pane(p, glassX, 140, 96, 52, each(3, (i) => p.fill(oval(glassX + 20 + i * 28, 182, 10, 10), [p.a, p.b, p.c][i] ?? p.a))) +
    p.fill(rect(30, 204, 180, 8, 3), p.darker(p.a, 35)) +
    pool(p, 120)
  );
}

export function house(p: Pen): string {
  const v = p.n % 6;
  const wide = v % 2 === 0;
  const [x0, x1] = wide ? [44, 196] : [62, 178];
  const eave = 112;
  const peak = v % 3 === 2 ? 70 : 48;
  const roof =
    v % 3 === 2
      ? p.body(path(`M${x0 - 12} ${eave}L${x0 + 18} ${peak}H${x1 - 18}L${x1 + 12} ${eave}z`), p.b)
      : p.body(path(`M${x0 - 14} ${eave}L120 ${peak}L${x1 + 14} ${eave}z`), p.b);
  const chimney = v % 2 ? p.body(rect(x1 - 40, peak + 14, 18, 36, 2), p.darker(p.b, 20)) : '';
  const mid = (x0 + x1) / 2;
  return (
    p.shadow(120, x1 - x0 + 30) +
    chimney +
    p.body(rect(x0, eave - 6, x1 - x0, 216 - eave, 3), p.a) +
    roof +
    p.glint(`M${x0 - 4} ${eave - 6}L${(x0 + mid) / 2} ${(eave + peak) / 2 - 6}`, 5, 0.4) +
    door(p, mid - 18, 150, 36, p.c) +
    pane(p, x0 + 12, 128, 34, 34) +
    pane(p, x1 - 46, 128, 34, 34) +
    (v % 3 === 0 ? pane(p, mid - 14, peak + 34, 28, 22) : '') +
    pool(p, mid, 150)
  );
}

export function office(p: Pen): string {
  const v = p.n % 5;
  const top = 26 + v * 8;
  const cols = 3;
  const rows = Math.floor((168 - top) / 30);
  const crown = v % 2 ? p.body(rect(108, top - 22, 6, 22), p.darker(p.c, 10)) + p.lit(p.fill(oval(111, top - 24, 5), '#FF6B5A')) : p.body(rect(82, top - 12, 76, 14, 3), p.darker(p.a, 25));
  return (
    p.shadow(120, 150) +
    crown +
    p.body(rect(66, top, 108, 214 - top, 4), p.a) +
    p.fill(rect(150, top, 24, 214 - top, 4), '#000', 'opacity:.12') +
    each(rows * cols, (k) => {
      const col = k % cols;
      const row = Math.floor(k / cols);
      const lit = (k * 7 + v) % 5 !== 0;
      const x = 78 + col * 30;
      const y = top + 12 + row * 30;
      return lit ? pane(p, x, y, 20, 20) : p.fill(rect(x, y, 20, 20, 2), STUFF.glass);
    }) +
    p.body(rect(98, 178, 44, 36, 3), p.c) +
    p.lit(p.fill(rect(102, 182, 36, 30, 2), STUFF.glow, 'opacity:.8')) +
    pool(p, 120, 120)
  );
}

export function stall(p: Pen): string {
  const v = p.n % 4;
  const stripes = 6;
  const canopy =
    each(stripes, (i) => p.fill(path(`M${30 + i * 30} 70h30l4 26h-38z`), i % 2 ? p.paper : p.b)) +
    p.fill(path('M26 66h188l4 6H22z'), p.darker(p.b, 25)) +
    each(stripes, (i) => p.fill(path(`M${26 + i * 31.3} 96h31.3v3a15.6 10 0 0 1-31.3 0z`), i % 2 ? p.paper : p.b));
  const goods = each(6, (i) =>
    v % 2
      ? p.body(oval(52 + i * 27, 132, 12, 12), [p.a, p.c, STUFF.warm][i % 3] ?? p.a)
      : p.body(rect(40 + i * 28, 118 - (i % 2) * 8, 22, 28 + (i % 2) * 8, 4), [p.c, p.a, STUFF.kraft][i % 3] ?? p.a),
  );
  const bulbs = each(7, (i) => p.fill(oval(34 + i * 29, 110 + (i % 2) * 4, 5), STUFF.warm));
  return (
    p.shadow(120, 196) +
    p.fill(rect(34, 96, 7, 116), STUFF.wood) +
    p.fill(rect(199, 96, 7, 116), STUFF.wood) +
    canopy +
    p.line('M30 106q90 18 180 0', p.darker(p.c, 20), 2) +
    p.lit(bulbs + each(7, (i) => p.fill(oval(34 + i * 29, 110 + (i % 2) * 4, 12), STUFF.glow, 'opacity:.35'))) +
    goods +
    p.body(rect(26, 144, 188, 22, 4), p.a) +
    p.body(rect(36, 166, 168, 44, 3), p.darker(p.a, 18)) +
    p.bars(60, 182, [120, 70], p.lighter(p.a, 40), 7, 13) +
    pool(p, 120, 170)
  );
}

export function stage(p: Pen): string {
  const folds = (x0: number, dir: 1 | -1): string =>
    each(4, (i) => p.fill(rect(x0 + dir * i * 16 - (dir < 0 ? 16 : 0), 30, 16, 150), i % 2 ? p.darker(p.a, 22) : p.a));
  return (
    p.fill(rect(20, 26, 200, 160), p.darker(p.c, 45)) +
    p.unlit(p.fill(rect(20, 26, 200, 160), '#000', 'opacity:.25')) +
    p.lit(
      each(3, (i) => p.fill(poly([[70 + i * 50, 26], [40 + i * 50, 180], [100 + i * 50, 180]]), STUFF.glow, 'opacity:.22')) +
        each(3, (i) => p.fill(oval(70 + i * 50, 184, 36, 8), STUFF.glow, 'opacity:.4')),
    ) +
    folds(20, 1) +
    folds(220, -1) +
    p.body(path('M16 22h208v18c-30 10-60 6-104 6S46 50 16 40z'), p.b) +
    each(5, (i) => p.fill(oval(44 + i * 38, 40, 8, 5), p.darker(p.b, 25))) +
    p.body(rect(10, 180, 220, 24, 3), STUFF.wood) +
    p.fill(rect(10, 180, 220, 5), '#fff', 'opacity:.3') +
    p.fill(rect(10, 204, 220, 8), p.darker(STUFF.wood, 40)) +
    p.lit(p.fill(oval(120, 26, 70, 6), STUFF.glow, 'opacity:.6'))
  );
}

export function seat(p: Pen): string {
  const v = p.n % 3;
  const color = v === 1 ? p.b : p.a;
  return (
    p.shadow(120, 150) +
    p.lit(each(3, (i) => p.fill(oval(120, 120, 80 - i * 18, 86 - i * 18), STUFF.glow, `opacity:${0.12 + i * 0.07}`))) +
    p.body(path('M70 40c0-14 10-22 26-22h48c16 0 26 8 26 22v88H70z'), color) +
    p.fill(path('M84 44c0-8 6-12 14-12h44c8 0 14 4 14 12v74H84z'), p.lighter(color, 14)) +
    p.glint('M90 46v56', 5, 0.35) +
    p.unlit(p.body(path('M76 128h88l-6 -50h-76z'), p.darker(color, 22))) +
    p.lit(p.body(path('M62 132c0-8 6-12 14-12h88c8 0 14 4 14 12v20H62z'), color) + p.glint('M74 128h70', 4, 0.4)) +
    p.body(rect(48, 108, 24, 56, 8), p.c) +
    p.body(rect(168, 108, 24, 56, 8), p.c) +
    p.fill(rect(54, 164, 10, 46), p.darker(p.c, 30)) +
    p.fill(rect(176, 164, 10, 46), p.darker(p.c, 30)) +
    p.fill(rect(40, 204, 160, 8, 4), p.darker(p.c, 40))
  );
}

export function pin(p: Pen): string {
  return (
    p.lit(each(3, (i) => `<ellipse cx="120" cy="206" rx="${30 + i * 26}" ry="${8 + i * 6}" style="fill:none;stroke:${p.a};stroke-width:4;opacity:${0.5 - i * 0.14}"/>`)) +
    p.shadow(120, 60, 208) +
    p.body(path('M120 204C96 168 62 132 62 92a58 58 0 0 1 116 0c0 40-34 76-58 112z'), p.a) +
    p.fill(oval(120, 92, 24), p.paper) +
    p.lit(p.fill(oval(120, 92, 12), p.b)) +
    p.glint('M80 78q8-26 32-34', 7, 0.45)
  );
}

export const PLACES = { shop, house, office, stall, stage, seat, pin };
export { place };
