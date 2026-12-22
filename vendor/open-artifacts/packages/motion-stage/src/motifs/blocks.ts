import type { Kit } from '../runtime/kit/index.ts';
import { easeInOut, listOf, mix, within } from './section/basics.ts';
import { centre, type Rect } from './section/rects.ts';
import { color, finite, location, panel, settings } from './stage.ts';

interface Block {
  svg: SVGSVGElement;
  group: SVGGElement;
  words: HTMLElement;
  end: number;
  schedule(steps: unknown): Block;
  manage(t: number): void;
  covers(t: number): boolean;
  render(t: number): void;
}

interface Cue {
  tint: number;
  move: number;
  land: number;
  fade: number;
  end: number;
  interval: number;
  stagger: number;
  count: number;
  grow: boolean;
  text: string;
  sources: unknown[];
  targets: unknown[];
}

function regions(value: unknown): unknown[] {
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'number') return [value];
  return listOf(value);
}

export function blockCues(input: unknown): Cue[] {
  if (!Array.isArray(input)) throw new Error('kit.motifs.blockTransition: schedule takes a list.');
  return input.map(raw => {
    const cue = settings(raw);
    const tint = finite(cue.at, NaN);
    if (!Number.isFinite(tint)) throw new Error('kit.motifs.blockTransition: give each step a numeric at in seconds.');
    const sources = regions(cue.from), targets = regions(cue.to);
    const count = Math.max(sources.length, targets.length);
    if (!sources.length || !targets.length) throw new Error('kit.motifs.blockTransition: each step needs both from and to.');
    const grow = Boolean(cue.grow);
    const move = tint + (grow ? 0 : Math.max(0, finite(cue.tint, 0.12)));
    const land = move + (grow ? 0.4 : Math.max(0, finite(cue.tumble, 0.5)));
    const text = typeof cue.text === 'string' ? cue.text : '';
    const fade = land + Math.max(0, finite(cue.hold, text ? 1 : 0.2));
    const interval = Math.max(0, finite(cue.fade, 0.12)), stagger = Math.max(0, finite(cue.stagger, 0.15));
    const end = fade + interval + (count - 1) * stagger;
    return { tint, move, land, fade, end, interval, stagger, count, grow, text, sources, targets };
  }).sort((a, b) => a.tint - b.tint);
}

export function blocks(kit: Kit, given: unknown): Block {
  const style = settings(given), svg = kit.svgLayer();
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  svg.append(group);
  const words = panel(kit.stage, 'inset:0;pointer-events:none;overflow:hidden');
  group.style.fill = color(style.color, 'var(--second)');
  words.style.color = color(style.textColor, 'var(--ground)');
  words.style.fontFamily = typeof style.font === 'string' ? style.font : kit.fonts.display;
  words.style.fontSize = Math.max(1, finite(style.textSize, kit.H / 12)) + 'px';
  words.style.fontWeight = String(finite(style.weight, 760));

  type Piece = HTMLElement | SVGElement;
  const node = (point: unknown): Piece | null => {
    const el = typeof point === 'string' ? kit.stage.querySelector(point) : point;
    return el instanceof HTMLElement || el instanceof SVGElement ? el : null;
  };
  const resolve = (item: unknown): Rect => location(kit, node(item) ?? item);
  interface Stop { time: number; hide: boolean }
  const visibility = new Map<Piece, { initial: string; stops: Stop[] }>();
  const add = (item: unknown, time: number, hide: boolean) => {
    const el = node(item);
    if (!el) return;
    const entry = visibility.get(el) ?? { initial: el.style.visibility, stops: [] };
    entry.stops.push({ time, hide });
    visibility.set(el, entry);
  };
  let cues: Cue[] = [];
  const updates: ((t: number) => void)[] = [];
  function track(cue: Cue, i: number) {
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    const outline = kit.cutPaper(finite(style.seed, 1) + updates.length, 9, style.paper === false ? 0 : 0.16);
    group.appendChild(poly);
    const label = i === 0 && cue.text ? panel(words, 'inset:0 auto auto 0;white-space:pre;line-height:1.1;text-align:center') : null;
    if (label) label.textContent = cue.text;
    return (t: number) => {
      const active = t >= cue.tint && t < cue.end;
      poly.style.visibility = active ? 'visible' : 'hidden';
      if (label) label.style.visibility = poly.style.visibility;
      if (!active) return;
      const source = resolve(cue.sources[i % cue.sources.length]), target = resolve(cue.targets[i % cue.targets.length]);
      const [x1, y1] = centre(source), [x2, y2] = centre(target);
      const p = easeInOut(within(t, cue.move, cue.land));
      const lift = cue.grow ? 0 : Math.sin(Math.PI * p);
      const x = mix(x1, x2, p), y = mix(y1, y2, p) - lift * Math.min(kit.H * 0.15, Math.abs(x1 - x2) * 0.25);
      const w = mix(source.w, target.w, p), h = mix(source.h, target.h, p);
      const size = 1 + lift * 0.2;
      poly.setAttribute('points', kit.polyStr(outline, 0, 0, w * size * 0.68, h * size * 0.68));
      poly.setAttribute('transform', `translate(${x} ${y}) rotate(${(cue.grow ? 0 : 360) * p})`);
      const leave = cue.fade + (cue.targets.length > 1 ? i * cue.stagger : 0);
      poly.style.opacity = String(within(t, cue.tint, cue.grow ? cue.tint + 0.08 : cue.move) * (1 - within(t, leave, leave + cue.interval)));
      if (label) {
        label.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
        label.style.opacity = String(within(t, cue.land - 0.05, cue.land + 0.06) * (1 - within(t, leave, leave + cue.interval)));
      }
    };
  }
  const api: Block = {
    svg, group, words, end: 0,
    schedule(steps) {
      cues = blockCues(steps);
      for (const [item, state] of visibility) item.style.visibility = state.initial;
      visibility.clear();
      updates.length = 0;
      group.replaceChildren();
      words.replaceChildren();
      api.end = 0;
      for (const cue of cues) {
        api.end = Math.max(api.end, cue.end);
        if (!cue.grow) for (const source of cue.sources) add(source, cue.move, true);
        for (const target of cue.targets) add(target, cue.land, false);
        for (let i = 0; i < cue.count; i++) updates.push(track(cue, i));
      }
      for (const { stops } of visibility.values()) stops.sort((a, b) => a.time - b.time);
      return api;
    },
    covers(t) {
      return cues.some(cue => t >= (cue.grow ? cue.land : cue.move) && t < cue.fade);
    },
    manage(t) {
      for (const [piece, { initial, stops }] of visibility) {
        let hidden = !stops[0]?.hide;
        for (const stop of stops) {
          if (stop.time > t) break;
          hidden = stop.hide;
        }
        piece.style.visibility = hidden ? 'hidden' : initial;
      }
    },
    render(t) {
      if (style.manage) api.manage(t);
      updates.forEach(draw => draw(t));
    },
  };
  return api;
}
