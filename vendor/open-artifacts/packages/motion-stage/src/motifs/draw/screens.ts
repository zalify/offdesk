import { twinkle } from './food.ts';
import { each, oval, path, place, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

/** What a screen shows: a few rows of words, a picture block and a button, different for each `n`. */
function feed(p: Pen, x: number, y: number, w: number, h: number): string {
  const v = p.n % 3;
  const pad = w * 0.1;
  if (v === 0)
    return (
      p.fill(rect(x + pad, y + pad, w - pad * 2, h * 0.36, 6), p.lighter(p.b, 50)) +
      p.fill(oval(x + w * 0.34, y + pad + h * 0.2, w * 0.1), p.b, 'opacity:.6') +
      p.bars(x + pad, y + h * 0.56, [w * 0.7, w * 0.5, w * 0.6], '#C7CCD4', 7, 14) +
      p.fill(rect(x + pad, y + h - pad - 18, w - pad * 2, 18, 9), p.a)
    );
  if (v === 1)
    return each(4, (i) =>
      p.fill(oval(x + pad + 9, y + pad + 9 + i * (h - pad * 2) / 4, 9), [p.a, p.b, p.c, p.a][i] ?? p.a) +
      p.bars(x + pad + 24, y + pad + 4 + i * (h - pad * 2) / 4, [w * 0.5, w * 0.32], '#C7CCD4', 6, 10),
    );
  return (
    p.bars(x + pad, y + pad, [w * 0.5], STUFF.ink, 10) +
    each(4, (i) => p.fill(rect(x + pad + i * (w - pad * 2) / 4 + 2, y + h * 0.75 - (20 + ((i * 37) % 4) * 14), (w - pad * 2) / 4 - 6, 20 + ((i * 37) % 4) * 14, 3), i === 3 ? p.a : p.lighter(p.a, 45))) +
    p.fill(rect(x + pad, y + h - pad - 8, w - pad * 2, 3), '#C7CCD4')
  );
}

/** A screen's glow once it turns. */
const glow = (p: Pen, x: number, y: number, w: number, h: number, r: number): string =>
  p.lit(`<rect x="${x - 8}" y="${y - 8}" width="${w + 16}" height="${h + 16}" rx="${r + 8}" style="fill:${p.a};opacity:.18"/>`);

export function phone(p: Pen): string {
  return (
    p.shadow(120, 110) +
    glow(p, 68, 18, 104, 196, 22) +
    p.body(rect(68, 18, 104, 196, 22), STUFF.ink) +
    p.fill(rect(76, 30, 88, 172, 14), STUFF.glass) +
    p.lit(p.fill(rect(76, 30, 88, 172, 14), STUFF.sheet) + feed(p, 76, 44, 88, 150)) +
    p.fill(rect(104, 34, 32, 8, 4), STUFF.ink) +
    p.glint('M80 40l22 -6', 4, 0.3)
  );
}

export function laptop(p: Pen): string {
  return (
    p.shadow(120, 220) +
    glow(p, 44, 40, 152, 112, 10) +
    p.body(rect(44, 40, 152, 112, 10), STUFF.ink) +
    p.fill(rect(52, 48, 136, 96, 4), STUFF.glass) +
    p.lit(p.fill(rect(52, 48, 136, 96, 4), STUFF.sheet) + feed(p, 52, 48, 136, 96)) +
    p.body(path('M20 156h200l-12 26H32z'), STUFF.steel) +
    p.fill(rect(100, 160, 40, 6, 3), p.darker(STUFF.steel, 22)) +
    p.fill(rect(32, 178, 176, 6, 3), p.darker(STUFF.steel, 35))
  );
}

export function browserWindow(p: Pen): string {
  return (
    p.shadow(120, 200) +
    p.body(rect(24, 38, 192, 160, 14), STUFF.sheet) +
    p.fill(path('M24 52c0-8 6-14 14-14h164c8 0 14 6 14 14v16H24z'), p.lighter(p.a, 60)) +
    each(3, (i) => p.fill(oval(42 + i * 16, 53, 5), ['#EF5B5B', '#F2B53A', '#3DBB6A'][i] ?? '#ccc')) +
    p.fill(rect(100, 46, 96, 14, 7), '#fff') +
    p.unlit(p.fill(rect(36, 80, 168, 106, 6), '#EEF0F3') + p.bars(56, 112, [90, 130, 70], '#D4D8DE', 9, 20)) +
    p.lit(feed(p, 34, 76, 172, 116))
  );
}

export function doc(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.body(path('M54 20h96l40 40v152H54z'), STUFF.sheet) +
    p.fill(path('M150 20v40h40z'), p.darker(STUFF.sheet, 14)) +
    p.bars(72, 48, [60], p.a, 10) +
    p.bars(72, 76, [100, 90, 100, 70], '#C7CCD4', 7, 16) +
    p.unlit(p.bars(72, 150, [96, 60], '#C7CCD4', 7, 16)) +
    p.lit(p.line('M72 176c10-14 18-14 24 0s14 14 22 0 16-10 22-4', p.a, 4) + p.fill(rect(70, 146, 104, 18, 4), p.b, 'opacity:.25'))
  );
}

