import type { Kit } from '../runtime/kit/index.ts';
import { logoElement } from './logo.ts';
import { clamp01, easeOut, listOf, mix, overshoot, within } from './section/basics.ts';
import { color, finite, location, mount, panel, settings, type Animation, type Settings } from './stage.ts';

type Opening = 'part' | 'iris' | 'close';
type Timeline = Partial<Record<Opening, [number, number]>> & { logo?: number };

interface Sheet {
  el: HTMLElement;
  w: number;
  h: number;
  ox: number;
  oy: number;
  tilt: number;
}

interface Shutter extends Animation {
  sheets: Sheet[];
  plate: HTMLElement;
  lock: HTMLElement;
  lines: HTMLElement[];
  program(steps: unknown): Shutter;
  timeline(): Timeline;
  openness(t: number): number;
  covers(t: number): boolean;
}

interface Slide {
  kind: Opening;
  at: number;
  delay: number;
  dur: number;
  options: Settings;
}

interface Plan {
  end: number;
  slides: Slide[];
  timeline: Timeline;
}

export function shutterPlan(style: Settings, steps: unknown): Plan {
  if (!Array.isArray(steps)) throw new Error('kit.motifs.paperShutter: program takes a list of steps.');
  const plan: Plan = { end: 0, slides: [], timeline: {} };
  for (const step of steps) {
    const [key] = Object.keys(settings(step));
    if (key === 'closed') continue;
    const options = settings(settings(step)[key]);
    const at = finite(options.at, NaN);
    if (!Number.isFinite(at)) throw new Error(`kit.motifs.paperShutter: program() step ${key} needs a numeric at`);
    const kind = key === 'open' ? 'part' : key;
    if (kind === 'logo') {
      plan.timeline.logo = at;
      plan.end = Math.max(plan.end, at + finite(style.pop, 0.3));
    } else if (kind === 'part' || kind === 'close' || kind === 'iris') {
      const lag = kind === 'close' ? 0 : finite(style.stagger, 0.07);
      const delay = Math.max(0, finite(options.stagger, lag));
      const sec = finite(style[kind], kind === 'close' ? 0.35 : 0.6);
      const dur = Math.max(0, finite(options.dur, sec));
      const until = at + dur + delay;
      plan.slides.push({ kind, options, at, dur, delay });
      plan.timeline[kind] = [at, until];
      plan.end = Math.max(plan.end, until);
    }
  }
  plan.slides.sort((a, b) => a.at - b.at);
  return plan;
}

