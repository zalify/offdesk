import { twinkle } from './food.ts';
import { wheel } from './goods.ts';
import { each, oval, path, place, poly, rect, STUFF } from './pen.ts';
import type { Pen } from './pen.ts';

export function clock(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.body(oval(120, 116, 86), p.a) +
    p.fill(oval(120, 116, 70), STUFF.sheet) +
    each(12, (i) => place(120, 116, p.fill(rect(-2.5, -64, 5, i % 3 ? 8 : 14, 2), STUFF.ink), 1, i * 30)) +
    p.unlit(p.line('M120 116V72M120 116l28 18', STUFF.ink, 8)) +
    p.lit(p.moving('spin', p.line('M120 116V62', p.b, 6)) + p.line('M120 116l-30 14', STUFF.ink, 8)) +
    p.fill(oval(120, 116, 8), STUFF.ink) +
    p.glint('M58 92q10-30 38-42', 7, 0.4)
  );
}

export function bell(p: Pen): string {
  return (
    p.shadow(120, 140) +
    p.lit(p.line('M48 70q-14 24 0 48M192 70q14 24 0 48M30 58q-22 36 0 72M210 58q22 36 0 72', p.a, 6, 'opacity:.6')) +
    p.moving(
      'hang',
      p.body(oval(120, 34, 12), p.darker(p.a, 18)) +
        p.body(path('M120 40c-36 0-52 28-52 64v40l-18 26h140l-18-26v-40c0-36-16-64-52-64z'), p.a) +
        p.body(oval(120, 186, 18, 14), p.darker(p.a, 22)) +
        p.glint('M86 82q4-20 22-28', 7, 0.45),
    ) +
    p.lit(place(170, 52, p.fill(oval(0, 0, 18), p.b) + p.bars(-3, -8, [6], '#fff', 16, 0)))
  );
}

export function key(p: Pen): string {
  return (
    p.shadow(120, 190) +
    place(120, 120, p.body(oval(-48, 0, 40), p.a) + p.fill(oval(-48, 0, 16), STUFF.sheet) + p.body(path('M-12-11h96v22h-10v18h-16v-18h-12v12h-16v-12h-42z'), p.a) + p.glint('M-74-14q6-16 22-20', 6, 0.45), 1, -24) +
    twinkle(p, 186, 60)
  );
}

export function lock(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.unlit(p.line('M84 104V74a36 36 0 0 1 72 0v30', p.darker(STUFF.steel, 20), 16)) +
    p.lit(p.line('M84 104V74a36 36 0 0 1 72 0v-16', p.darker(STUFF.steel, 20), 16)) +
    p.body(rect(58, 100, 124, 108, 18), p.a) +
    p.fill(oval(120, 144, 14), p.darker(p.a, 40)) +
    p.fill(rect(114, 148, 12, 30, 5), p.darker(p.a, 40)) +
    p.lit(p.fill(oval(120, 144, 14), STUFF.warm)) +
    p.glint('M70 116v70', 6, 0.35)
  );
}

export function shield(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.lit(`<path d="M120 10l90 32v62c0 64-42 102-90 120-48-18-90-56-90-120V42z" style="fill:${p.a};opacity:.18"/>`) +
    p.body(path('M120 22l78 28v54c0 56-36 88-78 104-42-16-78-48-78-104V50z'), p.a) +
    p.fill(path('M120 22l78 28v54c0 56-36 88-78 104z'), '#000', 'opacity:.1') +
    p.unlit(p.fill(oval(120, 108, 22), p.lighter(p.a, 40))) +
    p.lit(p.line('M88 112l22 22 44-46', '#fff', 14)) +
    p.glint('M64 62v52', 6, 0.35)
  );
}

export function gear(p: Pen): string {
  const teeth = each(10, (i) => place(120, 116, p.fill(rect(-14, -88, 28, 30, 6), p.a), 1, i * 36));
  return (
    p.shadow(120, 160) +
    p.moving('spin', teeth + p.body(oval(120, 116, 66), p.a) + p.fill(oval(120, 116, 28), STUFF.sheet) + each(5, (i) => place(120, 116, p.fill(oval(0, -46, 7), p.darker(p.a, 16)), 1, i * 72))) +
    p.lit(place(190, 52, wheel(p, 0, 0, 22), 1)) +
    p.glint('M66 82q12-24 34-32', 7, 0.4)
  );
}