export function chart(p: Pen): string {
  const tall = [44, 70, 56, 96, 132];
  const low = [34, 40, 30, 44, 38];
  const v = p.n % 2;
  return (
    p.shadow(120, 196) +
    p.body(rect(22, 30, 196, 176, 14), STUFF.sheet) +
    p.bars(40, 46, [70], STUFF.ink, 10) +
    each(4, (i) => p.fill(rect(40, 82 + i * 28, 160, 2), '#E3E6EA')) +
    (v === 0
      ? p.unlit(each(5, (i) => p.fill(rect(48 + i * 30, 190 - (low[i] ?? 30), 20, low[i] ?? 30, 4), p.lighter(p.a, 45)))) +
        p.lit(each(5, (i) => p.fill(rect(48 + i * 30, 190 - (tall[i] ?? 30), 20, tall[i] ?? 30, 4), i === 4 ? p.b : p.a)))
      : p.unlit(p.line('M44 168l40-6 40 8 40-4 32 2', p.lighter(p.a, 40), 6)) +
        p.lit(p.fill(path('M44 172l40-28 40 10 40-48 32-30V190H44z'), p.a, 'opacity:.16') + p.line('M44 172l40-28 40 10 40-48 32-30', p.a, 7) + p.fill(oval(196, 76, 8), p.b))) +
    twinkle(p, 200, 60, 0.7)
  );
}

export function chat(p: Pen): string {
  const bubble = (x: number, y: number, w: number, color: string, mine: boolean): string =>
    p.body(path(`M${x} ${y}h${w}a14 14 0 0 1 14 14v18a14 14 0 0 1-14 14H${mine ? x + w - 4 : x + 18}l${mine ? 14 : -18} 14v-14H${x}a14 14 0 0 1-14-14v-18a14 14 0 0 1 14-14z`), color);
  return (
    p.shadow(120, 180) +
    bubble(36, 34, 120, STUFF.sheet, false) +
    p.bars(38, 50, [96, 60], '#C7CCD4', 7, 14) +
    p.unlit(place(140, 128, each(3, (i) => p.fill(oval(-18 + i * 18, 0, 6), '#9AA1AC')))) +
    p.lit(bubble(80, 108, 120, p.a, true) + p.bars(84, 124, [100, 70], p.lighter(p.a, 60), 7, 14)) +
    p.lit(place(66, 180, bubble(0, 0, 80, STUFF.sheet, false) + p.bars(2, 16, [60], '#C7CCD4', 7), 0.8))
  );
}

export function mail(p: Pen): string {
  return (
    p.shadow(120, 200) +
    p.body(rect(26, 74, 188, 132, 10), p.a) +
    p.lit(place(0, -34, p.body(rect(48, 70, 144, 100, 4), STUFF.sheet) + p.bars(66, 90, [80, 108, 60], '#C7CCD4', 7, 16))) +
    p.fill(path('M26 112l94 58 94-58v84c0 6-4 10-10 10H36c-6 0-10-4-10-10z'), p.lighter(p.a, 12)) +
    p.unlit(p.body(path('M26 80c0-4 4-6 8-6h172c4 0 8 2 8 6l-94 70z'), p.darker(p.a, 12))) +
    p.lit(p.body(path('M26 74h188l-94-50z'), p.darker(p.a, 12))) +
    p.lit(place(196, 80, p.fill(oval(0, 0, 18), p.b) + p.bars(-4, -7, [8], '#fff', 14, 0)))
  );
}

