import type { Creature } from './kinds.ts';
import { Drawing, oval, bone, polygon, curve, place, type Light } from './paint.ts';
import {
  add,
  between,
  clamp,
  len,
  list,
  move,
  mul,
  num,
  orient,
  point,
  rad,
  record,
  shadeColor,
  sideOf,
  str,
  sub,
  unit,
  v,
  type V,
  type Side,
  type Notice,
} from './space.ts';
import type { Motion } from './timing.ts';

/** Project the local forward, vertical and lateral axes onto the film. */
export class CreatureDrawing extends Drawing {
  readonly motion: Motion;
  readonly kind: Creature;
  readonly front: number;
  readonly side: number;
  readonly dir: number;
  readonly note: Notice;
  readonly floor: V;
  readonly time: number;
  constructor(kind: Creature, m: Motion, note: Notice, light?: Light) {
    super(v(m.x, m.y), m.size, m.meter, sideOf(m.facing), light);
    this.continuous = true;
    this.simplicity = kind.field('simple', 0);
    this.motion = m;
    this.kind = kind;
    this.note = note;
    this.floor = v(m.x, m.y);
    this.time = m.now;
    this.front = Math.cos(m.facing * rad);
    this.side = Math.sin(m.facing * rad);
    this.dir = this.side < 0 ? -1 : 1;
  }
  point(x: number, y: number, z = 0, root = this.floor): V {
    return orient(root, this.motion.facing, z * this.size, y * this.size, x * this.size);
  }
  color(name: string, base?: string): string {
    return this.kind.palette[name] ?? base ?? this.kind.palette.coat!;
  }
  handle(name: string, natural: V, reach = 1.3): V {
    const keys = this.motion;
    const alternate = /[LR]$/.test(name) ? name.slice(0, -1) + (name.endsWith(this.near) ? 'Near' : 'Far') : name;
    const goal = keys.target(name, alternate === name ? natural : keys.target(alternate, natural));
    const delta = sub(goal, natural),
      limit = reach * this.size;
    if (len(delta) > limit) this.note(`${name} cannot reach that far at ${keys.now.toFixed(2)}s.`);
    const answer = len(delta) > limit ? add(natural, mul(unit(delta), limit)) : goal;
    this.p[name] = answer;
    if (alternate !== name) this.p[alternate] = answer;
    return answer;
  }
  mark(part: string, name: string, path: Path2D, location: V, radius: number, color?: string, detail = false) {
    const pigment = color ?? this.color(name);
    return this.add(part, name, part === 'far' ? shadeColor(pigment, '#222d3b', 0.22) : pigment, path, location, radius * this.size, detail);
  }
  disk(part: string, name: string, center: V, w: number, h = w, tone?: string, angle = 0, detail = false) {
    return this.mark(part, name, oval(center, w * this.size, h * this.size, angle), center, Math.max(w, h), tone, detail);
  }
  limb(part: string, name: string, a: V, b: V, r: number, end = r, tone?: string, detail = false) {
    return this.mark(part, name, bone(a, b, r * this.size, end * this.size), between(a, b, 0.5), Math.max(r, end) * 1.41, tone, detail);
  }
  arc(part: string, name: string, a: V, b: V, c: V, r: number, end = r, tone?: string, detail = false) {
    return this.mark(part, name, curve(a, b, c, r * this.size, end * this.size), b, r * 2, tone, detail);
  }
  panel(part: string, name: string, points: V[], tone?: string, detail = false) {
    return this.mark(part, name, polygon(...points), points[0]!, 0.22, tone, detail);
  }
  eye(at: V, r: number, _side: Side, slit = false): void {
    const m = this.motion;
    const design = record(this.kind.paint.eyes);
    const size = Math.max(0.004, r * this.kind.field('eyes') * num(design.size, 1));
    const closed = clamp(
      num(m.face.lids) + m.post('sleep') + m.post('curl') + ((m.now + this.kind.name.length * 0.11) % 3.93 < 0.093 ? 1 : 0),
      -0.3,
      1,
    );
    const wide = size * (1 - 0.1 * closed);
    const up = -0.27 * num(m.face.brow);
    if (closed > 0.86) {
      this.arc('head', 'eye', move(at, -this.size * wide, 0), move(at, 0, this.size * wide * 0.62), move(at, this.size * wide, 0), size * 0.137);
      return;
    }
    const dot = design.kind === 'dot';
    const ratio = 1 - closed;
    this.disk('head', 'eye', at, wide, size * ratio, undefined, up, true);
    if (slit || design.kind === 'wild')
      this.disk('head', 'iris', at, size * 0.83, size * 0.72 * ratio, str(this.kind.paint.iris, '#d7b859'), up, true);
    const gaze = point(m.face.gaze, v());
    const pupil = move(
      at,
      size * this.size * (this.side * 0.15 + clamp(gaze[0], -1, 1) * 0.32),
      clamp(gaze[1], -1, 1) * size * this.size * 0.24,
    );
    this.disk('head', 'pupil', pupil, slit ? size * 0.17 : size * 0.61, size * 0.69 * ratio, '#191924', 0, true);
    if (!dot)
      this.disk(
        'head',
        'glint',
        move(pupil, -size * this.size * 0.193, -size * this.size * 0.308),
        size * 0.184,
        size * 0.168,
        '#fffced',
        0,
        true,
      );
  }
  aim(at: V): number {
    const look = this.motion.opts.look;
    if (Array.isArray(look)) {
      const direction = sub(point(look, at), at);
      return clamp(Math.atan2(direction[1], Math.abs(direction[0])), -1.12, 1.12);
    }
    return look === 'up' ? -0.61 : look === 'down' ? 0.69 : 0;
  }
}

