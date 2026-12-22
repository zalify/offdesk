import { clamp01, lerp } from '../kit/math.ts';
import { num, type Values } from '../figures/space.ts';

interface Cue {
  start: number;
  end: number;
  value: number;
  linear: boolean;
}

/** Evaluate from the base value on every seek. Scripts can also submit a cue in render(). */
export class Track {
  private cues: Cue[] = [];
  base: number;
  constructor(initial: number) {
    this.base = initial;
  }
  cue(options: Values) {
    const start = num(options.from);
    const end = num(options.to, start + 1);
    const value = num(options.value, 1);
    const linear = !!options.spin;
    if (this.cues.some((c) => c.start === start && c.end === end && c.value === value && c.linear === linear)) return;
    this.cues.push({ start, end, value, linear });
    this.cues.sort((a, b) => a.start - b.start);
  }
  at(t: number) {
    let result = this.base;
    for (const c of this.cues) {
      if (c.start > t) break;
      const p = c.end <= c.start ? 1 : clamp01((t - c.start) / (c.end - c.start));
      result = lerp(result, c.value, c.linear ? p : p * p * (3 - 2 * p));
    }
    return result;
  }
}

export class Shape {
  el: SVGGElement;
  kind: string;
  unit: number;
  x = 0;
  y = 0;
  readonly direction: number;
  constructor(group: SVGGElement, kind: string, h: number, opts: Values) {
    this.el = group;
    this.kind = kind;
    this.unit = h;
    this.direction = opts.flip ? -1 : 1;
    this.el.setAttribute('class', 'thing thing-' + kind + (typeof opts.class === 'string' ? ' ' + opts.class : ''));
    this.position(0, 0);
  }
  protected position(x: number, y: number, angle = 0, sx = 1, sy = 1) {
    this.x = x;
    this.y = y;
    const scale = sx === this.direction && sy === 1 ? '' : ` scale(${sx * this.direction} ${sy})`;
    const twist = angle ? ` rotate(${angle})` : '';
    this.el.setAttribute('transform', `translate(${x} ${y})${twist}${scale}`);
    return this;
  }
  shapes() {
    return this.el.querySelectorAll('path').length;
  }
}
