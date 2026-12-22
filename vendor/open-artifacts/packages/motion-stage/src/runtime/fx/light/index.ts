import { glowAt, type Paintable, type Frame } from '../paint.ts';
import { hash, noise } from '../numbers.ts';
import { shadeRgb, rgbaText, toHex } from '../color.ts';
import { buffer, clampTo, Pictures, rgb } from './buffer.ts';
import { lamp, volume, type Lamp } from './solid.ts';
import { optics } from './focus.ts';

type Texture = 'stone' | 'plaster' | 'cloth' | 'metal' | 'wood';
const PLANK_SIZE = 170;
const grain = (x: number, y: number, u: number, v = u) => noise(x / u, y / v);
const patterns: Record<Texture, (x: number, y: number) => number> = {
  stone(x, y) {
    const vein = grain(x, y, 300, 220) + 0.4 * grain(x, y, 90, 70);
    const ridge = Math.max(0, 1 - 5 * Math.abs(vein));
    return 0.2 * grain(x, y, 40) - 0.9 * ridge ** 3;
  },
  metal: (x, y) => 0.6 * grain(x, y, 700, 1.6) + 0.4 * grain(x, y, 400, 300),
  plaster: (x, y) => 0.55 * grain(x, y, 260) + 0.3 * grain(x, y, 50) + 0.15 * grain(x, y, 9),
  cloth: (x, y) => 0.35 * Math.sin(x * 0.9) * Math.sin(y * 0.9) + 0.5 * grain(x, y, 120),
  wood(x, y) {
    const board = Math.floor(y / PLANK_SIZE);
    const warp = noise(7 * board + x / 520, y / 90);
    const rings = Math.sin(2.4 * (y / 26 + 3.2 * warp + board * 3));
    const streaks = noise(x / 60, y / 2.5 + board);
    return 0.3 * rings + 0.45 * streaks + 0.5 * noise(3.1 * board, 1);
  },
};

// Intersecting the tile grid with the camera first keeps work bounded when the camera zooms into a wide surface.
function tiles(start: number, end: number, size: number, shift: number) {
  const spans: { at: number; source: number; length: number }[] = [];
  if (!(end > start)) return spans;
  const lo = Math.floor(start),
    hi = Math.ceil(end);
  for (let i = Math.floor((lo + shift) / size) * size - shift; i < hi; i += size) {
    const at = Math.max(i, lo);
    spans.push({ at, source: at - i, length: Math.min(hi, i + size) - at });
  }
  return spans;
}

function extent(offset: number, size: number, a: number, b: number, origin: number) {
  const low = origin - offset + Math.min(0, a) + Math.min(0, b);
  const high = origin - offset + Math.max(0, a) + Math.max(0, b);
  return [Math.max(0, low), Math.min(size, high)] as const;
}

function texture(cache: Pictures) {
  return function surface(
    c: Paintable,
    material: Texture,
    x: number,
    y: number,
    w: number,
    h: number,
    color?: string | CanvasGradient | CanvasPattern,
    seed = 1,
  ) {
    if (c.canvas.width <= 1) return;
    x = clampTo(x, -1e5, 1e5, 0);
    y = clampTo(y, -1e5, 1e5, 0);
    w = clampTo(w, 1, 20000, 1);
    h = clampTo(h, 1, 20000, 1);
    seed = clampTo(seed, -1e6, 1e6, 1);
    const kind = Object.hasOwn(patterns, material) ? material : 'plaster';
    const m = c.getTransform(),
      scale = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
    const step = scale > 0.25 ? 3 : scale > 0.1 ? 6 : 12;
    const id = kind + '/' + step;
    const tile = cache.draw('texture/' + id, id, () => {
      const a = buffer(1440 / step, 1020 / step);
      const w = a.canvas.width,
        h = a.canvas.height;
      const p = a.createImageData(w, h);
      for (let row = 0; row < h; row++)
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          const v = patterns[kind](col * step, row * step);
          p.data[i] = p.data[i + 1] = p.data[i + 2] = 128 + 70 * v;
          p.data[i + 3] = 255;
        }
      a.putImageData(p, 0, 0);
      const whole = buffer(w * 2, h * 2);
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          whole.setTransform(dx, 0, 0, dy, w, h);
          whole.drawImage(a.canvas, 0, 0);
        }
      return whole.canvas;
    });
    const wood = kind === 'wood';
    const dx = Math.floor(hash(seed) * 2880);
    const dy = wood ? (Math.abs(seed) % 12) * PLANK_SIZE : Math.floor(hash(seed + 0.5) * 2040);
    const inv = m.inverse();
    const cols = tiles(...extent(x, w, inv.a * c.canvas.width, inv.c * c.canvas.height, inv.e), 2880, dx);
    const rows = tiles(...extent(y, h, inv.b * c.canvas.width, inv.d * c.canvas.height, inv.f), 2040, dy);
    c.save();
    try {
      if (Math.max(w, h) < 4000) {
        c.beginPath();
        c.rect(x, y, w, h);
        c.clip();
      }
      if (color) {
        c.fillStyle = typeof color === 'string' && color.includes('var(') ? toHex(rgb(color)) : color;
        c.fillRect(x, y, w, h);
      }
      if (!rows.length || !cols.length) return;
      c.globalCompositeOperation = 'soft-light';
      for (const row of rows)
        for (const col of cols) {
          const part = [col.source / step, row.source / step, col.length / step, row.length / step] as const;
          const dest = [x + col.at, y + row.at, col.length, row.length] as const;
          c.drawImage(tile, ...part, ...dest);
          if (wood) c.drawImage(tile, ...part, ...dest);
        }
      if (wood) {
        c.globalCompositeOperation = 'source-over';
        c.fillStyle = rgbaText(shadeRgb(rgb(typeof color === 'string' ? color : '#000'), -0.6), 0.5);
        for (let y0 = PLANK_SIZE - (dy % PLANK_SIZE); y0 < h; y0 += PLANK_SIZE) c.fillRect(x, y + y0, w, 2.5);
      }
    } finally {
      c.restore();
    }
  };
}

