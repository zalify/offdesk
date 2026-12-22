import type { Kit } from '../../runtime/kit/index.ts';
import type { Palette } from '../palette.ts';
import { finite, mount } from '../stage.ts';
import { joinItems } from '../join.ts';
import { THING_ATTR } from '../draw/index.ts';
import { beatsOf, easeOut, hashOf, isOneOf, isRecord, listOf, pickOne, plainText, readingSeconds, within, wordCount } from './basics.ts';
import { movingGround, PATTERNS, SETS } from './grounds.ts';
import type { SetName } from './grounds.ts';
import { ACROSS, FIRST_JOINS, joinNamed, joinWords, JOIN_NAMES, LONG, makeJoin } from './joins.ts';
import type { Join, JoinDrawing, JoinName } from './joins.ts';
import { combine, landing, life, setPose } from './motion.ts';
import type { Landing, Pose } from './motion.ts';
import { rectCss, shrink, splitFrame } from './rects.ts';
import type { Rect, Side } from './rects.ts';
import { seamKey, SECTION_NAMES } from './reel.ts';
import type { ChapterMemory, Reel, SectionName } from './reel.ts';
import { setInto, thingMaker } from './things.ts';
import type { Thing, ThingMaker } from './things.ts';
import { emMeter, fitSize, setLines } from './words.ts';

export type Options = Record<string, unknown>;

/** What `kit.motifs.section` gives: the chapter's drawing, rendered from its own time. */
export interface Section {
  name: SectionName;
  el: HTMLElement;
  /** Each shot's layer (a place's), for the chapter's own code to move. */
  shots: HTMLElement[];
  /** A free chapter's picture. */
  picture: Element | null;
  join: JoinName | null;
  end: number;
  carry: HTMLElement | null;
  hand: { x: number; y: number; size: number };
  screen: HTMLElement | null;
  render(t: number): void;
}

/** Everything a section's own part needs: its time, its colors, its regions and ways to put things on the stage. */
export interface Ctx {
  kit: Kit;
  palette: Palette;
  name: SectionName;
  o: Options;
  W: number;
  H: number;
  wide: boolean;
  U: number;
  beat: number;
  /** Seconds from the chapter's start where its own beats begin (after the join). */
  at: number;
  /** Its beats from there to its end. */
  B: number;
  /** Seconds at beat `n` of its own. */
  b(n: number): number;
  end: number;
  lines: string[];
  ground: string;
  ground2: string;
  ink: string;
  font: string;
  dir: 'left' | 'right' | 'up' | 'down';
  kind: string;
  style: 'clear' | 'pill';
  layers: { back: HTMLElement; pictures: HTMLElement; words: HTMLElement; top: HTMLElement };
  shots: HTMLElement[];
  picture: Element | null;
  screen: HTMLElement | null;
  said(why: string): void;
  fail(why: string): never;
  thing: ThingMaker;
  /** The things under `key`, at least `least` of them. */
  things(key: string, least?: number): Thing[];
  carry(): Thing | null;
  layout(from: readonly Side[]): Side;
  split(side: Side, share: number): { words: Rect; pictures: Rect };
  /** The chapter's line set in `region`, landing at `at` seconds. */
  line(region: Rect, at: number, align?: 'left' | 'center' | 'right'): HTMLElement | null;
  /** Words of the film's own (a hero figure, a tag, a label) set large in `region`, landing at `at`. */
  words(text: string, region: Rect, at: number, how?: { most?: number; weight?: number; ink?: string; align?: 'left' | 'center' | 'right'; landing?: Landing; role?: string }): HTMLElement;
  put(thing: Thing, place: Rect, how?: 'contain' | 'cover', into?: HTMLElement): HTMLElement;
  /** Moves `el` each frame by the poses `f` gives. */
  pose(el: HTMLElement, f: (t: number) => Partial<Pose>): void;
  /** Its `.flip` parts come on and its `.was` parts go at `at` seconds. */
  turn(el: Element, at: number): void;
  on(f: (t: number) => void): void;
  /** Small pictures of their world gathered in the free room of `room`, landing from `at`. */
  around(room: Rect, avoid: Rect, at: number): void;
}

