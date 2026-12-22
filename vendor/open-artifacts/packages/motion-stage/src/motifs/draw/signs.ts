import { twinkle } from './food.ts';
import { each, oval, path, place, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

const GOLD = '#E7B23A';

/** A five-pointed star of outer radius `r` around 0, 0. */
export function starPath(r: number, inner = 0.45): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const k = i % 2 ? r * inner : r;
    return `${(Math.cos(a) * k).toFixed(1)} ${(Math.sin(a) * k).toFixed(1)}`;
  });
  return 'M' + pts.join('L') + 'z';
}

const HEART = 'M0 64C-40 36-72 12-72-22c0-24 18-42 40-42 14 0 26 8 32 20 6-12 18-20 32-20 22 0 40 18 40 42 0 34-32 58-72 86z';

export function trophy(p: Pen): string {
  const cup = p.n % 2 === 0 ? GOLD : p.a;
  return (
    p.shadow(120, 140) +
    p.line('M72 58c-40 0-40 56 6 60M168 58c40 0 40 56-6 60', p.darker(cup, 18), 10) +
    p.body(path('M66 34h108v40c0 38-24 64-54 64s-54-26-54-64z'), cup) +
    p.fill(rect(110, 136, 20, 30), p.darker(cup, 24)) +
    p.body(rect(80, 164, 80, 16, 4), p.darker(cup, 12)) +
    p.body(rect(68, 180, 104, 26, 6), STUFF.ink) +
    p.fill(rect(96, 186, 48, 12, 3), GOLD, 'opacity:.8') +
    place(120, 80, p.fill(path(starPath(20)), p.lighter(cup, 50))) +
    p.glint('M80 46v40', 7, 0.5) +
    p.lit(each(6, (i) => place(120 + Math.cos(i) * 96, 60 + Math.sin(i * 2) * 40, p.fill(rect(-4, -8, 8, 16, 2), [p.a, p.b, GOLD][i % 3] ?? GOLD), 1, i * 40))) +
    twinkle(p, 186, 34)
  );
}

export function medal(p: Pen): string {
  const face = p.n % 3 === 1 ? '#C0C6CF' : p.n % 3 === 2 ? '#C9824A' : GOLD;
  return (
    p.shadow(120, 100) +
    p.body(path('M78 16h34l26 82h-34z'), p.a) +
    p.body(path('M162 16h-34l-26 82h34z'), p.b) +
    p.moving('hang', p.body(oval(120, 142, 58), face) + p.fill(oval(120, 142, 42), p.darker(face, 12)) + place(120, 142, p.fill(path(starPath(26)), p.lighter(face, 40))) + p.glint('M80 124q8-22 30-30', 6, 0.5)) +
    twinkle(p, 182, 110)
  );
}

export function star(p: Pen): string {
  return (
    p.shadow(120, 120) +
    p.lit(each(3, (i) => place(120, 118, p.fill(path(starPath(100 + i * 0)), STUFF.glow, `opacity:${0.1 + i * 0.05}`), 1 + i * 0.12, 0))) +
    place(120, 118, p.body(path(starPath(88)), p.a) + p.fill(path(starPath(56)), p.lighter(p.a, 22))) +
    p.glint('M90 72l14-30', 7, 0.5) +
    twinkle(p, 196, 56)
  );
}

export function heart(p: Pen): string {
  return (
    p.shadow(120, 130) +
    p.lit(place(120, 118, p.fill(path(HEART), p.a, 'opacity:.18'), 1.22)) +
    place(120, 118, p.body(path(HEART), p.a)) +
    p.glint('M64 82q8-26 34-28', 8, 0.5) +
    p.lit(each(3, (i) => place(56 + i * 70, 40 + (i % 2) * 20, p.fill(path(HEART), p.b), 0.18, -20 + i * 20)))
  );
}

export function sun(p: Pen): string {
  return (
    p.lit(each(3, (i) => p.fill(oval(120, 116, 100 - i * 14), STUFF.glow, `opacity:${0.15 + i * 0.08}`))) +
    p.moving('spin', each(12, (i) => place(120, 116, p.fill(path('M-8-62L0-92L8-62z'), '#F2A93B'), 1, i * 30))) +
    p.body(oval(120, 116, 54), '#F6C744') +
    p.glint('M84 98q8-20 26-26', 7, 0.5)
  );
}

export function moon(p: Pen): string {
  return (
    p.lit(each(5, (i) => place(40 + ((i * 53) % 160), 36 + ((i * 41) % 150), p.fill(path(starPath(8)), STUFF.glow)))) +
    p.body(path('M150 32a86 86 0 1 0 60 140A72 72 0 0 1 150 32z'), '#F3E3A8') +
    each(3, (i) => p.fill(oval(96 + i * 22, 110 + (i % 2) * 36, 8 + i * 2), '#E2CE86'))
  );
}

export function cloud(p: Pen): string {
  return (
    p.moving('drift', p.body(path('M60 168c-26 0-40-18-40-38s16-36 38-36c4-30 30-50 60-50 30 0 54 20 60 48 24 2 40 18 40 38s-16 38-40 38z'), '#F3F5F8') + p.fill(path('M60 168h118c24 0 40-18 40-38H20c0 20 14 38 40 38z'), '#DDE2E8')) +
    p.unlit(each(4, (i) => p.line(`M${70 + i * 30} 186l-6 18`, '#7FB8E8', 6))) +
    p.lit(place(170, 74, p.body(oval(0, 0, 26), '#F6C744'), 1) + place(0, 0, p.line('M146 50l-10-10M194 50l10-10M170 40V26', '#F2A93B', 6)))
  );
}

export const SIGNS = { trophy, medal, star, heart, sun, moon, cloud };
