import type { PerformanceArt } from '../../figures/paint.ts';
import type { Kit } from '../../kit/index.ts';
import { seamOf } from '../../scenes/seams.ts';
import { makeLayer } from '../paint.ts';
import { rng } from '../numbers.ts';
import { INK_VARIABLES, contrast, redAlone } from './inks.ts';
import { sheetJoins, type SheetJoin } from './joins.ts';
import { Press, type Box, type Ctx } from './press.ts';
import { along, beatCount, keyed, overshoot, popAt, quartIn, quartInOut, quartOut } from './timing.ts';
import { POSTER_CSS, UPPER_CLASS, WORDS_CLASS, WORLD_CLASS, fitLine, lineSpan, placeLine, printLine, type Face, type PosterLine } from './words.ts';

/** What the poster takes from FX: the painted backdrop, and color and motion helpers. */
export interface PosterFx {
  backdrop(kit: object, options: Record<string, unknown>): {
    paint(draw: (c: Ctx, data: unknown, f: Frame) => void): (data?: unknown) => void;
    thing(name: string, how: Record<string, unknown>, draw: (c: Ctx, o: Record<string, unknown>, f: Frame) => void): (props?: Record<string, unknown>) => void;
  };
  hex(css: string): string;
  rgba(hex: string, a: number): string;
  kick(t: number, hz: number, damp: number): number;
  reseed(seed: number): void;
}

interface Frame {
  W: number;
  H: number;
  px: number;
  T: number;
}
type Call = (...args: unknown[]) => unknown;
type View = { x: number; y: number; z: number };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isCall = (v: unknown): v is Call => typeof v === 'function';
const num = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);
const named = (v: unknown, otherwise: string): string => (typeof v === 'string' && v ? v : otherwise);

/** A thing on a sheet, which a person can move, hide or recolor. */
interface Thing {
  key: string;
  label: string;
  box: Box;
  ink: string;
  on: unknown;
  frame: boolean;
  draw: Call;
  move: Call | null;
}

/** A sheet as the film describes it. */
interface Sheet {
  given: Record<string, unknown>;
  stock: string;
  print: string[][] | null;
  back: Call | null;
  set: Call | null;
  over: Call | null;
  front: Call | null;
  act: Call | null;
  init: Call | null;
  things: Thing[];
  words: string;
  world: string;
  label: string;
  cam: Record<string, unknown>;
  join: { kind: string; how: Record<string, unknown> } | null;
  dive: { at: [number, number]; zoom: number } | null;
  from: { at: [number, number]; zoom: number } | null;
}

function zoomTo(v: unknown): { at: [number, number]; zoom: number } | null {
  if (!isObject(v) || !Array.isArray(v['at'])) return null;
  return { at: [num(v['at'][0], 0), num(v['at'][1], 0)], zoom: num(v['zoom'], 9) };
}

function readSheet(given: unknown): Sheet {
  const o = isObject(given) ? given : {};
  const call = (name: string): Call | null => {
    const f = o[name];
    return isCall(f) ? (...args) => Reflect.apply(f, o, args) : null;
  };
  const things: Thing[] = [];
  if (isObject(o['things']))
    for (const [key, raw] of Object.entries(o['things'])) {
      if (!isObject(raw) || !isCall(raw['draw'])) continue;
      const draw = raw['draw'];
      const move = raw['move'];
      const b = Array.isArray(raw['box']) ? raw['box'] : [];
      things.push({
        key,
        label: named(raw['label'], key),
        box: [num(b[0], 0), num(b[1], 0), num(b[2], 100) || 100, num(b[3], 100) || 100],
        ink: named(raw['ink'], 'a'),
        on: raw['on'],
        frame: !!raw['frame'],
        draw: (...args) => Reflect.apply(draw, raw, args),
        move: isCall(move) ? (...args) => Reflect.apply(move, raw, args) : null,
      });
    }
  const joinGiven = o['join'];
  const kind = isObject(joinGiven) ? joinGiven['kind'] : joinGiven;
  return {
    given: o,
    stock: named(o['stock'], 'ground'),
    print: o['print'] === false ? null : Array.isArray(o['print']) ? o['print'].map((n) => (Array.isArray(n) ? n.map(String) : [String(n)])) : [['c'], ['a'], ['b'], ['key']],
    back: call('back'),
    set: call('set'),
    over: call('over'),
    front: call('front'),
    act: call('act'),
    init: call('init'),
    things,
    words: typeof o['words'] === 'string' ? o['words'] : '',
    world: typeof o['world'] === 'string' ? o['world'] : '',
    label: named(o['label'], 'Sheet'),
    cam: isObject(o['cam']) ? o['cam'] : {},
    join: typeof kind === 'string' && kind ? { kind, how: isObject(joinGiven) ? joinGiven : {} } : null,
    dive: zoomTo(o['dive']),
    from: zoomTo(o['from']),
  };
}