export function bulb(p: Pen): string {
  return (
    p.shadow(120, 80) +
    p.lit(each(3, (i) => p.fill(oval(120, 90, 92 - i * 18), STUFF.glow, `opacity:${0.14 + i * 0.1}`)) + each(8, (i) => place(120, 90, p.line('M0-84v-16', STUFF.warm, 7), 1, i * 45))) +
    p.unlit(p.body(path('M120 26c-36 0-62 26-62 60 0 24 14 38 24 50 6 8 8 16 8 26h60c0-10 2-18 8-26 10-12 24-26 24-50 0-34-26-60-62-60z'), '#E9EEF2')) +
    p.lit(p.body(path('M120 26c-36 0-62 26-62 60 0 24 14 38 24 50 6 8 8 16 8 26h60c0-10 2-18 8-26 10-12 24-26 24-50 0-34-26-60-62-60z'), STUFF.warm)) +
    p.line('M104 160v-36l16 16 16-16v36', p.darker(STUFF.kraft, 30), 4) +
    p.body(rect(90, 160, 60, 40, 8), STUFF.steel) +
    each(3, (i) => p.fill(rect(90, 168 + i * 10, 60, 3), p.darker(STUFF.steel, 22))) +
    p.body(rect(106, 200, 28, 12, 6), STUFF.ink) +
    p.glint('M82 70q6-20 26-28', 7, 0.55)
  );
}

export function book(p: Pen): string {
  return (
    p.shadow(120, 200) +
    p.unlit(p.body(rect(52, 40, 140, 168, 10), p.a) + p.fill(rect(52, 40, 22, 168, 8), p.darker(p.a, 22)) + p.fill(rect(96, 80, 74, 40, 6), STUFF.sheet) + p.bars(106, 92, [54, 34], p.a, 7, 13)) +
    p.lit(
      p.body(path('M120 64c-30-14-66-14-96 0v138c30-14 66-14 96 0z'), STUFF.sheet) +
        p.body(path('M120 64c30-14 66-14 96 0v138c-30-14-66-14-96 0z'), STUFF.sheet) +
        p.fill(path('M120 64v138'), 'none') +
        p.line('M120 64v138', '#C7CCD4', 3) +
        p.bars(38, 86, [66, 56, 66, 40, 60], '#C7CCD4', 6, 16) +
        p.fill(rect(136, 84, 66, 44, 4), p.lighter(p.a, 40)) +
        p.bars(136, 144, [66, 50], '#C7CCD4', 6, 16) +
        p.fill(path('M24 202c30-14 66-14 96 0 30-14 66-14 96 0v8H24z'), p.a),
    )
  );
}

export function note(p: Pen): string {
  return (
    p.shadow(120, 160) +
    place(120, 118, p.body(path('M-74-80h148v120l-40 40h-108z'), '#FFE27A') + p.fill(path('M74 40l-40 40V40z'), '#E2BE46') + p.bars(-56, -54, [96, 112, 80], '#9A7B1E', 8, 22) + p.lit(p.line('M-56 26c14-12 26 10 40-2s26-14 40 2', p.a, 5)), 1, -4) +
    p.fill(rect(98, 30, 44, 14, 3), '#fff', 'opacity:.5')
  );
}

export function folder(p: Pen): string {
  return (
    p.shadow(120, 200) +
    p.body(path('M24 54c0-6 4-10 10-10h56l16 18h100c6 0 10 4 10 10v124c0 6-4 10-10 10H34c-6 0-10-4-10-10z'), p.darker(p.a, 14)) +
    p.unlit(p.body(rect(40, 72, 160, 100, 4), STUFF.sheet)) +
    p.lit(place(0, -30, p.body(rect(48, 78, 144, 100, 4), STUFF.sheet) + p.bars(66, 94, [90, 108, 60], '#C7CCD4', 7, 16), 1, -4)) +
    p.body(path('M18 96c0-6 4-10 10-10h184c6 0 10 4 10 10l-8 100c0 6-4 10-10 10H36c-6 0-10-4-10-10z'), p.a) +
    p.glint('M34 104h80', 5, 0.35)
  );
}