const SIDES_WIDE: Record<SectionName, readonly Side[]> = {
  place: ['top'],
  slam: ['left', 'right'],
  many: ['left', 'right', 'top', 'bottom'],
  pull: ['left', 'right'],
  taps: ['left', 'right', 'top'],
  hold: ['middle', 'left', 'right', 'top', 'bottom'],
  photos: ['left', 'right', 'top', 'bottom'],
  free: ['left', 'right'],
  belt: ['top', 'middle', 'left', 'bottom', 'right'],
};
const LEAST: Record<SectionName, number> = { place: 3, slam: 6, many: 6, pull: 6, taps: 6, hold: 6, photos: 6, free: 3, belt: 4 };
const SINGLE = ['carry', 'back', 'from', 'swap', 'snap', 'button', 'picture', 'logo'];
const LISTED = ['items', 'things', 'photos', 'row', 'hang', 'burst', 'around', 'strip', 'pile'];

/** Options as the sections read them: one picture where one goes, flat lists where lists go. */
export function tidyOptions(given: Options): Options {
  const o: Options = { ...given };
  const picturesList = (v: unknown): v is string[] => Array.isArray(v) && typeof v[0] === 'string';
  for (const key of SINGLE) {
    const v = o[key];
    if (picturesList(v)) o[key] = v[0];
  }
  for (const key of LISTED) {
    const v = o[key];
    if (!Array.isArray(v)) continue;
    const flat = v.flatMap((x: unknown) => (Array.isArray(x) ? x : [x]));
    o[key] = flat.length === 0 && key !== 'items' && key !== 'things' && key !== 'photos' && key !== 'strip' ? null : flat;
  }
  if (o['burst'] === true) o['burst'] = listOf(given['carry'])[0] ?? null;
  return o;
}

const has = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);
const WORD_INKS = ['var(--ground)', 'var(--second)', '#ffffff', '#111111', '#000000'];

export interface ShellNeeds {
  kit: Kit;
  palette: Palette;
  reel: Reel;
  name: unknown;
  given: unknown;
  build: (name: SectionName, ctx: Ctx) => void;
}

