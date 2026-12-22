import type { Kit } from '../runtime/kit/index.ts';
import type { Palette } from './palette.ts';
import { isOneOf, listOf } from './section/basics.ts';
import { makeJoin, joinBeats, joinNamed, JOIN_NAMES } from './section/joins.ts';
import { seamKey, type Reel } from './section/reel.ts';
import { setInto, thingMaker } from './section/things.ts';
import { color, finite, settings, type Settings } from './stage.ts';

interface Cut {
  name: string;
  lead: number;
  end: number;
  start(): number;
  ready(): void;
  render(t: number): void;
  draw(t: number): void;
  rest(): void;
}

function fail(reason: string): never {
  throw new Error('kit.motifs.join: ' + reason);
}

function layer(value: unknown): HTMLElement | null {
  const el = value instanceof HTMLElement ? value : settings(value).el;
  return el instanceof HTMLElement ? el : null;
}

export function joinItems(name: string, o: Settings, chapter = false): string[] {
  const items = listOf(o.items).map(String);
  if (name === 'wheel' && items.length < 3) fail('wheel takes items: a list of 3 words or more.');
  if (name !== 'calendar') return items;
  if (items.length < 4 && typeof o.start === 'string') {
    if (!/^\d{4}-\d\d-\d\d$/.test(o.start)) fail('calendar takes start as YYYY-MM-DD.');
    const t = Date.parse(o.start);
    if (!Number.isFinite(t)) fail('calendar needs a valid start date.');
    const count = o.days ?? 6;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 4 || count > 8)
      return fail('calendar takes days as a whole number from 4 to 8.');
    const date = new Intl.DateTimeFormat(document.documentElement.lang || 'en', { timeZone: 'UTC', weekday: 'short', day: 'numeric' });
    return Array.from({ length: count }, (_, day) => date.format(t + 86_400_000 * day));
  }
  // A chapter can still use the plain, unlabelled cards.
  if ((!chapter && items.length < 4) || items.length > 8) fail('calendar takes 4 to 8 items, or start and days for a range of dates.');
  return items;
}

function carried(kit: Kit, root: HTMLElement, o: Settings): (size: number) => HTMLElement | null {
  const make = thingMaker(kit, kit.stage, fail, 'join');
  const first: unknown = listOf(o.carry)[0];
  return (size) => {
    let source = first ?? root.querySelector('[data-carry], [data-motif-carry]');
    if (typeof source === 'string' && !source.trim().startsWith('<')) {
      try {
        source = root.querySelector(source) ?? source;
      } catch {
        // An asset name may contain punctuation that is invalid in a selector.
      }
      if (typeof source === 'string' && !kit.assets.has(source)) return null;
    }
    if (!source) return null;
    const thing = make(source instanceof Element ? source.cloneNode(true) : source);
    return setInto(thing, { x: 0, y: 0, w: size, h: size });
  };
}

export function join(kit: Kit, reel: Reel, palette: Palette, request: unknown, input: unknown): Cut {
  const named = typeof request === 'string';
  const o = settings(named ? input : request);
  const key = named ? request : o.name;
  const name = typeof key === 'string' && joinNamed(key);
  if (!name) return fail(`take a name from ${JOIN_NAMES.join(', ')}. Received ${String(key).slice(0, 30)}.`);

  const explicit = o.at != null || o.from != null || o.to != null;
  const from = layer(o.from), to = layer(o.to);
  const at = explicit ? finite(o.at, NaN) : 0;
  if (explicit && (!from || !to || !Number.isFinite(at))) {
    fail('for a join within a chapter, give two layers in from and to, and the cut second in at.');
  }
  const seam = kit.start ?? 0;
  if (!explicit && seam < 0.01) fail("goes in a chapter's init; anywhere else it takes from, to and at.");
  const items = joinItems(name, o, !explicit);
  const text = listOf(o.text).flatMap(line => String(line).split('\n')).map(s => s.trim()).filter(Boolean);
  if ((name === 'speak' || name === 'dock') && !text.length) fail(name + ' needs the words to show in text.');
  if (text.length > 2) fail(`text is one or two lines; it got ${text.length}.`);
  const beat = reel.beat();
  const beats = finite(o.bars, 0) > 0 ? Number(o.bars) * 4 : finite(o.beats, 0);
  const span = Math.max(beats, joinBeats(name, beat, text, items));
  const sweep = color(o.color, 'var(--accent)');
  const inks = ['var(--ground)', 'var(--second)', '#fff', '#111'];
  const direction = o.side ?? o.dir;
  const transition = makeJoin(name, {
    W: kit.W, H: kit.H, beat,
    from: from ? getComputedStyle(from).backgroundColor : reel.last?.ground ?? 'var(--ground)',
    to: color(o.ground, to ? getComputedStyle(to).backgroundColor : 'var(--ground)'),
    sweep, ink: color(o.ink, palette.readableOn(sweep, inks)), font: kit.fonts.display || kit.fonts.sans,
    dir: isOneOf(['left', 'right', 'up', 'down'] as const, direction) ? direction : 'left',
    carry: carried(kit, from ?? kit.stage, o), text, items,
  }, { lead: beat, end: beat * span });
  if (!explicit) {
    if (reel.used.includes(name)) console.error(`kit.motifs.join: ${name} is used again at ${seam.toFixed(2)} s; use a different join each time.`);
    reel.used.push(name);
    reel.seams.set(seamKey(seam), transition);
  }

  const scene = transition.make();
  scene.el.style.display = 'none';
  kit.stage.append(scene.el);
  const left = from?.style.opacity ?? '', right = to?.style.opacity ?? '';
  const minimize = name === 'minimise' && from ? {
    transform: from.style.transform, boxShadow: from.style.boxShadow, borderRadius: from.style.borderRadius,
  } : null;
  const rest = () => {
    if (from) from.style.opacity = left;
    if (to) to.style.opacity = right;
    if (minimize && from) Object.assign(from.style, minimize);
    scene.el.style.display = 'none';
  };
  const render = (time: number) => {
    rest();
    const offset = time - at;
    if (from && offset >= 0) from.style.opacity = '0';
    if (to && offset < 0) to.style.opacity = '0';
    if (offset < -beat || offset >= transition.end) return;
    scene.draw(offset, offset < 0 ? from : null);
  };
  return { name, start: () => at - beat, lead: beat, end: at + transition.end, rest, render, draw: render, ready: () => render(0) };
}