export function calendar(p: Pen): string {
  const today = 9 + (p.n % 7);
  return (
    p.shadow(120, 190) +
    p.body(rect(30, 34, 180, 172, 14), STUFF.sheet) +
    p.fill(path('M30 48c0-8 6-14 14-14h152c8 0 14 6 14 14v24H30z'), p.a) +
    each(2, (i) => p.body(rect(70 + i * 86, 22, 14, 26, 6), STUFF.steel)) +
    each(20, (k) => {
      const x = 46 + (k % 5) * 32;
      const y = 88 + Math.floor(k / 5) * 28;
      return k === today ? p.fill(rect(x, y, 20, 18, 4), '#E3E6EA') + p.lit(p.fill(oval(x + 10, y + 9, 15), p.b) + p.line(`M${x + 3} ${y + 9}l5 5 9-10`, '#fff', 4)) : p.fill(rect(x, y, 20, 18, 4), '#E3E6EA');
    })
  );
}

export function task(p: Pen): string {
  return (
    p.shadow(120, 180) +
    p.body(rect(34, 30, 172, 180, 14), STUFF.sheet) +
    p.bars(54, 48, [80], STUFF.ink, 10) +
    each(4, (i) => {
      const y = 80 + i * 32;
      const box = p.body(rect(54, y, 20, 20, 5), '#fff');
      const done = i < 2 ? p.fill(rect(54, y, 20, 20, 5), p.a) + p.line(`M58 ${y + 10}l4 5 8-9`, '#fff', 3) : '';
      const last = i === 2 ? p.lit(p.fill(rect(54, y, 20, 20, 5), p.a) + p.line(`M58 ${y + 10}l4 5 8-9`, '#fff', 3)) : '';
      return box + done + last + p.bars(86, y + 6, [[96, 70, 84, 60][i] ?? 70], i < 2 ? '#D4D8DE' : '#9AA1AC', 8);
    })
  );
}

export function button(p: Pen): string {
  return (
    p.shadow(120, 190, 176) +
    p.lit(`<rect x="22" y="72" width="196" height="96" rx="48" style="fill:${p.a};opacity:.2"/>`) +
    p.fill(rect(34, 92, 172, 80, 40), p.darker(p.a, 30)) +
    p.unlit(p.body(rect(34, 78, 172, 80, 40), p.a) + p.bars(84, 112, [72], p.lighter(p.a, 60), 12)) +
    p.lit(p.body(rect(34, 88, 172, 80, 40), p.lighter(p.a, 8)) + p.line('M96 128l14 14 30-30', '#fff', 10)) +
    place(170, 152, p.body(path('M0 0l0 40 10-10 10 18 8-4-10-18h14z'), '#fff'), 1, -12)
  );
}

export function toggle(p: Pen): string {
  return (
    p.shadow(120, 180, 170) +
    p.unlit(p.body(rect(40, 80, 160, 80, 40), '#C4C9D1') + p.body(oval(80, 120, 32), '#fff')) +
    p.lit(p.body(rect(40, 80, 160, 80, 40), p.a) + p.body(oval(160, 120, 32), '#fff') + p.line('M66 120h22', '#fff', 6)) +
    p.glint('M64 92h70', 4, 0.35)
  );
}

export function search(p: Pen): string {
  return (
    p.shadow(120, 210, 170) +
    p.body(rect(18, 90, 204, 62, 31), STUFF.sheet) +
    place(52, 121, `<circle r="13" style="fill:none;stroke:#9AA1AC;stroke-width:5"/>` + p.line('M9 9l9 9', '#9AA1AC', 5)) +
    p.unlit(p.fill(rect(80, 112, 3, 18), STUFF.ink)) +
    p.lit(p.bars(80, 116, [86], STUFF.ink, 10) + p.fill(rect(170, 112, 3, 18), STUFF.ink)) +
    p.lit(place(0, 0, each(3, (i) => p.fill(rect(40, 168 + i * 18, 160 - i * 30, 10, 5), '#fff', 'opacity:.75'))))
  );
}

export const SCREENS = { phone, laptop, window: browserWindow, doc, chart, chat, mail, calendar, task, button, toggle, search };