export function mic(p: Pen): string {
  return (
    p.shadow(120, 110) +
    p.lit(p.line('M60 70q-12 28 0 56M180 70q12 28 0 56M40 58q-20 40 0 80M200 58q20 40 0 80', p.a, 6, 'opacity:.6')) +
    p.body(rect(90, 22, 60, 110, 30), STUFF.ink) +
    each(5, (i) => p.fill(rect(96, 40 + i * 16, 48, 4, 2), '#5A606C')) +
    p.line('M70 98a50 50 0 0 0 100 0', STUFF.steel, 9) +
    p.line('M120 148v42M90 196h60', STUFF.steel, 9) +
    p.lit(p.fill(oval(120, 30, 12, 6), STUFF.warm, 'opacity:.7')) +
    p.glint('M100 36v60', 5, 0.35)
  );
}

export function headset(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.line('M54 128v-20a66 66 0 0 1 132 0v20', STUFF.ink, 14) +
    p.body(rect(36, 116, 44, 70, 20), p.a) +
    p.body(rect(160, 116, 44, 70, 20), p.a) +
    p.line('M58 178q0 30 44 30', STUFF.ink, 6) +
    p.body(rect(98, 198, 28, 16, 8), STUFF.ink) +
    p.lit(p.fill(oval(182, 150, 8), '#3DBB6A') + p.line('M218 128q10 22 0 44', p.a, 5, 'opacity:.7'))
  );
}

export function camera(p: Pen): string {
  return (
    p.shadow(120, 200) +
    p.body(path('M78 64l12-20h60l12 20z'), STUFF.ink) +
    p.body(rect(22, 62, 196, 140, 18), p.a) +
    p.fill(rect(22, 96, 196, 72), p.darker(p.a, 14)) +
    p.body(oval(120, 132, 50), STUFF.ink) +
    p.fill(oval(120, 132, 34), STUFF.glass) +
    p.fill(oval(108, 120, 10), '#fff', 'opacity:.4') +
    p.fill(rect(176, 76, 26, 14, 4), STUFF.sheet) +
    p.lit(p.fill(rect(176, 76, 26, 14, 4), STUFF.glow) + each(3, (i) => p.fill(oval(189, 83, 24 + i * 22), STUFF.glow, `opacity:${0.3 - i * 0.09}`)))
  );
}

export function bug(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.unlit(each(6, (i) => p.line(`M${i < 3 ? 76 : 164} ${100 + (i % 3) * 32}l${i < 3 ? -30 : 30} ${-8 + (i % 3) * 10}`, STUFF.ink, 7)) +
      p.line('M100 64l-16-24M140 64l16-24', STUFF.ink, 6) +
      p.body(oval(120, 70, 28, 22), STUFF.ink) +
      p.body(path('M120 82c-40 0-52 34-52 62 0 34 24 60 52 60s52-26 52-60c0-28-12-62-52-62z'), p.a) +
      p.line('M120 86v114', p.darker(p.a, 30), 5) +
      each(4, (i) => p.fill(oval(i < 2 ? 98 : 142, 120 + (i % 2) * 40, 9), p.darker(p.a, 30)))) +
    p.lit(p.body(oval(120, 128, 70), '#E6F6EC') + p.line('M84 130l26 26 48-52', '#1E9A55', 14))
  );
}

export function globe(p: Pen): string {
  return (
    p.shadow(120, 150) +
    p.body(oval(120, 114, 86), p.a) +
    p.moving('drift', p.fill(path('M70 64c20-6 30 8 24 22s-26 10-30 28-24 12-26-2 14-42 32-48zM140 72c22 0 42 22 34 40s-30 2-36 20 6 34-14 40-20-30-10-50 4-50 26-50zM100 170c14-4 26 4 22 14s-22 6-22-14z'), p.lighter(p.a, 40))) +
    `<g style="opacity:.45">${p.line('M34 114h172M120 28v172', '#fff', 2)}<ellipse cx="120" cy="114" rx="40" ry="86" style="fill:none;stroke:#fff;stroke-width:2"/></g>` +
    p.lit(`<ellipse cx="120" cy="114" rx="104" ry="30" transform="rotate(-18 120 114)" style="fill:none;stroke:${p.b};stroke-width:5"/>` + place(204, 82, p.fill(oval(0, 0, 9), p.b))) +
    p.glint('M54 84q14-36 50-46', 8, 0.4)
  );
}

export const TOOLS = { clock, bell, key, lock, shield, gear, bulb, book, note, folder, mic, headset, camera, bug, globe };
export { poly };