export function shutter(kit: Kit, input: unknown): Shutter {
  const o = settings(input);
  const { W, H } = kit;
  const el = panel(mount(kit, o), 'inset:0;overflow:hidden;pointer-events:none');
  el.style.zIndex = String(Math.floor(finite(o.zIndex, 60)));
  const tone = color(o.color, 'var(--main)');
  const radius = Math.max(0, finite(o.radius, 16));
  const lip = Math.max(0, finite(o.lip, 4));
  const over = Math.max(0, finite(o.overlap, 10));
  const shadow = clamp01(finite(o.shadow, 0.24));
  const tilt = finite(o.tilt, 1.2);
  const plate = panel(el, `border-radius:${radius}px;box-shadow:0 0 0 ${lip}px rgb(0 0 0 / ${shadow})`);
  const sheets = Array.from({ length: 4 }, (_, i): Sheet => {
    const sign = i % 2 === 0 ? -1 : 1;
    const w = i < 2 ? W * 0.64 : W * 1.4, h = i < 2 ? H * 1.4 : H * 0.64;
    const ox = i < 2 ? W / 2 - (sign === -1 ? w - over : over) : (W - w) / 2;
    const oy = i < 2 ? (H - h) / 2 : H / 2 - (sign === -1 ? h - over : over);
    const sheet = panel(el, `left:${ox}px;top:${oy}px;width:${w}px;height:${h}px;border-radius:${radius}px;box-shadow:0 6px 24px rgb(0 0 0 / ${shadow})`);
    sheet.style.backgroundColor = tone;
    sheet.style.backgroundImage = `linear-gradient(${i * 90}deg, #ffffff24, transparent 44%, #0001)`;
    return { el: sheet, w, h, ox, oy, tilt: sign * tilt };
  });
  const lock = panel(el, 'inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center');
  const text = settings(o.text);
  const lines = listOf(text.lines ?? (typeof o.text === 'string' ? o.text : [])).slice(0, 2).map(label => {
    const line = document.createElement('div');
    line.textContent = String(label);
    line.style.fontFamily = typeof text.font === 'string' ? text.font : kit.fonts.display;
    line.style.fontSize = finite(text.size, Math.min(160, W / 10)) + 'px';
    line.style.fontWeight = String(finite(text.weight, 600));
    line.style.color = color(text.color, 'var(--ground)');
    lock.appendChild(line);
    return line;
  });
  const mark = o.logo == null ? null : logoElement(kit, { logo: o.logo, h: finite(o.logoHeight, Math.min(W, H) * 0.13) });
  if (mark) lock.appendChild(mark);

  let plan = shutterPlan(o, []);
  const span = [W / 2 + 70, H / 2 + 70];
  function pose(t: number) {
    const offsets = [0, 0, 0, 0];
    let moving = false;
    let window: Slide | undefined;
    for (const slide of plan.slides) {
      if (t < slide.at) break;
      const { kind, at, dur, delay, options } = slide;
      const iris = kind === 'iris';
      const box = iris ? location(kit, options.to) : null;
      const pad = finite(options.pad, 18) + over;
      if (iris) window = slide;
      moving = t < at + dur + delay;
      const target = box
        ? [W / 2 - box.x + pad, box.x + box.w - W / 2 + pad, H / 2 - box.y + pad, box.y + box.h - H / 2 + pad]
        : kind === 'close' ? [0, 0, 0, 0] : [span[0], span[0], span[1], span[1]];
      for (let i = 0; i < 4; i++) {
        const start = at + (i < 2 ? delay : 0);
        const u = within(t, start, start + dur);
        offsets[i] = mix(offsets[i], target[i], iris ? easeOut(u) : u ** 3);
      }
    }
    const opening = clamp01(Math.min(...offsets.map((shift, i) => shift / span[i < 2 ? 0 : 1])));
    return { offsets, opening, moving, window };
  }
  const api: Shutter = {
    el, sheets, plate, lock, lines, end: 0,
    program(steps) {
      plan = shutterPlan(o, steps);
      api.end = plan.end;
      return api;
    },
    timeline: () => structuredClone(plan.timeline),
    openness: t => pose(t).opening,
    covers(t) {
      const { moving, opening } = pose(t);
      return !moving && opening === 0;
    },
    render(t) {
      const { offsets, opening, window } = pose(t);
      sheets.forEach((sheet, i) => {
        const travel = offsets[i] * (i % 2 === 0 ? -1 : 1);
        const shake = finite(o.breathe, 1.5) * Math.sin(t * 2 + i) * (1 - opening);
        const x = i < 2 ? travel : shake, y = i < 2 ? shake : travel;
        sheet.el.style.transform = `translate(${x}px,${y}px) rotate(${sheet.tilt * (1 - opening)}deg)`;
      });
      plate.style.opacity = '0';
      if (window) {
        const [left, right, top, bottom] = offsets;
        plate.style.left = W / 2 - left + 'px';
        plate.style.top = H / 2 - top + 'px';
        plate.style.width = Math.max(0, left + right) + 'px';
        plate.style.height = Math.max(0, top + bottom) + 'px';
        const lead = finite(window.options.fadeLead, finite(o.fadeLead, 0.15));
        const fade = finite(window.options.fadeDur, finite(o.fadeDur, 0.25));
        const at = window.at + window.dur - lead;
        plate.style.opacity = String(within(t, at, at + fade) * within(opening, 0, 0.025));
      }
      lock.style.opacity = String(1 - within(opening, 0, 0.12));
      lines.forEach(line => { line.style.transform = `scale(${1 + finite(text.creep, 0) * t})`; });
      if (mark) {
        const show = plan.timeline.logo;
        const k = show === undefined ? 1 : within(t, show, show + finite(o.pop, 0.3));
        mark.style.transform = `scale(${overshoot(k)})`;
      }
    },
  };
  api.render(0);
  return api;
}