export function makeSection({ kit, palette, reel, name: asked, given, build }: ShellNeeds): Section {
  let o: Options = isRecord(given) ? { ...given } : {};
  let name = asked;
  if (isRecord(name)) {
    o = { ...name };
    name = o['use'];
  }
  const who = 'motifs.section';
  const fail = (why: string): never => {
    throw new Error(`kit.${who}: ${why}`);
  };
  if (!isOneOf(SECTION_NAMES, name)) return fail(`takes a section's name first, one of ${SECTION_NAMES.join(', ')}; it got ${String(name).slice(0, 30)}.`);
  const sn = name;
  o = tidyOptions(o);
  if (Array.isArray(o['shots'])) o['shots'] = o['shots'].map((q: unknown) => (isRecord(q) ? tidyOptions(q) : q));
  for (const key of ['at', 'bars', 'mark']) {
    const v = o[key];
    if (v !== undefined && v !== null && !(typeof v === 'number' && v >= 0 && v <= 64)) fail(`${sn}'s ${key} takes a number from 0 to 64; it got ${String(v).slice(0, 30)}.`);
  }
  const said = (why: string): void => console.error(`kit.${who}: ${sn} ${why}`);
  const beat = reel.beat();
  const { W, H } = kit;
  const wide = W > H * 1.2;
  const U = Math.min(W, H);
  const at0 = typeof o['at'] === 'number' ? o['at'] : 0;
  const start = typeof Reflect.get(kit, 'start') === 'number' ? Number(Reflect.get(kit, 'start')) : 0;
  const first = start + at0 < 0.01;
  if (first) {
    reel.last = null;
    reel.used = [];
    reel.first = sn + ':' + String(o['line'] ?? '');
  }
  const raw = listOf(o['line']).map((x) => plainText(String(x))).filter(Boolean);
  const lines = raw.length > 2 ? [raw[0] ?? '', raw.slice(1).join(' ')] : raw;
  if (raw.length > 2 || (lines.length === 0 && (sn === 'slam' || sn === 'pull' || (sn === 'hold' && o['hero'] == null)))) said('takes line: one whole sentence, or a list of two short ones.');
  const carryKey = typeof o['carry'] === 'string' ? (/data-motif(?:-tile)?="\w+"/.exec(o['carry'])?.[0] ?? o['carry'].slice(0, 80)) : '';
  const seed = hashOf(reel.first + start.toFixed(2) + at0 + sn + carryKey);

  const before = !first ? reel.last : null;
  const PHOTO_ENDS = ['.jpg', '.jpeg', '.webp'];
  const photoLike = (v: unknown): boolean => {
    if (typeof v !== 'string') return false;
    const name = v.trim().toLowerCase();
    return PHOTO_ENDS.some((end) => name.endsWith(end) || name.includes(end + '@'));
  };
  const faces = sn === 'photos' || [o, ...listOf(o['shots'])].some((q) => isRecord(q) && ['items', 'things', 'row', 'hang', 'picture', 'screen', 'strip', 'around'].some((k) => listOf(q[k]).some(photoLike)));
  const crosses = (j: JoinName): boolean => ACROSS.includes(j) && (faces || before?.faces === true);
  const joinGiven = o['join'];
  const joinOpts: Options = isRecord(joinGiven) ? joinGiven : {};
  const namedRaw = typeof joinGiven === 'string' ? joinGiven : typeof joinOpts['name'] === 'string' ? joinOpts['name'] : null;
  const named = namedRaw === null ? null : joinNamed(namedRaw);
  if (namedRaw !== null && named === null) fail(`join takes a name, one of ${JOIN_NAMES.join(', ')}; it got ${namedRaw.slice(0, 30)}.`);
  const joins = joinGiven !== false && at0 === 0 && start > 0.01;
  let join: Join | null = null;
  let joinPick: { name: JoinName; text: string[]; items: string[] } | null = null;
  if (joins) {
    const free = (j: JoinName): boolean => !reel.used.includes(j) && !crosses(j) && !(j === 'fuse' && (sn === 'slam' || before?.name === 'taps'));
    const pool: JoinName[] = [...FIRST_JOINS, ...(sn === 'many' || sn === 'photos' ? (['poke'] as const) : [])].filter(free);
    if (pool.length === 0) {
      const spare = ([sn === 'belt' ? 'minimise' : 'blockIn', 'fuse', 'blockIn', 'minimise', ...(sn === 'belt' ? [] : (['poke', 'tiles', 'split'] as const))] as JoinName[]).find(free);
      pool.push(spare ?? reel.used.slice(-7).find((j) => FIRST_JOINS.includes(j) && !crosses(j)) ?? 'blockIn');
    }
    const auto = named === null || reel.used.includes(named) || crosses(named);
    const picked = auto ? (pool[(seed >>> 4) % pool.length] ?? 'swipe') : named;
    if (auto && named !== null)
      console.error(`kit.${who}: ${sn} arrives by ${picked}${crosses(named) ? `, because ${named} draws across the frame, where people or photos stand` : `, because the film has already used ${named}`}: name another join.`);
    const text = listOf(joinOpts['text']).flatMap((x) => String(x).split('\n')).map((x) => x.trim()).filter(Boolean);
    const words = (picked === 'speak' || picked === 'dock') ? joinWords(picked, text) : { name: picked, why: null };
    if ((picked === 'speak' || picked === 'dock') && text.length === 0) fail(`${picked} takes text: the words it shows, such as text: 'Paid tonight.'.`);
    if (text.length > 2) fail(`text is one or two lines; it got ${text.length}.`);
    if (words.why) console.error('kit.motifs.join: ' + words.why);
    const items = joinItems(words.name, joinOpts, true);
    if (words.name === 'halftone' && !(typeof o['carry'] === 'string' && /\.(png|jpe?g|webp|gif|avif)(@|$)/i.test(o['carry'].trim())))
      console.error('kit.motifs.join: halftone needs a picture in the chapter before: give its <img> data-carry or name it with carry, or pick another join.');
    reel.used.push(words.name);
    joinPick = { name: words.name, text, items };
  }

  // Picks that differ from the chapter before.
  const memory: ChapterMemory = { name: sn, ground: '', kind: '', dir: '', style: '', layout: '', faces };
  const pick = <T extends string>(key: keyof ChapterMemory, from: readonly T[], salt: number): T => {
    const v = o[key];
    let wanted: T | undefined;
    if (v !== undefined && v !== null) {
      if (isOneOf(from, v)) wanted = v;
      else console.warn(`kit.${who}: ${sn}'s ${key} is one of ${from.join(', ')}; one was picked.`);
    }
    const earlier = before ? before[key] : undefined;
    const chosen = pickOne(from, wanted, Math.floor(seed / salt), isOneOf(from, earlier) ? earlier : undefined);
    Reflect.set(memory, key, chosen);
    return chosen;
  };
  const light = (c: string): number => palette.light(c);
  const hues = ['var(--main)', 'var(--accent)', 'var(--second)'];
  const same = (a: string, c: string): boolean => Math.abs(light(a) - light(c)) < 0.04;
  const ground = typeof o['ground'] === 'string' ? o['ground'] : ([0, 1, 2].map((k) => hues[(seed + k) % 3] ?? 'var(--main)').find((c) => !(before && same(before.ground, c))) ?? hues[seed % 3] ?? 'var(--main)');
  memory.ground = ground;
  const ground2 = typeof o['ground2'] === 'string' ? o['ground2'] : (hues.filter((c) => !same(c, ground))[seed % 2] ?? 'var(--ground)');
  const ink = palette.readableOn(ground, WORD_INKS);
  const setAsked = [o, ...listOf(o['shots'])].map((q) => (isRecord(q) ? q : {}));
  for (const q of setAsked) {
    if (isOneOf(SETS, q['back'])) {
      o['set'] = o['set'] ?? q['back'];
      q['back'] = null;
    }
  }
  const asSet = o['set'];
  const setName: SetName | null = isOneOf(SETS, asSet) ? asSet : null;
  if (o['set'] != null && setName === null) said(`has no set ${String(o['set']).slice(0, 30)}: it is one of ${SETS.join(', ')}.`);
  const kind = pick('kind', PATTERNS, 5);
  const dir = pick('dir', ['left', 'right', 'up', 'down'] as const, 11);
  const style = pick('style', ['clear', 'pill'] as const, 23);
  const font = kit.fonts.display || kit.fonts.sans || 'system-ui, sans-serif';
  const sweep = palette.readableOn(ground, [ground2, ...hues.filter((c) => c !== ground && c !== ground2), 'var(--ground)']);
  let makeCarry: (size: number) => HTMLElement | null = () => null;
  if (joinPick)
    join = makeJoin(joinPick.name, { W, H, beat, from: before?.ground ?? 'var(--ground)', to: ground, sweep, ink: palette.readableOn(sweep, WORD_INKS), font, dir, carry: (size) => makeCarry(size), text: joinPick.text, items: joinPick.items });

  const dur = typeof Reflect.get(kit, 'dur') === 'number' ? Number(Reflect.get(kit, 'dur')) : null;
  const bars = typeof o['bars'] === 'number' ? o['bars'] : null;
  const all = beatsOf(dur, bars, beat, at0);
  const moved = join ? Math.max(0, Math.ceil(join.end / beat - 1 - 0.02)) : 0;
  const B = all - moved;
  const at = at0 + moved * beat;
  const least = LEAST[sn];
  if (B < (sn === 'belt' ? 4 : moved ? 7 : 8)) {
    const why = `runs ${sn === 'belt' ? 'a bar' : '2 bars'} or more (${((sn === 'belt' ? 4 : 8) * beat).toFixed(2)} s) after its join; it has ${(B * beat).toFixed(2)} s.`;
    if (B >= least) said(why);
    else fail(`${sn} ${why}`);
  }


  // The stage: the ground, the set or back, the pictures, the words and what goes over all.
  const root = document.createElement('div');
  root.setAttribute('data-motif-section', sn);
  root.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;overflow:hidden`;
  const content = document.createElement('div');
  content.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;overflow:hidden;transform-origin:50% 50%`;
  root.appendChild(content);
  mount(kit, o).appendChild(root);
  const tintInk = setName
    ? light(ground) > 0.6 ? 'color-mix(in srgb, var(--main) 12%, transparent)' : 'color-mix(in srgb, #fff 10%, transparent)'
    : light(ground) > 0.85 ? 'color-mix(in srgb, var(--main) 8%, transparent)' : light(ground) > 0.5 ? 'color-mix(in srgb, #000 6%, transparent)' : 'color-mix(in srgb, #fff 8%, transparent)';
  const groundLayer = movingGround(W, H, ground, setName ?? kind, tintInk);
  content.appendChild(groundLayer.el);
  const layer = (z: number): HTMLElement => {
    const el = document.createElement('div');
    el.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;z-index:${z}`;
    content.appendChild(el);
    return el;
  };
  const layers = { back: layer(1), pictures: layer(2), words: layer(3), top: layer(4) };
  const draws: Array<(t: number) => void> = [];
  const on = (f: (t: number) => void): void => {
    draws.push(f);
  };
  const thing = thingMaker(kit, layers.top, fail, sn);
  const warnedBars = { done: false };
  const things = (key: string, least2 = 0): Thing[] => {
    const v = listOf(o[key]);
    if (v.length < least2) fail(`${sn} takes ${key}: a list of ${least2} or more of their things.`);
    return v.map((x) => {
      const made = thing(x, { inList: true });
      if (made.words !== null) {
        if (!warnedBars.done) {
          warnedBars.done = true;
          said(`shows ${JSON.stringify(made.words.slice(0, 40))} and its like as bars: what comes in numbers takes pictures, and words they asked for go in a line, a hero, the tag or a large hold.`);
        }
        const n = Math.max(1, Math.min(3, Math.ceil(wordCount(made.words) / 2)));
        made.el.innerHTML = `<svg viewBox="0 0 240 240" style="width:100%;height:100%"><rect x="10" y="10" width="220" height="220" rx="28" style="fill:${ground2}"/>${Array.from({ length: n }, (_, i) => `<rect x="40" y="${100 - n * 14 + i * 30}" width="${160 - i * 40}" height="16" rx="8" style="fill:${palette.readableOn(ground2, WORD_INKS)};opacity:.8"/>`).join('')}</svg>`;
        made.w = 240;
        made.h = 240;
      }
      return made;
    });
  };
  const carried = o['carry'] == null ? null : thing(o['carry']);
  carried?.el.setAttribute('data-motif-carry', '1');
  const carry = (): Thing | null => carried;
  if (o['carry'] == null) said('has no carry: give every section the one object the film carries.');
  makeCarry = (size) => (o['carry'] == null ? null : setInto(thing(o['carry']), { x: 0, y: 0, w: size, h: size }));

  const turns: Array<{ at: number; flips: Element[]; was: Element[]; host: Element; pops: Element[] }> = [];
  const turn = (el: Element, at2: number): void => {
    const flips = [...el.querySelectorAll('.flip')];
    const was = [...el.querySelectorAll('.was')];
    const pops = flips.filter((f) => !f.hasAttribute('data-soft'));
    turns.push({ at: at2, flips, was, host: el, pops });
  };
  const lives = (): Element[] => [...content.querySelectorAll('[data-life]')];
  let living: Element[] | null = null;

  const ems = emMeter(layers.top, font, 800);
  const wordsAt = (text: string, region: Rect, at2: number, how: Parameters<Ctx['words']>[3] = {}): HTMLElement => {
    const most = how.most ?? U * 0.3;
    const size = fitSize([text], ems, region, most, 1.04, 0, Math.min(most, U * 0.07));
    const set = setLines([text], ems, region, size, { font, ink: how.ink ?? ink, align: how.align ?? 'center', pill: null, weight: how.weight ?? 800 });
    set.el.setAttribute('data-motif-words', how.role ?? 'words');
    layers.words.appendChild(set.el);
    const landingHow = how.landing ?? 'slam';
    set.rows.forEach((row, i) => on((t) => setPose(row, combine(landing(t, at2 + i * beat * 0.25, beat * 0.4, landingHow, size)))));
    return set.el;
  };
  const end = at + B * beat;
  const ctx: Ctx = {
    kit, palette, name: sn, o, W, H, wide, U, beat, at, B,
    b: (n) => at + n * beat,
    end,
    lines,
    ground, ground2, ink, font, dir, kind, style,
    layers,
    shots: [],
    picture: null,
    screen: null,
    said,
    fail,
    thing,
    things,
    carry,
    layout(from) {
      const l = pick('layout', from, 3);
      if (wide || l === 'middle') return l;
      return o['layout'] === 'bottom' && from.includes('bottom') ? 'bottom' : 'top';
    },
    split(side, share) {
      return splitFrame(W, H, wide ? side : side === 'middle' ? 'middle' : side === 'bottom' ? 'bottom' : 'top', wide ? share : Math.min(0.36, share));
    },
    line(region, at2, align = 'center') {
      if (lines.length === 0) return null;
      const pill = style === 'pill' ? ground2 : null;
      const inkHere = pill ? palette.readableOn(pill, WORD_INKS) : ink;
      const size = fitSize(lines, (t) => ems(t), region, U * 0.3, pill ? 1.34 : 1.04, pill ? 0.5 : 0, U * 0.07);
      const set = setLines(lines, ems, region, size, { font, ink: inkHere, align, pill, weight: 800 });
      layers.words.appendChild(set.el);
      set.rows.forEach((row, i) => on((t) => setPose(row, combine(landing(t, at2 + i * beat * 0.2, beat * 0.45, 'rise', size)))));
      const text = lines.join(' ');
      const hasTime = end - at2;
      const need = readingSeconds(text);
      if (hasTime < need - 0.02) said(`${JSON.stringify(text.slice(0, 50))} holds ${Math.max(0, hasTime).toFixed(1)} s and needs ${need.toFixed(1)}: give the chapter one more bar, or cut words.`);
      if (size < U * 0.07) said(`${JSON.stringify(text.slice(0, 50))} is too long for its place and sets small: cut words.`);
      return set.el;
    },
    words: wordsAt,
    put(t2, place, how = 'contain', into = layers.pictures) {
      const el = setInto(t2, place, how);
      into.appendChild(el);
      return el;
    },
    pose(el, f) {
      on((t) => setPose(el, combine(f(t))));
    },
    turn,
    on,
    around(room, avoid, at2) {
      const list = things('around');
      if (list.length === 0) return;
      const size = U * 0.13;
      const spots: Rect[] = [];
      for (let y = room.y + size * 0.3; y + size <= room.y + room.h; y += size * 1.25)
        for (let x = room.x + size * 0.3; x + size <= room.x + room.w; x += size * 1.25) {
          const r = { x, y, w: size, h: size };
          const clear = r.x + r.w < avoid.x || r.x > avoid.x + avoid.w || r.y + r.h < avoid.y || r.y > avoid.y + avoid.h;
          if (clear) spots.push(r);
        }
      spots.sort((a, c) => hashOf(`${a.x},${a.y}`) - hashOf(`${c.x},${c.y}`));
      spots.slice(0, Math.min(8, Math.max(list.length, 4))).forEach((spot, i) => {
        const one = list[i % list.length];
        if (!one) return;
        const el = ctx.put(i < list.length ? one : thing(one.source, { inList: true }), spot);
        ctx.pose(el, (t) => combine(landing(t, at2 + i * beat * 0.25, beat * 0.5, 'pop', size), { y: Math.sin(t * 2 + i) * size * 0.04 }));
      });
    },
  };
  // A back of their own behind every section but place, which sets one per shot.
  if (o['back'] != null && sn !== 'place') {
    const back = thing(o['back']);
    if (!(back.el instanceof HTMLDivElement && back.el.dataset['motifSvg'] === '1')) fail(`${sn}'s back takes an SVG of the film's own; a photo goes in photos or hold.`);
    const el = ctx.put(back, { x: -W * 0.03, y: 0, w: W * 1.06, h: H }, 'cover', layers.back);
    const svg = el.querySelector('svg');
    svg?.setAttribute('preserveAspectRatio', 'xMidYMax slice');
    if (svg) {
      svg.style.width = '100%';
      svg.style.height = '100%';
      const inner = el.firstElementChild;
      if (inner instanceof HTMLElement) inner.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    }
    turn(el, ctx.b(Math.max(1.5, B - 3)));
    ctx.pose(el, (t) => ({ x: (within(t, 0, end) - 0.5) * W * 0.04 * (dir === 'right' || dir === 'down' ? 1 : -1), k: 1 + 0.03 * within(t, 0, end) }));
  }

  build(sn, ctx);
  const exit = listOf(o.handOut);
  const hand = { x: finite(exit[0], W / 2), y: finite(exit[1], H / 2), size: finite(exit[2], U * 0.46) };
  if (carried && !root.contains(carried.el)) {
    const { x, y, size } = hand;
    const waiting = ctx.put(carried, { x: x - size / 2, y: y - size / 2, w: size, h: size }, 'contain', layers.top);
    waiting.style.visibility = 'hidden';
  }
  root.setAttribute('data-section', [sn, memory.layout, dir, setName ?? kind, style].join(' '));
  reel.last = memory;

  // Its own join comes on over its start; the next chapter's join, if that chapter is a section, goes over its end.
  const own: JoinDrawing | null = join ? join.make() : null;
  if (own) root.appendChild(own.el);
  let next: { join: Join; drawing: JoinDrawing } | null | undefined;
  const span = dur ?? end;
  const nextAt = seamKey(start + span);
  if (join) reel.seams.set(seamKey(start), join);
  const section: Section = {
    name: sn,
    el: root,
    get shots() {
      return ctx.shots;
    },
    get picture() {
      return ctx.picture;
    },
    join: join?.name ?? null,
    screen: ctx.screen,
    end,
    hand,
    carry: carried?.el ?? null,
    render(t) {
      const expired = dur !== null && end < dur - beat / 2 && t >= end;
      if ((at0 > 0 && t < at0) || expired) {
        root.style.display = 'none';
        return;
      }
      root.style.removeProperty('display');
      groundLayer.render(t);
      for (const draw of draws) draw(t);
      for (const turned of turns) {
        const k = within(t, turned.at, turned.at + beat * 0.3);
        const on2 = t >= turned.at;
        for (const f of turned.flips) {
          if (!(f instanceof SVGElement || f instanceof HTMLElement)) continue;
          f.style.opacity = easeOut(k).toFixed(3);
          if (turned.pops.includes(f)) f.style.transform = `scale(${(on2 ? Math.min(1.25, 0.4 + 1.1 * easeOut(within(t, turned.at, turned.at + beat * 0.2)) - 0.25 * within(t, turned.at + beat * 0.2, turned.at + beat * 0.4)) : 0).toFixed(3)})`;
        }
        for (const w of turned.was) if (w instanceof SVGElement || w instanceof HTMLElement) w.style.opacity = (1 - easeOut(k)).toFixed(3);
        turned.host.classList.toggle('on', on2);
      }
      living ??= lives();
      living.forEach((part, i) => {
        if (part instanceof SVGElement || part instanceof HTMLElement) part.style.transform = life(part.getAttribute('data-life') ?? '', t, i * 0.9);
      });
      if (own) {
        own.draw(t, content);
        own.el.setAttribute('data-motif-join', join && t >= 0 && t < join.end ? 'in' : 'done');
      }
      if (next === undefined) {
        const found = reel.seams.get(nextAt);
        next = found && found !== join ? { join: found, drawing: found.make() } : null;
        if (next) root.appendChild(next.drawing.el);
      }
      if (next) {
        next.drawing.draw(t - span, content);
        next.drawing.el.setAttribute('data-motif-join', t - span >= -next.join.lead && t < span ? 'out' : 'done');
      } else content.style.transform = '';
    },
  };
  for (const el of root.querySelectorAll(`[${THING_ATTR}]`)) el.setAttribute('aria-hidden', 'true');
  return section;
}

export { has, shrink, rectCss };
