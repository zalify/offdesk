import type { Kit } from '../runtime/kit/index.ts';
import { easeInOut, mix, within } from './section/basics.ts';
import { color, finite, mount, panel, settings, type Settings } from './stage.ts';

interface Camera {
  cx: number;
  cy: number;
  z: number;
  v: number;
  phase: number;
}

interface Calendar {
  el: HTMLElement;
  squares: HTMLElement[];
  holders: Record<number, HTMLElement>;
  program(schedule: unknown): Calendar;
  cam(t: number): Camera;
  done(t: number): number;
  render(t: number): Camera;
}

interface Strip {
  days: number;
  first: number;
  last: number;
  start: number;
  weekdays: string[];
  paperHeight: number;
  screenHeight: number;
  zoom: number;
  scale: number;
}

const DAY = 24 * 60 * 60 * 1000;
const SIDE = 1080;
const SPACING = SIDE + 120;
const error = (text: string): never => { throw new Error('kit.motifs.calendarStrip: ' + text); };

export function stripLayout(width: number, height: number, o: Settings): Strip {
  const days = o.days ?? 10;
  if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1) return error('days takes a positive whole number.');
  const index = (i: unknown, name: string): number => {
    if (typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < days) return i;
    return error(`${name} must be a square index in 0..${days - 1}.`);
  };
  const start = o.start ?? '2026-01-05';
  const iso = typeof start === 'string' && /^\d{4}-\d\d-\d\d$/.test(start) ? Date.parse(start) : NaN;
  if (!Number.isFinite(iso)) error('start must be an ISO date, YYYY-MM-DD.');
  const weekdays = o.weekdays ?? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (!Array.isArray(weekdays) || weekdays.length !== 7) return error('weekdays needs seven names, from Sunday.');
  for (const field of ['screens', 'content']) {
    for (const key of Object.keys(settings(o[field]))) index(Number(key), field + '[' + key + ']');
  }
  const screenHeight = Math.round(SIDE * height / width);
  return {
    days, first: index(o.from ?? 0, 'from'), last: index(o.to ?? days - 1, 'to'),
    start: iso, weekdays: weekdays.map(String), screenHeight, paperHeight: Math.max(SIDE, screenHeight + 472),
    scale: width / SIDE, zoom: finite(o.zoom, 0.74),
  };
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Hold one screen, pull out to show the strip, travel to the chosen square and push in. */
export function stripCamera(strip: Strip, timing: Settings): (time: number) => Camera {
  const begin = finite(timing.t0, Infinity);
  const leave = begin + Math.max(0, finite(timing.zoomOut, 0.9));
  const arrive = leave + Math.max(0, finite(timing.pan, 2.6));
  const finish = arrive + Math.max(0, finite(timing.zoomIn, 0.9));
  const start = strip.first * SPACING + SIDE / 2;
  const distance = (strip.last - strip.first) * SPACING;
  const y = strip.paperHeight - strip.screenHeight / 2 - 60;
  return (time) => {
    const phase = [begin, leave, arrive, finish].filter(edge => time >= edge).length;
    const away = easeInOut(within(time, begin, leave)) * (1 - easeInOut(within(time, arrive, finish)));
    const fraction = within(time, leave, arrive);
    const progress = smooth(fraction);
    const speed = 36 * progress * (1 - progress) * fraction * (1 - fraction);
    return {
      cx: start + smooth(progress) * distance,
      cy: mix(y, strip.paperHeight / 2, away),
      z: strip.scale * (strip.zoom / strip.scale) ** away,
      v: phase === 2 ? distance * speed / (arrive - leave) : 0,
      phase,
    };
  };
}

export function calendar(kit: Kit, input: unknown): Calendar {
  const o = settings(input);
  const { W, H } = kit;
  const strip = stripLayout(W, H, o);
  const { days, weekdays, paperHeight, scale } = strip;
  const screenTop = paperHeight - strip.screenHeight - 60;
  const holders: Record<number, HTMLElement> = {};
  const screens = settings(o.screens), content = settings(o.content);
  const el = panel(mount(kit, o), 'inset:0;overflow:hidden');
  el.style.backgroundColor = color(o.ground, 'var(--ground)');
  const belt = panel(el, 'transform-origin:0 0;left:0;top:0');
  const squares: HTMLElement[] = [];
  const paper = color(o.paper, '#fff'), ink = color(o.ink, 'var(--second)');
  const blur = finite(o.blur, 1);
  const margin = Math.ceil(W / SPACING / Math.max(0.2, strip.zoom)) + 1;
  for (let day = -margin; day < days + margin; day++) {
    const card = panel(belt, `top:0;left:${day * SPACING}px;width:${SIDE}px;height:${paperHeight}px;border-radius:48px;overflow:hidden;box-shadow:0 14px 26px #0002`);
    card.style.backgroundColor = paper;
    card.style.color = ink;
    const stamp = new Date(strip.start + day * DAY);
    const header = panel(card, 'inset:30px 66px auto;display:flex;justify-content:space-between;align-items:baseline;font-size:128px;font-weight:750');
    header.style.fontFamily = kit.fonts.display || kit.fonts.sans;
    header.append(weekdays[stamp.getUTCDay()]);
    const number = document.createElement('strong');
    number.style.fontSize = '230px';
    number.textContent = String(stamp.getUTCDate());
    header.append(number);
    panel(card, 'top:368px;left:66px;right:66px;border-top:6px solid;opacity:.18');
    if (day < 0 || day >= days) continue;
    squares.push(card);
    const full = screens[day] != null;
    const node = screens[day] ?? content[day];
    if (node == null) continue;
    if (!(node instanceof Element)) return error(`${full ? 'screens' : 'content'}[${day}] takes an element.`);
    const inset = full ? 0 : 72;
    const holder = panel(card, `top:${full ? screenTop : paperHeight * 0.45}px;left:${inset}px;width:${W}px;height:${H}px;overflow:hidden;transform-origin:0 0;transform:scale(${(SIDE - inset * 2) / W})`);
    if (full) holder.style.borderRadius = '24px';
    holder.append(node);
    holders[day] = holder;
  }
  let camera = stripCamera(strip, {});
  const api: Calendar = {
    el, holders, squares,
    program(schedule) {
      camera = stripCamera(strip, settings(schedule));
      return api;
    },
    cam: t => camera(t),
    done: t => Number(camera(t).phase === 4),
    render(t) {
      const view = camera(t);
      belt.style.transform = `translate(${W / 2}px,${H / 2}px) scale(${view.z}) translate(${-view.cx}px,${-view.cy}px)`;
      const spread = Math.abs(view.v) / SIDE * blur;
      belt.style.filter = spread > 0.01 ? `blur(${spread.toFixed(2)}px)` : 'none';
      for (const [index, holder] of Object.entries(holders)) {
        if (!screens[index]) continue;
        const attached = (Number(index) === strip.first && view.phase < 2) || (Number(index) === strip.last && view.phase > 2);
        holder.style.borderRadius = attached && view.z === scale ? '' : '24px';
      }
      return view;
    },
  };
  api.render(0);
  return api;
}
