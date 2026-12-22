import type { Kit } from '../runtime/kit/index.ts';
import { rng } from '../runtime/kit/random.ts';
import { listOf, within } from './section/basics.ts';
import { finite, mount, panel, settings, type Animation } from './stage.ts';

interface Fragment {
  angle: number;
  turn: number;
  speed: number;
  delay: number;
  size: number;
}

const duration = 1.6;

export function burstTimes(at: unknown): number[] {
  const times = listOf(at);
  if (!times.length) throw new Error('kit.motifs.burst: give a time or a list of times in at.');
  return times.map((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    throw new Error(`kit.motifs.burst: at ${index} takes a number of seconds. Received ${String(value).slice(0, 30)}.`);
  });
}

export function scatter(seed: number, count: number): Fragment[] {
  const sample = rng(seed);
  return Array.from({ length: count }, (_, i) => ({
    angle: ((i + sample()) / count - 0.5) * 2.65,
    speed: 0.8 + sample() * 0.74,
    turn: sample() * 600 - 300,
    delay: i ? sample() * 0.055 : 0,
    size: 0.55 + sample() * 0.8,
  }));
}

const colors = ['var(--main)', 'var(--second)', 'var(--accent)', '#fff'];

export function burst(kit: Kit, given: unknown): Animation {
  const options = settings(given);
  const times = burstTimes(options.at);
  const count = Math.max(1, Math.floor(finite(options.n, 12)));
  const start: unknown[] = Array.isArray(options.from) ? options.from : [];
  const x = finite(start[0], kit.W / 2), y = finite(start[1], kit.H / 2);
  const width = finite(options.size, kit.W / 40);
  const gravity = finite(options.gravity, kit.H * 2.4);
  const spread = finite(options.spread, 1) * kit.H;
  const make = options.make;
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
  const parts = times.flatMap((at, shot) => scatter(shot + 1, count).map((p, index) => {
    const r = width * p.size;
    const node = panel(el, `width:${r}px;height:${r}px;left:${x - r / 2}px;top:${y - r / 2}px`);
    if (typeof make === 'function') {
      const drawn: unknown = make(index);
      if (!(drawn instanceof Element)) throw new Error(`kit.motifs.burst: make(${index}) returned no element.`);
      node.append(drawn.isConnected || drawn.parentNode ? drawn.cloneNode(true) : drawn);
    } else {
      node.style.backgroundColor = colors[index % colors.length];
      node.style.clipPath = index % 2 ? 'ellipse(47% 28%)' : 'polygon(0 24%,94% 12%,100% 80%,16% 100%)';
    }
    const dx = p.speed * spread * Math.sin(p.angle);
    const dy = -p.speed * spread * Math.cos(p.angle);
    return (t: number) => {
      const age = t - at - p.delay;
      node.style.visibility = age >= 0 && t < at + duration ? 'visible' : 'hidden';
      node.style.transform = `translate(${age * dx}px,${age * (dy + age * gravity / 2)}px) rotate(${age * p.turn}deg)`;
      node.style.opacity = String(1 - within(t - at, duration * 0.7, duration));
    };
  }));
  mount(kit, options).appendChild(el);
  const render = (t: number) => parts.forEach(move => move(t));
  render(0);
  return { el, end: Math.max(...times) + duration, render };
}