/** One poster a film: its press, its inks and what the sheets share. */
export function makePoster(filmKit: Kit, fx: PosterFx): Record<string, unknown> {
  const beat = (): number => {
    const shared: unknown = Reflect.get(window, 'W');
    const b = isObject(shared) ? shared['beat'] : undefined;
    return typeof b === 'number' && b > 0 ? b : 0.5;
  };
  const hexes = new Map<string, string>();
  /** A thing's main ink while it is drawn, as a person has refilled it. */
  let refill: [string, string] | null = null;
  let toldInk = false;
  const cssOf = (ink: string): string => {
    if (ink.startsWith('#') || ink.includes('(')) return ink;
    const variable = INK_VARIABLES[ink];
    if (variable) return `var(--${variable})`;
    if (/^[a-z]/i.test(ink) && !/[^\w-]/.test(ink) && getComputedStyle(filmKit.stage).getPropertyValue('--' + ink)) return `var(--${ink})`;
    if (!toldInk) console.error(`poster, ink ${ink.slice(0, 30)} prints as key: an ink is 'a', 'b', 'c', 'key', 'paper', 'ground', a hex or a variable set in base.css`);
    toldInk = true;
    return 'var(--second)';
  };
  const hexOf = (ink: string): string => {
    if (refill && refill[0] === ink) return refill[1];
    let hex = hexes.get(ink);
    if (hex === undefined) {
      if (hexes.size > 999) hexes.clear();
      hex = fx.hex(cssOf(ink));
      hexes.set(ink, hex);
    }
    return hex;
  };
  const press = new Press(hexOf);
  const readsOn = (ink: string): 'key' | 'paper' => (contrast(hexOf(ink), hexOf('key')) >= contrast(hexOf(ink), hexOf('paper')) ? 'key' : 'paper');
  const joins = sheetJoins(hexOf, fx.rgba);
  const frames = new Map<string, HTMLCanvasElement | null>();
  const keepFrame = (key: string, make: () => HTMLCanvasElement | null): HTMLCanvasElement | null => {
    if (frames.has(key)) return frames.get(key) ?? null;
    if (frames.size >= 3) {
      const oldest = frames.keys().next();
      if (!oldest.done) frames.delete(oldest.value);
    }
    const made = make();
    frames.set(key, made);
    return made;
  };
  let grainCanvas: HTMLCanvasElement | null = null;
  const grainOf = (w: number, h: number): HTMLCanvasElement => {
    if (grainCanvas) return grainCanvas;
    const g = makeLayer(w / 2, h / 2);
    const random = rng(7);
    const paper = hexOf('paper');
    const key = hexOf('key');
    for (let i = 0; i < (w * h) / 70; i++) {
      g.fillStyle = fx.rgba(random() < 0.72 ? paper : key, 0.1 + random() * 0.3);
      const size = random() < 0.96 ? 0.6 + random() * 0.5 : 1.4;
      g.fillRect((random() * w) / 2, (random() * h) / 2, size, size);
    }
    grainCanvas = g.canvas;
    return grainCanvas;
  };
  const grainSized = new Map<string, HTMLCanvasElement>();
  /** The grain at the pixels the canvas is painted at, where it is drawn upright and unmoved. */
  const grainOver = (c: Ctx, w: number, h: number): void => {
    const m = c.getTransform();
    const pw = Math.round(w * m.a);
    const ph = Math.round(h * m.d);
    if (m.b || m.c || m.e || m.f || Math.abs(pw - w * m.a) > 0.01 || Math.abs(ph - h * m.d) > 0.01) {
      c.drawImage(grainOf(w, h), 0, 0, w, h);
      return;
    }
    const size = pw + 'x' + ph;
    let sized = grainSized.get(size);
    if (!sized) {
      if (grainSized.size >= 2) grainSized.clear();
      const g = makeLayer(pw, ph);
      g.drawImage(grainOf(w, h), 0, 0, pw, ph);
      sized = g.canvas;
      grainSized.set(size, sized);
    }
    c.save();
    c.resetTransform();
    c.drawImage(sized, 0, 0);
    c.restore();
  };
  const sceneList = (): string[] => {
    const read = filmKit.json('scenes.json');
    const scenes = isObject(read) && Array.isArray(read['scenes']) ? read['scenes'] : [];
    return scenes.map((s) => (isObject(s) ? String(s['id']) : ''));
  };
  /** The scenes whose headline sits across the top. */
  const headlinesOnTop = new Set<string>();

  /** How far each plate is pulled at `t`, in the order the sheet prints them over its first beat. */
  const pullsAt = (sheet: Sheet, t: number): Record<string, number> | null => {
    if (!sheet.print) return null;
    const b = beat();
    const out: Record<string, number> = {};
    sheet.print.forEach((names, i) => {
      for (const n of names) out[n] = quartOut(along(t, (i - 1.6) * 0.42 * b, (i - 0.5) * 0.42 * b + 0.06));
    });
    out['paper'] ??= out['key'] ?? 1;
    return out;
  };
  /** The camera at `t`: its keys, a slow push, coming out of a part (`from`) and diving into one (`dive`). */
  const viewAt = (sheet: Sheet, t: number, length: number, w: number, h: number): View => {
    const b = beat();
    const v = { x: Number(keyed(t, sheet.cam['x'] ?? 0)) || 0, y: Number(keyed(t, sheet.cam['y'] ?? 0)) || 0, z: (Number(keyed(t, sheet.cam['zoom'] ?? 1)) || 1) * (1 + 0.012 * t) };
    const toward = (to: { at: [number, number]; zoom: number }, k: number): void => {
      const m = quartInOut(Math.min(1, k * 1.7));
      v.x += (to.at[0] - w / 2 - v.x) * m;
      v.y += (to.at[1] - h / 2 - v.y) * m;
      v.z *= Math.pow(to.zoom, k);
    };
    if (sheet.from) toward(sheet.from, 1 - quartOut(along(t, 0, 1.3 * b)));
    if (sheet.dive) toward(sheet.dive, Math.pow(along(t, length - 1.4 * b, length), 2.6));
    return v;
  };
  const lens = (c: Ctx, v: View, w: number, h: number): void => {
    c.translate(w / 2, h / 2);
    c.scale(v.z, v.z);
    c.translate(-w / 2 - v.x, -h / 2 - v.y);
  };
  /** The sheet's stock, out past its edges. */
  const lay = (c: Ctx, stock: string, w: number, h: number): void => {
    c.fillStyle = press.solid(c, stock, hexOf('paper'));
    c.fillRect(-9, -9, w + 18, h + 18);
  };
  const placeOf = (thing: Thing, t: number): { x: number; y: number; k: number; turn: number } => {
    const m: unknown = thing.move ? thing.move(t) : null;
    const o = isObject(m) ? m : {};
    return { x: num(o['x'], thing.box[0]), y: num(o['y'], thing.box[1]), k: num(o['size'], 1), turn: num(o['turn'], 0) };
  };
  const inStep = (c: Ctx, draw: () => void): void => {
    c.save();
    try {
      draw();
    } finally {
      c.restore();
    }
  };

  /** Several pictures in a row, each on its own stock, the next coming on by a join. */
  const run = (c: Ctx, f: unknown, t: number, beats: unknown, shots: unknown, how: unknown = 'slap'): void => {
    const frame = isObject(f) ? { W: num(f['W'], filmKit.W), H: num(f['H'], filmKit.H) } : { W: filmKit.W, H: filmKit.H };
    const list = Array.isArray(shots) ? shots.filter(isObject) : [];
    if (list.length === 0) return;
    const b = beat();
    const lengths = Array.isArray(beats) ? beats.map(Number) : [Number(beats)];
    // A picture holds 0.4 s at least, under three flashes a second.
    const lengthOf = (i: number): number => Math.max(0.4, (lengths[i % lengths.length] ?? 0) * b || 0);
    let i = 0;
    let start = 0;
    while (i < list.length - 1 && t >= start + lengthOf(i)) start += lengthOf(i++);
    const one = (shot: Record<string, unknown>, u: number): void => {
      lay(c, named(shot['stock'], 'ground'), frame.W, frame.H);
      const draw = shot['draw'];
      if (isCall(draw)) inStep(c, () => Reflect.apply(draw, shot, [c, u, f]));
    };
    const pulled = press.pulled;
    if (i > 0) press.pulled = null;
    const shot = list[i];
    if (shot) one(shot, t - start);
    press.pulled = null;
    const next = list[i + 1];
    const asked = next?.['join'] ?? how;
    const kindAsked = isObject(asked) ? asked['kind'] : asked;
    const kind = typeof kindAsked === 'string' && joins[kindAsked] ? kindAsked : 'slap';
    const join = joins[kind];
    const end = start + lengthOf(i);
    if (next && join && t > end - join.beats * b)
      inStep(c, () => join.draw(c, frame.W, frame.H, along(t, end - join.beats * b, end - 0.02), () => one(next, 0), { dir: kind === 'deal' ? ['up', 'left', 'down', 'right'][i % 4] : i % 2 ? 1 : -1 }));
    press.pulled = pulled;
  };

  const figure = (c: Ctx, actor: PerformanceArt, time: number, options: Record<string, unknown> = {}) => {
    if (typeof actor?.at !== 'function') throw new TypeError('G.figure takes a performance returned by act().');
    const frame = actor.at(time, [-0.8, -1]);
    const names = options['colors'];
    const colors: Record<string, string> = {};
    if (isObject(names)) {
      for (const [part, ink] of Object.entries(names)) if (typeof ink === 'string') colors[part] = hexOf(ink);
    }
    press.figure(c, frame, colors, options['shadow'] !== false);
    return frame;
  };

  /** A sheet of the poster, as kit.scene takes it. */
  const scene = (id: unknown, given: unknown): Record<string, unknown> => {
    const sceneId = String(id);
    const sheet = readSheet(given);
    let kit: Kit = filmKit;
    let lines: PosterLine[] = [];
    let face: Face = { weight: '900', family: 'sans-serif', upper: true };
    let world: HTMLElement | null = null;
    let paintBack: ((data?: unknown) => void) | null = null;
    let paintTop: ((data?: unknown) => void) | null = null;
    let rows: [Thing, (props?: Record<string, unknown>) => void][] = [];
    let front: Call | null = null;
    let knock = false;
    const state: Record<string, unknown> = {};
    const length = (): number => num(Reflect.get(kit, 'dur'), 0);
    const start = (): number => num(Reflect.get(kit, 'start'), 0);
    const faceOf = (line: PosterLine): Face => {
      const css = getComputedStyle(line.el);
      if (css.fontFamily) line.face = { weight: css.fontWeight, family: css.fontFamily, upper: css.textTransform === 'uppercase' };
      return line.face ?? face;
    };
    const fitOf = (line: PosterLine) => fitLine(line, faceOf(line), press.flat);
    const spanOf = (line: PosterLine): [number, number] => lineSpan(line, beat(), length(), sheet.from !== null, sheet.dive !== null);

    /** The whole sheet at its own second `t`, printed on a canvas: what a join brings on. */
    const printSheet = (c: Ctx, t: number, w: number, h: number): void => {
      const v = viewAt(sheet, t, length(), w, h);
      const f: Frame = { W: w, H: h, px: 1, T: start() + t };
      const pulls = pullsAt(sheet, t);
      press.px = 1;
      press.pulled = null;
      lay(c, sheet.stock, w, h);
      press.pulled = pulls;
      inStep(c, () => {
        lens(c, v, w, h);
        inStep(c, () => sheet.back?.(c, f));
        inStep(c, () => sheet.set?.(c, t, f));
        for (const thing of sheet.things) {
          const at = placeOf(thing, t);
          press.pulled = pulls;
          press.at(c, at.x, at.y, at.k, at.turn, (g) => {
            if (thing.frame) g.translate(-thing.box[0], -thing.box[1]);
            thing.draw(g, t, f);
          });
        }
      });
      press.pulled = null;
      inStep(c, () => sheet.over?.(c, t, f));
      if (!press.flat) c.drawImage(grainOf(w, h), 0, 0, w, h);
      sheet.act?.(t, state, kit);
      for (const line of lines) {
        const [a, z] = spanOf(line);
        if (t >= a - 1e-4 && t < z)
          inStep(c, () => {
            if (line.world) lens(c, v, w, h);
            printLine(c, line, fitOf(line), hexOf);
          });
      }
      if (sheet.front) {
        press.pulled = pulls;
        inStep(c, () => {
          lens(c, v, w, h);
          sheet.front?.(c, t, f);
        });
      }
      press.pulled = null;
    };

    /** What a printer would mend, said once as the sheet comes up. */
    const look = (): void => {
      const say = (m: string): void => console.error(`poster, scene ${sceneId}: ${m}`);
      const list = sceneList();
      const last = list[list.length - 1] === sceneId;
      const beats = length() / beat();
      const zoomed = sheet.cam['zoom'] !== undefined;
      if (list[0] === sceneId && redAlone(['a', 'b', 'c', 'ground'].map(hexOf)))
        say('the inks are red with black, white or grey alone, which reads as propaganda: print on two vivid inks that are not red, and keep red to small touches');
      if (sheet.things.length > 0 && !sheet.things.some((t) => t.box[2] > kit.W * 0.66 || t.box[3] > kit.H * 0.7) && !zoomed) say('the main thing is small: draw it to two thirds of the frame or more');
      const runs = sheet.set !== null && String(sheet.given['set']).includes('.run(');
      if (beats > 7.1 && !runs && Object.keys(sheet.cam).length === 0 && !isObject(sheet.given['cam']) && !last) say(`one picture for ${Math.round(beats)} beats: split it, step in, or use G.run`);
      const fits = new Map(lines.map((line) => [line, fitOf(line)]));
      for (const line of lines) {
        const fit = fits.get(line);
        if (!fit) continue;
        const [x, y, w, h] = line.box;
        const shown = fit.cap * fit.sy;
        if (shown < 62) say(`"${line.text}" is small print: fewer words or a larger box`);
        const under = named(line.el.dataset['on'], sheet.stock);
        if (contrast(hexOf(line.ink), hexOf(under)) < (shown > 200 ? 3 : 4.5)) say(`"${line.text}" is too faint on the ink under it: change data-ink or data-on`);
        if (x < 60 || y < 36 || x + w > kit.W - 60 || y + h > kit.H - 36) say(`"${line.text}" is too near the edge: keep boxes 90 px inside the frame`);
      }
      lines.forEach((one, i) => {
        for (const two of lines.slice(i + 1)) {
          const p = fits.get(one);
          const q = fits.get(two);
          if (!p || !q || one.world !== two.world || one.turn || two.turn) continue;
          const [a0, a1] = spanOf(one);
          const [b0, b1] = spanOf(two);
          const together = a0 < b1 && b0 < a1;
          const near = Math.abs(p.cx - q.cx) * 2 < p.w * p.sx + q.w * q.sx && Math.abs(p.cy - q.cy) * 2 < p.h * p.sy + q.h * q.sy + 40;
          if (together && near) say(`"${one.text}" and "${two.text}" crowd each other: leave 30 px between their boxes`);
        }
      });
      if (lines.some((line) => !line.world && line.box[1] < kit.H * 0.12 && line.box[2] > kit.W * 0.5)) headlinesOnTop.add(sceneId);
      if (last && headlinesOnTop.size > list.length / 2) say(`the headline is at the top of ${headlinesOnTop.size} sheets: move some to the foot, the middle, a diagonal or onto the thing`);
      if (lines.length > 0 && !lines.some((line) => (fits.get(line)?.cap ?? 0) * (fits.get(line)?.sy ?? 0) > Math.min(kit.W, kit.H) * 0.14)) say('no line is large: make the main one 240 px high, or 160 on a band');
    };

    const init = (sceneKit: Kit): unknown => {
      kit = sceneKit;
      hexes.clear();
      kit.css(POSTER_CSS);
      const css = getComputedStyle(kit.stage);
      press.flat = css.getPropertyValue('--finish').includes('flat');
      const upper = !css.getPropertyValue('--case').includes('mixed');
      const made = kit.h(`<div class="ground${upper ? ' ' + UPPER_CLASS : ''}"><div class="${WORLD_CLASS}">${sheet.world}</div>${sheet.words}</div>`);
      if (!(made instanceof HTMLElement)) throw new Error('poster, scene ' + sceneId + ': its words and world are not HTML');
      const holder = made;
      kit.stage.append(holder);
      const worldEl = holder.firstElementChild;
      world = worldEl instanceof HTMLElement ? worldEl : null;
      const display = css.getPropertyValue('--display') || css.getPropertyValue('--sans');
      if (display) face = { weight: css.getPropertyValue('--heavy').trim() || '900', family: display, upper };
      lines = [...holder.querySelectorAll('[data-box]')].flatMap((el): PosterLine[] => {
        if (!(el instanceof HTMLElement)) return [];
        el.classList.add(WORDS_CLASS);
        const d = el.dataset;
        const under = named(d['on'], sheet.stock);
        const ink = named(d['ink'], readsOn(under));
        // Its offset copy: the colored ink that stands out most from it, of those not the ink under it.
        const second =
          named(d['ink2'], '') ||
          (['a', 'b', 'c'].filter((n) => n !== ink && hexOf(n) !== hexOf(under)).sort((p, q) => contrast(hexOf(q), hexOf(ink)) - contrast(hexOf(p), hexOf(ink)))[0] ?? 'none');
        el.style.setProperty('--ink', cssOf(ink));
        if (second !== 'none') el.style.setProperty('--ink2', cssOf(second));
        const box = String(d['box'] ?? '')
          .split(',')
          .map(Number);
        const out = d['out'] !== undefined ? Number(d['out']) : NaN;
        return [
          {
            el,
            text: el.textContent ?? '',
            box: [box[0] || 0, box[1] || 0, box[2] || 0, box[3] || 0],
            ink,
            second,
            world: world?.contains(el) ?? false,
            at: d['in'] !== undefined && Number.isFinite(Number(d['in'])) ? Number(d['in']) : 1,
            out: Number.isFinite(out) && d['out'] !== '' ? out : null,
            turn: Number(d['turn']) || 0,
            align: d['align'] === 'left' ? 0 : d['align'] === 'right' ? 1 : 0.5,
            wide: d['wide'] !== undefined && Number.isFinite(Number(d['wide'])) ? Number(d['wide']) : 1.18,
            tall: d['tall'] !== undefined && Number.isFinite(Number(d['tall'])) ? Number(d['tall']) : 1.3,
            face: null,
          },
        ];
      });
      const backdrop = fx.backdrop(kit, { into: holder, flat: cssOf(sheet.stock), label: sheet.label });
      paintBack = backdrop.paint((c, data, f) => {
        const d = isObject(data) ? data : {};
        const t = num(d['t'], 0);
        const seen = isObject(d['v']) ? d['v'] : {};
        const v: View = { x: num(seen['x'], 0), y: num(seen['y'], 0), z: num(seen['z'], 1) };
        press.px = f.px;
        press.pulled = null;
        const pulls = pullsAt(sheet, t);
        const printed = !pulls || Object.values(pulls).every((k) => k >= 1);
        const under = (g: Ctx, moved: boolean): void => {
          lay(g, sheet.stock, f.W, f.H);
          press.pulled = pulls;
          if (!sheet.back) return;
          inStep(g, () => {
            if (moved) lens(g, v, f.W, f.H);
            sheet.back?.(g, f);
          });
        };
        // The still place is printed once a size, while nothing moves it and its plates are down.
        if (printed && Object.keys(sheet.cam).length === 0 && !press.flat && v.z < 1.25) {
          const held = keepFrame(sceneId + '|' + f.px, () => {
            const g = makeLayer(Math.ceil(f.W * f.px), Math.ceil(f.H * f.px));
            g.scale(f.px, f.px);
            under(g, false);
            return g.canvas;
          });
          if (held)
            inStep(c, () => {
              lens(c, v, f.W, f.H);
              c.drawImage(held, 0, 0, f.W, f.H);
            });
        } else under(c, true);
        press.pulled = pulls;
        if (sheet.set)
          inStep(c, () => {
            lens(c, v, f.W, f.H);
            sheet.set?.(c, t, f);
          });
      });
      rows = sheet.things.map((thing): [Thing, (props?: Record<string, unknown>) => void] => [
        thing,
        backdrop.thing(sceneId + '-' + thing.key, { label: thing.label, on: thing.on }, (c, o, f) => {
          press.px = f.px;
          const t = num(o['t'], 0);
          press.pulled = pullsAt(sheet, t);
          c.scale(num(o['w'], thing.box[2]) / thing.box[2], num(o['h'], thing.box[3]) / thing.box[3]);
          if (thing.frame) c.translate(-thing.box[0], -thing.box[1]);
          // A person's fill stands in for the thing's main ink while it is drawn.
          const fill = String(o['color'] ?? '').slice(0, 7);
          refill = fill === hexOf(thing.ink) ? null : [thing.ink, fill];
          try {
            thing.draw(c, t, f);
          } finally {
            refill = null;
          }
        }),
      ]);
      paintTop = backdrop.paint((c, data, f) => {
        press.px = f.px;
        press.pulled = null;
        sheet.over?.(c, num(isObject(data) ? data['t'] : 0, 0), f);
        if (!press.flat) grainOver(c, f.W, f.H);
      });
      look();
      state['kit'] = kit;
      state['g'] = holder;
      state['world'] = world;
      state['$'] = (q: string) => holder.querySelector(q);
      const read = kit.json('retouched.json');
      const layers = isObject(read) && Array.isArray(read['layers']) ? read['layers'].filter(isObject) : [];
      const byHand = layers.filter((layer) => typeof layer['id'] === 'string' && layer['id'].startsWith(sceneId + ':'));
      // A copy printed on the canvas can't follow what a person changed by hand.
      front = byHand.some((layer) => String(layer['cls']).includes('film-thing')) ? null : sheet.front;
      const join: SheetJoin | undefined = sheet.join && byHand.length === 0 ? joins[sheet.join.kind] : undefined;
      const seam = join ? seamOf(kit) : null;
      const before = seam?.before() ?? null;
      knock = before !== null && join === joins['slap'];
      if (seam && before && join) {
        const how = sheet.join?.how ?? {};
        seam.arrive({
          from: before.id,
          lead: join.beats * beat(),
          end: 0,
          draw: (u) => {
            const w = kit.W;
            const h = kit.H;
            const art = keepFrame(sceneId + '@', () => {
              const g = makeLayer(w, h);
              fx.reseed(1);
              try {
                printSheet(g, before.from, w, h);
                return g.canvas;
              } catch {
                // A throw would be put down to the scene on show: this one cuts in instead.
                press.pulled = null;
                return null;
              }
            });
            if (!art) return;
            const c = kit.fx;
            inStep(c, () => join.draw(c, w, h, along(u, -join.beats * beat(), -0.02), () => c.drawImage(art, 0, 0), { dir: how['dir'], ink: how['ink'] }));
          },
        });
      }
      return sheet.init?.(state, kit);
    };

    const render = (t: number): void => {
      const D = length();
      const w = kit.W;
      const h = kit.H;
      const u = Math.max(0, Math.min(D, t));
      const v = viewAt(sheet, u, D, w, h);
      const f: Frame = { W: w, H: h, px: 1, T: start() + u };
      hexes.clear();
      // The sheet slapped down shakes as it lands.
      if (knock && u < 0.3) v.y += fx.kick(u, 9, 16) * 16;
      paintBack?.({ t: u, v });
      if (world) world.style.transform = `scale(${v.z}) translate(${-v.x}px,${-v.y}px)`;
      for (const [thing, row] of rows) {
        const at = placeOf(thing, u);
        const k = at.k * v.z;
        if (k > 0) row({ x: w / 2 + (at.x - w / 2 - v.x) * v.z, y: h / 2 + (at.y - h / 2 - v.y) * v.z, w: thing.box[2] * k, h: thing.box[3] * k, turn: at.turn, show: 1, color: hexOf(thing.ink), t: u });
      }
      paintTop?.({ t: u });
      sheet.act?.(u, state, kit);
      for (const line of lines) placeLine(line, fitOf(line), u, spanOf(line));
      if (front) {
        const c = kit.fx;
        press.px = 1;
        press.pulled = pullsAt(sheet, u);
        inStep(c, () => {
          lens(c, v, w, h);
          front?.(c, u, f);
        });
        press.pulled = null;
      }
    };
    return { init, render };
  };

  return {
    scene,
    hex: (ink: unknown) => hexOf(named(ink, 'key')),
    on: (ink: unknown) => readsOn(named(ink, 'ground')),
    rect: (x: number, y: number, w: number, h: number, r?: number) => press.rect(x, y, w, h, r),
    oval: (x: number, y: number, rx: number, ry?: number, turn?: number) => press.oval(x, y, rx, ry, turn),
    ring: (x: number, y: number, r0: number, r1: number) => press.ring(x, y, r0, r1),
    poly: (points: unknown, close?: boolean) => press.poly(points, close !== false),
    curve: (points: unknown, close?: boolean) => press.smooth(points, close !== false),
    svg: (d: unknown) => press.outline(d),
    all: (...paths: unknown[]) => press.join(paths),
    ink: (c: Ctx, path: Path2D, ink: unknown, o?: unknown) => press.ink(c, path, ink, isObject(o) ? o : {}),
    tone: (c: Ctx, path: Path2D, ink: unknown, a: unknown, b: unknown, d0?: number, d1?: number, pitch?: number, rule?: CanvasFillRule) =>
      press.tone(c, path, ink, a, b, d0 ?? 0, d1 ?? 0.6, pitch ?? 14, rule === 'evenodd' ? 'evenodd' : 'nonzero'),
    line: (c: Ctx, path: Path2D, ink?: unknown, width?: number, o?: unknown) => press.line(c, path, ink ?? 'key', num(width, 8), isObject(o) ? o : {}),
    form: (c: Ctx, path: Path2D, ink: unknown, box: unknown, o?: unknown) => press.form(c, path, ink, box, isObject(o) ? o : {}),
    cast: (c: Ctx, path: Path2D, dx?: number, dy?: number, ink?: unknown, tint?: number) => press.cast(c, path, num(dx, 30), num(dy, 30), ink ?? 'key', num(tint, 0.55)),
    at: (c: Ctx, x: number, y: number, k: unknown, turn: number, draw: unknown) => {
      if (isCall(draw)) press.at(c, x, y, k, turn, (g) => draw(g));
    },
    speed: (c: Ctx, x: number, y: number, w: number, h: number, t: number, ink?: unknown, seed?: number, dir?: number) =>
      press.speed(c, x, y, w, h, t, ink ?? 'key', num(seed, 1), num(dir, 1)),
    field: (c: Ctx, f: unknown, kind: unknown, ink: unknown, where?: unknown, t?: number) =>
      press.field(c, isObject(f) ? { W: num(f['W'], filmKit.W), H: num(f['H'], filmKit.H) } : { W: filmKit.W, H: filmKit.H }, kind, ink, where, num(t, 0)),
    lathe: (c: Ctx, profile: unknown, ink: unknown, o?: unknown) => press.lathe(c, profile, ink, isObject(o) ? o : {}),
    tube: (c: Ctx, points: unknown, width: number, ink: unknown, o?: unknown) => press.tube(c, points, num(width, 10), ink, isObject(o) ? o : {}),
    steam: (c: Ctx, x: number, y: number, height: number, t: number, ink?: unknown, count?: number) => press.steam(c, x, y, height, t, ink ?? 'paper', num(count, 3)),
    figure,
    run,
    key: (t: number, keys: unknown, ease?: unknown) => keyed(t, keys, isCall(ease) ? (x: number) => Number(ease(x)) || 0 : quartInOut),
    pop: (t: number, at: number, d?: number) => popAt(t, at, num(d, 0.3)),
    step: (t: number, every?: number, d?: number) => beatCount(t, beat(), num(every, 1), num(d, 0.45)),
    seg: (t: number, a: number, b: number) => along(t, a, b),
    out: quartOut,
    in: quartIn,
    io: quartInOut,
    back: overshoot,
  };
}
