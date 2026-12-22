import type { Palette } from '../palette.ts';
import { brightness, isRed } from '../tones.ts';
import { FOOD } from './food.ts';
import { GOODS } from './goods.ts';
import { badge, MARK_NAMES } from './marks.ts';
import { MONEY } from './money.ts';
import { makePen, rect } from './pen.ts';
import type { Pen } from './pen.ts';
import { PLACES } from './places.ts';
import { SCREENS } from './screens.ts';
import { SIGNS } from './signs.ts';
import { TOOLS } from './tools.ts';

/** Every thing `draw` can draw, by its name. */
export const DRAWN: Readonly<Record<string, (p: Pen) => string>> = { ...PLACES, ...FOOD, ...GOODS, ...MONEY, ...SCREENS, ...TOOLS, ...SIGNS };
export const DRAWN_NAMES = Object.keys(DRAWN);

/** The attributes that mark a drawn thing in markup, a tile or a bare drawing. */
export const TILE_ATTR = 'data-motif-tile';
export const THING_ATTR = 'data-motif';

const ROLES = ['var(--main)', 'var(--accent)', 'var(--second)'] as const;
const has = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);
const cut = (v: unknown): string => String(v).slice(0, 30);

/** A number that stays the same for one thing of one kind. */
function seedOf(kind: string, n: number): number {
  let s = 2166136261;
  for (const ch of kind + ':' + n) s = Math.imul(s ^ ch.charCodeAt(0), 16777619) >>> 0;
  return s;
}

/** What `kit.motifs.draw(kind, options)` gives: one drawing as markup, or with `n` (or a list of kinds) a list of them. */
export function drawThings(palette: Palette, kind: unknown, given: unknown, say: (why: string) => void): string | string[] {
  const o: Record<string, unknown> = typeof given === 'number' ? { n: given } : given !== null && typeof given === 'object' ? { ...given } : {};
  const asked = Array.isArray(kind) && kind.length > 0 ? kind : [kind];
  const kinds = asked.map((k) => {
    const name = String(k);
    if (has(DRAWN, name)) return name;
    say(`has no ${JSON.stringify(name.slice(0, 30))}, so a note stands in; it draws ${DRAWN_NAMES.join(', ')}.`);
    return 'note';
  });
  const markOf = (key: 'mark' | 'was'): string | null => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v === 'string' && MARK_NAMES.includes(v)) return v;
    say(`${key} is one of ${MARK_NAMES.join(', ')}; it got ${cut(v)}.`);
    return null;
  };
  const mark = markOf('mark');
  const was = markOf('was');
  let count: number | null = null;
  if (o['n'] !== undefined && o['n'] !== null) {
    const n = o['n'];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 40) count = n;
    else {
      say(`n takes a whole number from 1 to 40; it got ${cut(n)}.`);
      count = Math.max(1, Math.min(40, Math.round(Number(n)) || 1));
    }
  }
  const listed = o['colors'] === undefined || o['colors'] === null ? [] : Array.isArray(o['colors']) ? o['colors'] : [o['colors']];
  const colors = listed.filter((c): c is string => {
    const ok = typeof c === 'string' && palette.read(c) !== null;
    if (!ok) say(`colors takes colors such as '#E4572E' or 'var(--main)'; it got ${cut(c)}.`);
    return ok;
  });
  const inks: readonly string[] = colors.length > 0 ? colors : ROLES;
  const tiled = o['tile'] !== undefined && o['tile'] !== null ? Boolean(o['tile']) : (count ?? 1) > 1;
  const turn = o['turn'] === false ? 'never' : o['turn'] === 'off' ? 'off' : 'on';
  const first = typeof o['pick'] === 'number' && Number.isInteger(o['pick']) && o['pick'] >= 0 ? o['pick'] : 0;
  const red = (c: string): boolean => isRed(palette.rgb(c));
  // On a white ground beside black, a strong red stays small: it never fills a thing's body.
  const stark = palette.light('var(--ground)') > 0.85 && ROLES.some((c) => Math.max(...palette.rgb(c)) < 50);
  const calm = inks.find((c) => !red(c)) ?? '#8B919C';

  const one = (i: number): string => {
    const name = kinds[i % kinds.length] ?? 'note';
    const n = first + Math.floor(i / kinds.length);
    const turnIn = (j: number): string => inks[(first + i + j) % inks.length] ?? calm;
    let trio: [string, string, string] = [turnIn(0), turnIn(1), turnIn(2)];
    if (stark && red(trio[0])) trio = [calm, trio[0], trio[2]];
    const base = !red(trio[2]) ? trio[2] : !red(trio[1]) ? trio[1] : 'var(--ground)';
    const dark = brightness(palette.rgb(base)) < 0.3;
    const tile = `color-mix(in srgb, #fff ${dark ? 14 : 62}%, ${base})`;
    const pen = makePen({ n, inks: trio, paper: 'var(--ground)', tiled, dark, seed: seedOf(name, n), turn });
    const draw = DRAWN[name] ?? DRAWN['note'];
    const floor = tiled ? pen.fill(rect(-20, 204, 280, 60), `color-mix(in srgb, #000 ${dark ? 26 : 12}%, ${tile})`) + pen.fill(rect(-20, 204, 280, 4), '#fff', 'opacity:.25') : '';
    const inner = floor + (draw ? draw(pen) : '') + badge(was, 'was') + badge(mark, 'flip');
    if (!tiled) return `<svg aria-hidden="true" ${THING_ATTR}="${name}" data-drawn-thing="${name}" viewBox="0 0 240 240">${inner}</svg>`;
    return (
      `<div ${TILE_ATTR}="${name}" data-drawn-tile="${name}" style="position:relative;width:240px;height:240px;border-radius:26px;overflow:hidden;` +
      `background:${tile};background-image:linear-gradient(165deg,rgba(255,255,255,.24),rgba(255,255,255,0) 50%,rgba(0,0,0,.1));box-shadow:0 6px 16px rgba(0,0,0,.2)">` +
      `<svg aria-hidden="true" viewBox="0 0 240 240" preserveAspectRatio="xMidYMax meet" style="position:absolute;inset:0;width:100%;height:100%;overflow:visible">${inner}</svg></div>`
    );
  };
  if (count === null && !Array.isArray(kind)) return one(0);
  return Array.from({ length: count ?? kinds.length }, (_, i) => one(i));
}
