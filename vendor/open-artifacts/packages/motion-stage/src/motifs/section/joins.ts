import { clamp01, easeInOut, easeOut, isOneOf, mix, overshoot, readingSeconds, within, wordCount } from './basics.ts';

/** The ways one chapter hands over to the next. */
export const JOIN_NAMES = ['swipe', 'iris', 'shutter', 'circle', 'carry', 'split', 'fuse', 'tiles', 'calendar', 'halftone', 'poke', 'speak', 'dock', 'blockIn', 'minimise', 'wheel'] as const;
export type JoinName = (typeof JOIN_NAMES)[number];
/** Picked first when a chapter names none. */
export const FIRST_JOINS: readonly JoinName[] = ['swipe', 'iris', 'shutter', 'circle', 'carry'];
/** Drawn across the frame: never beside people or photos. */
export const ACROSS: readonly JoinName[] = ['poke', 'circle'];
/** Last a beat longer, so their section starts a beat late. */
export const LONG: readonly JoinName[] = ['split', 'tiles', 'calendar', 'halftone'];

const OTHER_NAMES: Record<string, JoinName> = {
  block: 'blockIn', blockin: 'blockIn', 'block-in': 'blockIn', minimize: 'minimise', speaks: 'speak', grid: 'tiles',
  avatars: 'tiles', blockTransition: 'blockIn', calendarStrip: 'calendar', carryThrough: 'carry', chipWheel: 'wheel',
  dockAndCaption: 'dock', halftoneMorph: 'halftone', pageSwipe: 'swipe', paperShutter: 'shutter',
};

export function joinNamed(name: string): JoinName | null {
  if (isOneOf(JOIN_NAMES, name)) return name;
  return Object.hasOwn(OTHER_NAMES, name) ? OTHER_NAMES[name] : null;
}

export interface JoinLook {
  W: number;
  H: number;
  beat: number;
  /** The ground it leaves and the ground it brings. */
  from: string;
  to: string;
  /** A color that stands out from both, for what sweeps across. */
  sweep: string;
  /** Words on `sweep`. */
  ink: string;
  font: string;
  dir: 'left' | 'right' | 'up' | 'down';
  /** A new copy of the carried object, fitted to a square `size` across, or null. */
  carry: (size: number) => HTMLElement | null;
  text: string[];
  items: string[];
}

/** One join, drawn the same on both sides of the cut: before it in the chapter that ends, after it in the one that starts. */
export interface JoinDrawing {
  el: HTMLElement;
  /** `s`: seconds from the cut, from -lead to end. `under` is the chapter beneath, to move with it. */
  draw(s: number, under: HTMLElement | null): void;
}

export interface Join {
  name: JoinName;
  /** Seconds it starts before the cut. */
  lead: number;
  /** Seconds after the cut it is done. */
  end: number;
  make(): JoinDrawing;
}

const layer = (W: number, H: number): HTMLElement => {
  const el = document.createElement('div');
  el.setAttribute('data-motif-join', '1');
  el.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none;overflow:hidden;z-index:30`;
  return el;
};
const div = (css: string, into: HTMLElement): HTMLElement => {
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;' + css;
  into.appendChild(el);
  return el;
};
const holder = (into: HTMLElement, look: JoinLook, size: number): HTMLElement | null => {
  const thing = look.carry(size);
  if (!thing) return null;
  const el = div(`left:0;top:0;width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px;will-change:transform,opacity`, into);
  el.appendChild(thing);
  return el;
};
const place = (el: HTMLElement | null, x: number, y: number, k = 1, turn = 0, o = 1): void => {
  if (!el) return;
  el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${turn.toFixed(1)}deg) scale(${Math.max(0, k).toFixed(4)})`;
  el.style.opacity = clamp01(o).toFixed(3);
};
/** Where an edge is along `dir` at progress u: 0 off one side, 1 off the other. */
const slideAxis = (dir: JoinLook['dir']): { x: number; y: number } => ({ x: dir === 'left' ? -1 : dir === 'right' ? 1 : 0, y: dir === 'up' ? -1 : dir === 'down' ? 1 : 0 });

type Make = (look: JoinLook, el: HTMLElement, lead: number, end: number) => (s: number, under: HTMLElement | null) => void;