function rest(c: Paintable, x: number, y: number, width: number, light?: Lamp, height?: number) {
  if (Reflect.get(c.canvas, 'weighed')) return;
  x = clampTo(x, -1e5, 1e5, 0);
  y = clampTo(y, -1e5, 1e5, 0);
  const source = lamp(light);
  const w = clampTo(width, 1, 8000, 100);
  const shadow = shadeRgb(source.cool, -0.55);
  const tall = clampTo(height, 0, 8000, w);
  const patch = (cx: number, cy: number, rx: number, ry: number, opacity: number) => {
    c.save();
    c.translate(cx, cy);
    c.scale(1, ry / rx);
    const gradient = c.createRadialGradient(0, 0, 0, 0, 0, rx);
    for (const a of [0, 0.45, 1]) gradient.addColorStop(a, rgbaText(shadow, (1 - a) * opacity));
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = gradient;
    c.fillRect(-rx, -rx, 2 * rx, 2 * rx);
    c.restore();
  };
  for (let i = 0; i < 7; i++)
    patch(x - source.x * tall * i * 0.16, y + 0.012 * w * i, w * (0.56 + 0.05 * i), w * (0.09 + 0.008 * i), 0.2 - 0.022 * i);
  patch(x, y - 0.005 * w, 0.54 * w, 0.05 * w, 0.7);
}

type Pool = [number, number, number, string, number?];
function relight(c: Paintable, f: Frame, ambient: string, spots: Pool[] = []) {
  const W = clampTo(f?.W, 1, 8000, 1920);
  const H = clampTo(f?.H, 1, 8000, 1080);
  const pools = (Array.isArray(spots) ? spots : [])
    .filter((p) => Array.isArray(p))
    .slice(0, 24)
    .map(([x, y, r, color, intensity]) => ({
      x: clampTo(x, -1e5, 1e5, 0),
      y: clampTo(y, -1e5, 1e5, 0),
      r: clampTo(r, 1, 1e5, 1),
      color: rgb(color),
      power: clampTo(intensity, 0, 1, 1),
    }));
  const lamp = buffer(W / 8, H / 8);
  lamp.scale(lamp.canvas.width / W, lamp.canvas.height / H);
  lamp.globalCompositeOperation = 'copy';
  lamp.fillStyle = toHex(rgb(ambient));
  lamp.fillRect(0, 0, W, H);
  for (const { x, y, r, color, power } of pools) glowAt(lamp, x, y, r, color, power, 'screen');
  c.save();
  try {
    c.globalCompositeOperation = 'multiply';
    c.drawImage(lamp.canvas, 0, 0, W, H);
    for (const { x, y, r, color, power } of pools) glowAt(c, x, y, 0.7 * r, color, 0.16 * power, 'screen');
    // The contrast pass uses the canvas's native pixels, independent of the camera.
    c.resetTransform();
    Object.assign(c, { globalAlpha: 0.5, globalCompositeOperation: 'soft-light' });
    c.drawImage(c.canvas, 0, 0);
  } finally {
    c.restore();
  }
}
export function lighting(frame: () => number, version: () => string) {
  const cache = new Pictures(frame);
  return { lens: optics(cache, version), form: volume(cache, version), surface: texture(cache), relight, rest };
}