/** Repeating marks are built in local coat coordinates, so the pattern follows the torso. */
export function markings(g: CreatureDrawing, path: Path2D, center: V, rx: number, ry: number, angle: number) {
  const { name, paint } = g.kind;
  const styles = list(paint.coat).slice(0, 3);
  if (!styles.length) styles.push({});
  for (const raw of styles) {
    const choice = record(raw);
    const preset = str(paint.preset);
    const kind = str(
      choice.kind,
      /tiger|zebra|tabby|clownfish|lionfish/.test(name + preset)
        ? 'stripes'
        : /giraffe/.test(name + preset)
          ? 'net'
          : /leopard|jaguar/.test(name + preset)
            ? 'rosettes'
            : /fallow|dapple|dalmatian|cheetah|fawn|whale shark/.test(name + preset)
              ? 'spots'
              : /holstein|calico|koi/.test(name + preset)
                ? 'patches'
                : '',
    );
    if (!kind) continue;
    const dark = /fawn|fallow|whale shark|clownfish|dapple/.test(name + preset)
      ? '#fff3d7'
      : /giraffe|koi/.test(name + preset)
        ? '#bd5c36'
        : '#3a2d2c';
    const tint = str(choice.color, dark);
    const w = clamp(num(choice.size, 1), 0.2, 3);
    const count = clamp(Math.round(num(choice.amount, 1) * (kind === 'patches' ? 6 : kind === 'stripes' ? 8 : 36)), 1, 90);
    const overlay = new Path2D();
    for (let i = 0; i < count; i++) {
      const z = (i + 0.5) / count;
      const radius = Math.sqrt(z) * 0.86;
      const x = radius * Math.cos(i * 2.4),
        y = radius * Math.sin(i * 2.4);
      if (kind === 'stripes') {
        const left = 2 * z - 1;
        overlay.moveTo(left - 0.05 * w, -1.17);
        overlay.lineTo(left + 0.095 * w, -1.17);
        overlay.quadraticCurveTo(left - 0.11, 0.18, left + 0.04, 1.09 - (i % 3) * 0.41);
        overlay.quadraticCurveTo(left - 0.22, 0.23, left - 0.05 * w, -1.17);
        overlay.closePath();
      } else {
        const r = (kind === 'patches' ? 0.31 : kind === 'net' ? 0.147 : 0.071) * w * (1 + 0.21 * Math.cos(i * 1.63));
        overlay.moveTo(x + r, y);
        overlay.ellipse(x, y, r, r * 1.34, i, 0, Math.PI * 2);
        if (kind === 'rings' || kind === 'rosettes') {
          overlay.moveTo(x + r * 0.5, y);
          overlay.ellipse(x, y, r * 0.53, r * 0.66, i, 0, Math.PI * 2, true);
        }
      }
    }
    const actual = place(overlay, center, g.dir * rx * g.size, ry * g.size, angle / rad);
    const layer = g.shapes.at(-1);
    if (!layer) continue;
    const prev = layer.after;
    layer.after = (c) => {
      prev?.(c);
      c.save();
      c.clip(path);
      c.fillStyle = tint;
      c.fill(actual, 'evenodd');
      c.restore();
    };
  }
}