const MOVES: Record<JoinName, { lead: number; end: number | ((look: JoinLook) => number); make: Make }> = {
  swipe: {
    lead: 0.5,
    end: 0.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const a = slideAxis(look.dir);
      const band = div(`left:${-W * 0.3}px;top:${-H * 0.3}px;width:${W * 1.6}px;height:${H * 1.6}px;background:${look.sweep};will-change:transform`, el);
      const edge = div(`left:${-W * 0.3}px;top:${-H * 0.3}px;width:${W * 1.6}px;height:${H * 1.6}px;background:${look.to};will-change:transform`, el);
      const c = holder(el, look, Math.min(W, H) * 0.24);
      return (s) => {
        const span = a.x !== 0 ? W * 1.6 : H * 1.6;
        const at = (k: number): string => `translate(${(a.x * mix(-span, span, k)).toFixed(1)}px,${(a.y * mix(-span, span, k)).toFixed(1)}px) skewX(${a.x ? -12 : 0}deg)`;
        const k = s < 0 ? 0.5 * easeOut(within(s, -lead, 0)) : 0.5 + 0.5 * easeInOut(within(s, 0, end));
        band.style.transform = at(k);
        edge.style.transform = at(Math.max(0, k - 0.18));
        edge.style.opacity = s < 0 ? '1' : '0';
        place(c, W / 2 + a.x * (k - 0.5) * W * 1.2, H / 2 + a.y * (k - 0.5) * H * 1.2, 1, (k - 0.5) * 40, 1 - within(s, end * 0.6, end));
      };
    },
  },
  iris: {
    lead: 0.5,
    end: 0.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const R = Math.hypot(W, H) / 2;
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep}`, el);
      const c = holder(el, look, Math.min(W, H) * 0.24);
      return (s) => {
        if (s < 0) {
          const r = R * easeOut(within(s, -lead, 0));
          field.style.clipPath = `circle(${r.toFixed(1)}px at 50% 50%)`;
          field.style.maskImage = '';
        } else {
          const r = R * easeInOut(within(s, end * 0.25, end));
          field.style.clipPath = '';
          field.style.maskImage = `radial-gradient(circle at 50% 50%, transparent ${r.toFixed(1)}px, #000 ${(r + 1).toFixed(1)}px)`;
        }
        place(c, W / 2, H / 2, s < 0 ? overshoot(within(s, -lead, 0)) : 1 - easeInOut(within(s, end * 0.2, end)), 0, 1);
      };
    },
  },
  shutter: {
    lead: 0.5,
    end: 0.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const n = 7;
      const slats = Array.from({ length: n }, (_, i) => div(`left:0;top:${((H / n) * i).toFixed(1)}px;width:${W}px;height:${(H / n + 1).toFixed(1)}px;background:${i % 2 ? look.sweep : look.to};transform-origin:50% ${i % 2 ? 0 : 100}%;will-change:transform`, el));
      const c = holder(el, look, Math.min(W, H) * 0.22);
      return (s) => {
        slats.forEach((slat, i) => {
          const d = (i / n) * 0.4;
          const k = s < 0 ? easeOut(within(s, -lead + d * lead, d * lead * 0.5)) : 1 - easeInOut(within(s, d * end, d * end + end * 0.6));
          slat.style.transform = `scaleY(${k.toFixed(4)})`;
        });
        place(c, W / 2, H / 2, s < 0 ? easeOut(within(s, -lead * 0.5, 0)) : 1, 0, 1 - within(s, end * 0.3, end * 0.7));
      };
    },
  },
  circle: {
    lead: 0.5,
    end: 1,
    make(look, el, lead, end) {
      const { W, H } = look;
      const field = div(`left:0;top:0;width:${W}px;height:${H}px`, el);
      const c = holder(el, look, Math.min(W, H) * 0.26);
      return (s) => {
        const sweep = s < 0 ? within(s, -lead, 0) : 1 - easeInOut(within(s, end * 0.3, end));
        const from = s < 0 ? 0 : 360 * (1 - sweep);
        field.style.background = `conic-gradient(from ${from.toFixed(1)}deg at 50% 50%, ${look.sweep} 0deg ${(sweep * 360).toFixed(1)}deg, transparent ${(sweep * 360).toFixed(1)}deg)`;
        place(c, W / 2, H / 2, s < 0 ? overshoot(within(s, -lead, 0)) : 1 - within(s, end * 0.5, end), (s / look.beat) * 180, 1);
      };
    },
  },
  carry: {
    lead: 0.5,
    end: 1,
    make(look, el, lead, end) {
      const { W, H } = look;
      const U = Math.min(W, H);
      const disc = div(`left:${W / 2 - U * 0.5}px;top:${H / 2 - U * 0.5}px;width:${U}px;height:${U}px;border-radius:50%;background:${look.sweep};will-change:transform`, el);
      const c = holder(el, look, U * 0.3);
      const big = Math.hypot(W, H) / U;
      return (s) => {
        const grow = s < 0 ? easeInOut(within(s, -lead, 0)) : 1 - easeInOut(within(s, end * 0.2, end * 0.85));
        disc.style.transform = `scale(${(grow * big).toFixed(4)})`;
        const k = s < 0 ? mix(0.4, 2.4, easeInOut(within(s, -lead, 0))) : mix(2.4, 0.5, easeInOut(within(s, 0, end)));
        place(c, mix(W / 2, W * 0.86, s < 0 ? 0 : easeInOut(within(s, end * 0.4, end))), mix(H / 2, H * 0.84, s < 0 ? 0 : easeInOut(within(s, end * 0.4, end))), k, 0, 1 - within(s, end * 0.85, end));
      };
    },
  },
  split: {
    lead: 0.5,
    end: 1.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const U = Math.min(W, H);
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep}`, el);
      const many = Array.from({ length: 8 }, () => holder(el, look, U * 0.18));
      return (s) => {
        field.style.opacity = (s < 0 ? within(s, -lead, -lead * 0.3) : 1 - within(s, end * 0.55, end)).toFixed(3);
        many.forEach((c, i) => {
          const a = (i / many.length) * Math.PI * 2 + 0.4;
          const out = s < 0 ? 0 : easeOut(within(s, end * 0.15, end * 0.75));
          place(c, W / 2 + Math.cos(a) * out * W * 0.36, H / 2 + Math.sin(a) * out * H * 0.34, s < 0 ? overshoot(within(s, -lead * 0.6, 0)) : 1 - 0.3 * out, out * 30, i === 0 || s >= 0 ? 1 - within(s, end * 0.7, end) : 0);
        });
      };
    },
  },
  fuse: {
    lead: 0.75,
    end: 1,
    make(look, el, lead, end) {
      const { W, H } = look;
      const U = Math.min(W, H);
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep}`, el);
      const many = Array.from({ length: 8 }, () => holder(el, look, U * 0.18));
      return (s) => {
        field.style.opacity = (s < 0 ? within(s, -lead, -lead * 0.5) : 1 - within(s, end * 0.4, end)).toFixed(3);
        many.forEach((c, i) => {
          const a = (i / many.length) * Math.PI * 2 + 0.4;
          const inn = s < 0 ? easeInOut(within(s, -lead, 0)) : 1;
          place(c, W / 2 + Math.cos(a) * (1 - inn) * W * 0.5, H / 2 + Math.sin(a) * (1 - inn) * H * 0.5, s < 0 ? 1 : mix(1.4, 0, easeInOut(within(s, end * 0.3, end))), (1 - inn) * -40, s >= 0 && i > 0 ? 0 : 1);
        });
      };
    },
  },
  tiles: {
    lead: 0.5,
    end: 1.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const cols = 6;
      const rows = 4;
      const tiles = Array.from({ length: cols * rows }, (_, i) => {
        const t = div(`left:${((W / cols) * (i % cols)).toFixed(1)}px;top:${((H / rows) * Math.floor(i / cols)).toFixed(1)}px;width:${(W / cols + 1).toFixed(1)}px;height:${(H / rows + 1).toFixed(1)}px;background:${look.sweep};display:grid;place-items:center;will-change:transform`, el);
        t.innerHTML = `<svg viewBox="0 0 24 24" style="width:34%;height:34%"><path d="M5 12.5l4.5 4.5L19 7.5" style="fill:none;stroke:${look.ink};stroke-width:3;stroke-linecap:round;stroke-linejoin:round"/></svg>`;
        return t;
      });
      return (s) => {
        tiles.forEach((tile, i) => {
          const d = (((i % cols) + Math.floor(i / cols)) / (cols + rows)) * 0.6;
          const k = s < 0 ? easeOut(within(s, -lead + d * lead, d * lead * 0.4 + 0.001)) : 1 - easeInOut(within(s, end * (0.45 + d * 0.5), end * (0.55 + d * 0.5)));
          tile.style.transform = `perspective(800px) rotateY(${((1 - k) * 90).toFixed(1)}deg)`;
          tile.style.opacity = k > 0.02 ? '1' : '0';
          const tick = tile.firstElementChild;
          if (tick instanceof SVGElement) tick.style.opacity = within(s, end * 0.05 + d * end * 0.3, end * 0.15 + d * end * 0.3).toFixed(3);
        });
      };
    },
  },
  calendar: {
    lead: 0.5,
    end: 1.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep}`, el);
      const days = look.items.length > 0 ? look.items : ['', '', '', '', '', ''];
      const size = Math.min((W * 0.84) / days.length, H * 0.3);
      const strip = div(`left:${(W - size * days.length) / 2}px;top:${(H - size) / 2}px;width:${size * days.length}px;height:${size}px;display:flex;will-change:transform`, el);
      const squares = days.map((day) => {
        const sq = document.createElement('div');
        sq.style.cssText = `width:${size * 0.9}px;height:${size * 0.9}px;margin:${size * 0.05}px;border-radius:${size * 0.12}px;background:${look.to};color:${look.ink};display:grid;place-items:center;font:800 ${size * 0.2}px ${look.font};position:relative`;
        sq.setAttribute('data-motif-words', 'join');
        sq.innerHTML = `<span>${day.replace(/[<&]/g, '')}</span><svg viewBox="0 0 24 24" style="position:absolute;inset:18%;opacity:0"><path d="M5 12.5l4.5 4.5L19 7.5" style="fill:none;stroke:${look.sweep};stroke-width:3;stroke-linecap:round"/></svg>`;
        strip.appendChild(sq);
        return sq;
      });
      return (s) => {
        field.style.opacity = (s < 0 ? within(s, -lead, 0) : 1 - within(s, end * 0.75, end)).toFixed(3);
        strip.style.transform = `translateX(${((s < 0 ? 1 - easeOut(within(s, -lead, 0)) : -easeInOut(within(s, end * 0.75, end))) * W).toFixed(1)}px)`;
        squares.forEach((sq, i) => {
          const tick = sq.lastElementChild;
          if (tick instanceof SVGElement) tick.style.opacity = within(s, end * (0.1 + (i / squares.length) * 0.5), end * (0.18 + (i / squares.length) * 0.5)).toFixed(3);
        });
      };
    },
  },
  halftone: {
    lead: 0.5,
    end: 1.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const U = Math.min(W, H);
      const g = U * 0.08;
      const dots = div(`left:0;top:0;width:${W}px;height:${H}px;background-size:${g.toFixed(1)}px ${g.toFixed(1)}px`, el);
      const c = holder(el, look, U * 0.5);
      return (s) => {
        const k = s < 0 ? easeInOut(within(s, -lead, 0)) : 1 - easeInOut(within(s, end * 0.4, end));
        dots.style.backgroundImage = `radial-gradient(circle, ${look.sweep} ${(g * 0.72 * k).toFixed(1)}px, transparent ${(g * 0.72 * k + 0.5).toFixed(1)}px)`;
        place(c, W / 2, H / 2, s < 0 ? 1 : 1 - within(s, 0, end * 0.5), 0, s < 0 ? within(s, -lead * 0.4, 0) : 1 - within(s, 0, end * 0.5));
      };
    },
  },
  poke: {
    lead: 0.5,
    end: 0.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const R = Math.hypot(W, H) / 2;
      const hole = div(`left:${W / 2 - R}px;top:${H / 2 - R}px;width:${R * 2}px;height:${R * 2}px;border-radius:50%;background:${look.sweep};will-change:transform`, el);
      const c = holder(el, look, Math.min(W, H) * 0.24);
      return (s) => {
        const k = s < 0 ? overshoot(within(s, -lead * 0.6, 0)) : 1 - easeInOut(within(s, end * 0.3, end));
        hole.style.transform = `scale(${Math.max(0, k).toFixed(4)})`;
        place(c, W / 2, H / 2, s < 0 ? mix(0.6, 1.3, within(s, -lead, 0)) : mix(1.3, 0, within(s, end * 0.3, end)), 0, 1);
      };
    },
  },
  speak: {
    lead: 0.5,
    end: (look) => 0.25 + readingSeconds(look.text.join(' ')) / look.beat + 0.5,
    make(look, el, lead, end) {
      const { W, H } = look;
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep}`, el);
      const card = div(`left:${W * 0.12}px;top:${H * 0.3}px;width:${W * 0.76}px;height:${H * 0.4}px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;color:${look.ink};font:800 ${(Math.min(W, H) * 0.1).toFixed(1)}px/1.05 ${look.font};letter-spacing:-0.02em`, el);
      card.setAttribute('data-motif-words', 'join');
      for (const line of look.text) {
        const row = document.createElement('div');
        row.textContent = line;
        card.appendChild(row);
      }
      return (s) => {
        field.style.opacity = (s < 0 ? within(s, -lead, 0) : 1 - within(s, end - 0.5 * look.beat, end)).toFixed(3);
        const land = s < 0 ? 0 : easeOut(within(s, 0, 0.35 * look.beat));
        card.style.opacity = (land * (1 - within(s, end - 0.6 * look.beat, end - 0.3 * look.beat))).toFixed(3);
        card.style.transform = `scale(${mix(1.2, 1, land).toFixed(4)})`;
      };
    },
  },
  dock: {
    lead: 0.5,
    end: (look) => 0.5 + readingSeconds(look.text.join(' ')) / look.beat + 0.5,
    make(look, el, lead, end) {
      const { W, H } = look;
      const U = Math.min(W, H);
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep}`, el);
      const card = div(`left:${W * 0.1}px;top:${H * 0.62}px;width:${W * 0.8}px;min-height:${H * 0.22}px;box-sizing:border-box;padding:${U * 0.035}px ${U * 0.05}px;border-radius:${U * 0.05}px;background:${look.to};color:${look.ink};display:flex;align-items:center;gap:${U * 0.04}px;font:800 ${(U * 0.07).toFixed(1)}px/1.1 ${look.font};box-shadow:0 ${U * 0.02}px ${U * 0.06}px rgba(0,0,0,.25)`, el);
      card.setAttribute('data-motif-words', 'join');
      const c = document.createElement('div');
      c.style.cssText = `flex:none;width:${U * 0.16}px;height:${U * 0.16}px;position:relative`;
      const thing = look.carry(U * 0.16);
      if (thing) c.appendChild(thing);
      const words = document.createElement('div');
      words.textContent = look.text.join(' ');
      card.append(c, words);
      return (s) => {
        field.style.opacity = (s < 0 ? within(s, -lead, 0) : 1 - within(s, end - 0.5 * look.beat, end)).toFixed(3);
        const up = s < 0 ? 0 : easeOut(within(s, 0, 0.4 * look.beat));
        const away = within(s, end - 0.6 * look.beat, end - 0.2 * look.beat);
        card.style.transform = `translateY(${((1 - up) * H * 0.5 + away * H * 0.5).toFixed(1)}px)`;
        card.style.opacity = s < 0 ? '0' : '1';
      };
    },
  },
  wheel: {
    lead: 1,
    end: (look) => joinBeats('wheel', look.beat, look.text, look.items),
    make(look, el, lead, end) {
      const { W, H, items, text, font, sweep, to, ink } = look;
      const card = div('inset:0;display:grid;place-items:center', el);
      card.style.backgroundColor = sweep;
      card.style.fontFamily = font;
      const diameter = Math.min(W, H) * 0.85;
      const wheel = div(`width:${diameter}px;height:${diameter}px;border:1px solid;border-radius:50%`, card);
      wheel.style.color = ink;
      const wordWidth = Math.min(W * 0.28, diameter * 1.9 / items.length);
      const chips = items.map((label, i) => {
        const angle = Math.PI * 2 * (i + 1) / items.length;
        const x = 50 + 50 * Math.sin(angle), y = 50 - 50 * Math.cos(angle);
        const chip = div(`left:${x}%;top:${y}%;border-radius:999px;padding:.25em .65em;font-weight:750;white-space:nowrap`, wheel);
        chip.style.fontSize = Math.min(diameter / 11, wordWidth * 1.5 / Math.max(2, label.length)) + 'px';
        chip.style.backgroundColor = ink;
        chip.style.color = sweep;
        chip.textContent = label;
        return chip;
      });
      const caption = div('width:56%;text-align:center;font-weight:850;white-space:pre-line', card);
      caption.style.color = ink;
      caption.style.fontSize = Math.min(W, H) * 0.1 + 'px';
      caption.textContent = text.join('\n');
      return (s) => {
        const appear = within(s, -lead, 0), depart = within(s, end - look.beat, end);
        const spin = 1 - easeOut(within(s, -lead, look.beat));
        card.style.clipPath = `circle(${85 * (easeOut(appear) - easeInOut(depart))}% at 50% 50%)`;
        wheel.style.transform = `rotate(${spin * 240}deg) scale(${0.8 + 0.2 * appear})`;
        chips.forEach((chip, index) => {
          const last = index === chips.length - 1;
          chip.style.transform = `translate(-50%,-50%) rotate(${-spin * 240}deg) scale(${last ? 1.18 : 1})`;
          if (last) chip.style.boxShadow = `0 0 0 4px ${to}`;
        });
        caption.style.opacity = String(within(s, 0, look.beat / 2));
      };
    },
  },
  blockIn: {
    lead: 0.5,
    end: 0.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const n = 4;
      const blocks = Array.from({ length: n }, (_, i) => div(`left:0;top:${((H / n) * i).toFixed(1)}px;width:${W}px;height:${(H / n + 1).toFixed(1)}px;background:${i % 2 ? look.to : look.sweep};will-change:transform`, el));
      return (s) => {
        blocks.forEach((block, i) => {
          const side = i % 2 ? 1 : -1;
          const d = i * 0.12;
          const k = s < 0 ? 1 - easeOut(within(s, -lead + d * lead, d * lead * 0.5)) : easeInOut(within(s, d * end, d * end + end * 0.55));
          block.style.transform = `translateX(${(side * k * W * (s < 0 ? 1 : -1)).toFixed(1)}px)`;
        });
      };
    },
  },
  minimise: {
    lead: 0.75,
    end: 0.75,
    make(look, el, lead, end) {
      const { W, H } = look;
      const field = div(`left:0;top:0;width:${W}px;height:${H}px;background:${look.sweep};z-index:-1`, el);
      return (s, under) => {
        if (s < 0) {
          const k = easeInOut(within(s, -lead, 0));
          field.style.opacity = '0';
          if (under) {
            under.style.transform = `translateY(${(k * -H * 0.1).toFixed(1)}px) scale(${mix(1, 0.42, k).toFixed(4)})`;
            under.style.borderRadius = `${(k * 40).toFixed(1)}px`;
            under.style.boxShadow = k > 0 ? `0 0 0 ${(k * 4000).toFixed(0)}px ${look.sweep}` : '';
          }
        } else {
          field.style.opacity = (1 - easeInOut(within(s, end * 0.2, end))).toFixed(3);
          field.style.transform = `translateY(${(easeInOut(within(s, end * 0.2, end)) * H).toFixed(1)}px)`;
        }
      };
    },
  },
};

/** Words for a join that says something: speak with more than six words plays as dock. */
export function joinWords(name: JoinName, text: string[]): { name: JoinName; why: string | null } {
  const said = wordCount(text.join(' '));
  if (name === 'speak' && said > 6)
    return { name: 'dock', why: `speak shows ${said} words, too many to hold on a plain card, so it plays as dock. Give speak 6 words or fewer (12 characters of Chinese or Japanese).` };
  return { name, why: null };
}

/** A manual join has one beat of lead. A card holds to a half-beat boundary after its words have settled. */
export function joinBeats(name: JoinName, beat: number, text: string[], items: string[]): number {
  if (name === 'wheel' || name === 'dock' || name === 'speak' || (name === 'shutter' && text.length > 0)) {
    const line = name === 'wheel' ? [...text, items.at(-1) ?? ''] : text;
    const hold = Math.max(1.5, readingSeconds(line.join(' ')));
    const settle = 0.05;
    const travel = name === 'wheel' ? 2 : name === 'dock' ? 1.5 : 1;
    return travel + Math.ceil(2 * (hold + settle) / beat) / 2;
  }
  if (name === 'poke' || name === 'halftone') return 1.5;
  return LONG.includes(name) ? 2 : 1;
}

/** The join `name` with `look`, its times in seconds. */
export function makeJoin(name: JoinName, look: JoinLook, timing?: Pick<Join, 'lead' | 'end'>): Join {
  const move = MOVES[name];
  const lead = timing?.lead ?? move.lead * look.beat;
  const end = timing?.end ?? (typeof move.end === 'function' ? move.end(look) : move.end) * look.beat;
  return {
    name,
    lead,
    end,
    make() {
      const el = layer(look.W, look.H);
      const draw = move.make(look, el, lead, end);
      return {
        el,
        draw(s, under) {
          const on = s >= -lead && s <= end;
          el.style.display = on ? '' : 'none';
          if (!on) {
            if (under && name === 'minimise') {
              under.style.transform = '';
              under.style.boxShadow = '';
              under.style.borderRadius = '';
            }
            return;
          }
          draw(s, under);
        },
      };
    },
  };
}
