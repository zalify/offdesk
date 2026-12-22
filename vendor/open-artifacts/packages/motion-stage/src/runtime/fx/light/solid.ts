import { rgbaText, shadeRgb, toHex, type Rgb } from '../color.ts';
import type { Paintable } from '../paint.ts';
import { buffer, clampTo, paintKey, pixels, rgb, scaleFor, seeded, type Brush, type Paint, type Pictures } from './buffer.ts';

import { softenField } from './filter.ts';

const materials = {
  matte: [0.06, 6, 0],
  cloth: [0, 2, 0],
  glaze: [0.9, 90, 0.25],
  metal: [0.7, 24, 1],
  glass: [1, 120, 0.6],
  plastic: [0.55, 40, 0.1],
} as const;
export interface Part {
  shape?: 'round' | 'turned' | 'lying' | 'flat';
  face?: 'side' | 'top';
  edge?: number;
  mat?: keyof typeof materials;
  cast?: number;
  sunk?: boolean;
}
type Build = (part: (draw: Paint, options?: Part) => void) => void;
export interface Lamp {
  x?: number;
  y?: number;
  warm?: string;
  cool?: string;
}
export function lamp(input?: Lamp) {
  return {
    x: clampTo(input?.x, -9, 9, -0.7),
    y: clampTo(input?.y, -9, 9, -0.6),
    warm: rgb(input?.warm ?? '#fff1d6'),
    cool: rgb(input?.cool ?? '#5a5878'),
  };
}
type Light = ReturnType<typeof lamp>;

// First find the nearest clear pixel above or below each sample. Along a row, the
// squared distance to column j is x*x - 2*j*x + j*j + gap[j]**2. The common x*x
// term drops out when deciding which candidate is closest.
function depth(field: Float32Array, w: number, h: number) {
  const far = w + h;
  let hasBorder = false;
  for (let x = 0; x < w; x++) {
    let gap = far;
    for (let i = x; i < field.length; i += w) {
      if (!field[i]) hasBorder = true;
      gap = field[i] ? gap + 1 : 0;
      field[i] = gap;
    }
    gap = far;
    for (let i = field.length - w + x; i >= 0; i -= w) {
      gap = field[i] ? gap + 1 : 0;
      field[i] = Math.min(gap, field[i]);
    }
  }
  let deepest = 0;
  const sites = new Int32Array(w),
    costs = new Int32Array(w),
    starts = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let count = 0;
    for (let x = 0; x < w; x++) {
      const cost = x * x + field[base + x] ** 2;
      let start = 0;
      while (count > 0) {
        const prev = count - 1;
        start = Math.ceil((cost - costs[prev]) / (2 * (x - sites[prev])));
        if (start > starts[prev]) break;
        count--;
      }
      starts[count] = count ? start : 0;
      sites[count] = x;
      costs[count] = cost;
      count++;
    }
    let site = 0;
    for (let x = 0; x < w; x++) {
      if (site + 1 < count && starts[site + 1] <= x) site++;
      const squared = costs[site] + x * (x - 2 * sites[site]);
      field[base + x] = hasBorder ? Math.sqrt(squared) : Math.min(x + 1, w - x, y + 1, h - y);
      deepest = Math.max(deepest, field[base + x]);
    }
  }
  return deepest;
}

function rounded(field: Float32Array, w: number, h: number, shape: Part['shape'], edge: number) {
  const deepest = depth(field, w, h);
  const radius = Math.max(0.01, shape === 'flat' ? Math.min(deepest, edge) : edge * deepest);
  for (let i = 0; i < field.length; i++) {
    const inset = Math.max(0, 1 - field[i] / radius);
    field[i] = radius * Math.sqrt(1 - inset ** 2);
  }
  for (const fraction of [0.14, 0.1]) softenField(field, w, h, Math.max(1, Math.round(radius * fraction)));
}

/** Cross sections of a turned body are circular. Each uninterrupted run is one section. */
function lathe(field: Float32Array, w: number, h: number, standing: boolean) {
  const length = standing ? w : h;
  const delta = standing ? 1 : w;
  for (let i = 0; i < (standing ? h : w); i++) {
    const offset = standing ? i * w : i;
    let a = 0;
    while (a < length) {
      if (!field[offset + a * delta]) {
        a++;
        continue;
      }
      let b = a + 1;
      while (b < length && field[offset + b * delta]) b++;
      for (let j = a; j < b; j++) field[offset + j * delta] = Math.sqrt((j - a + 0.5) * (b - j - 0.5));
      a = b;
    }
  }
  for (const radius of [3, 3, 2]) softenField(field, w, h, radius);
}

export function relief(alpha: Uint8ClampedArray, w: number, h: number, spec: Part, scale: number) {
  const field = new Float32Array(w * h);
  for (let i = 0; i < field.length; i++) if ((alpha[4 * i + 3] ?? 0) > 127) field[i] = 1;
  const edge = spec.shape === 'flat' ? clampTo(spec.edge, 0, 400, 8) * scale : clampTo(spec.edge, 0.01, 4, 1);
  if (spec.shape === 'turned' || spec.shape === 'lying') lathe(field, w, h, spec.shape === 'turned');
  else rounded(field, w, h, spec.shape, edge);
  return field;
}

function lighting(c: Brush, shape: Part, scale: number, light: Light) {
  const { width, height } = c.canvas;
  const ratio = Math.min(1, 260 / Math.max(width, height));
  const small = buffer(width * ratio, height * ratio);
  const { width: w, height: h } = small.canvas;
  small.drawImage(c.canvas, 0, 0, w, h);
  const mask = pixels(small);
  if (!mask) return;
  const field = relief(mask.data, w, h, shape, scale * ratio);
  const profile = shape.mat && Object.hasOwn(materials, shape.mat) ? materials[shape.mat] : materials.matte;
  const [specular, sharpness, metalness] = profile;
  const len = Math.hypot(light.x, light.y, 0.7);
  const lx = light.x / len,
    ly = light.y / len,
    lz = 0.7 / len;
  const halfway = Math.hypot(lx, ly, lz + 1);
  const diffuse = small.createImageData(w, h),
    gloss = small.createImageData(w, h);
  const side = Math.sign(lx);
  const sign = shape.sunk ? -1 : 1;
  const lean = shape.face === 'side' ? -0.9 * side : 0;
  const pitch = shape.face === 'top' ? -1.2 : 0;
  const bevel = shape.shape === 'flat' ? 0.35 : 0;
  const tint = light.cool.map((v) => Math.round(v * 255));
  const flash = light.warm.map((v) => Math.round(v * 255));
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = Math.floor(i / w);
    const across = field[x === 0 ? i : i - 1] - field[x === w - 1 ? i : i + 1];
    const down = field[y === 0 ? i : i - w] - field[y === h - 1 ? i : i + w];
    const dx = across * 0.5 + lean + bevel * (x / w - 0.5);
    const dy = down * 0.5 + pitch + bevel * (y / h - 0.5);
    const z = 1 / Math.sqrt(dx * dx + dy * dy + 1);
    const horizontal = sign * z * dx,
      vertical = sign * z * dy;
    const facing = horizontal * lx + vertical * ly + z * lz;
    const stripe = metalness ? (1 + Math.sin(1.2 + vertical * 3 - 5.2 * horizontal * side)) / 2 : 0;
    const strength = clampTo((facing + 0.25) / 1.05, 0, 1, 0);
    const bounce = Math.max(0, vertical) * 0.22 + Math.max(0, -side * horizontal) ** 3 * 0.18;
    const diffuseLight = Math.min(1, strength * strength * (3 - 2 * strength) + bounce);
    const lit = shape.mat === 'metal' ? Math.max(0, diffuseLight - 0.45 * stripe) : diffuseLight;
    const hotspot = specular * Math.max(0, (facing + z) / halfway) ** sharpness;
    const rim = 0.5 * (1 - z) ** 2 * Math.max(0, facing);
    const reflection = (metalness * (1 - stripe) ** 6) / 2;
    const spec = Math.min(1, hotspot + 0.55 * Math.max(0, facing - 0.72) + rim + reflection);
    const j = i * 4;
    for (let channel = 0; channel < 3; channel++) {
      diffuse.data[j + channel] = tint[channel] + (255 - tint[channel]) * lit;
      gloss.data[j + channel] = flash[channel] * spec;
    }
    diffuse.data[j + 3] = gloss.data[j + 3] = 255;
  }
  const outline = buffer(width, height);
  outline.drawImage(c.canvas, 0, 0);
  c.save();
  c.imageSmoothingQuality = 'high';
  c.globalCompositeOperation = 'multiply';
  small.putImageData(diffuse, 0, 0);
  c.drawImage(small.canvas, 0, 0, width, height);
  c.globalCompositeOperation = 'screen';
  small.putImageData(gloss, 0, 0);
  c.drawImage(small.canvas, 0, 0, width, height);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(outline.canvas, 0, 0);
  c.restore();
}

/** Bound each part separately. A glint a few pixels wide needs finer normals than the whole object. */
function measure(draw: Paint, w: number, h: number, scale: number) {
  const k = 160 / Math.max(w, h);
  const p = buffer(w * k, h * k);
  p.scale(k, k);
  p.translate(w / 2, h / 2);
  draw(p);
  const image = pixels(p);
  if (!image) return { x: 0, y: 0, w: w * scale, h: h * scale };
  let left = image.width,
    top = image.height,
    right = -1,
    bottom = -1;
  for (let i = 0; i < image.width * image.height; i++) {
    if (!image.data[4 * i + 3]) continue;
    const x = i % image.width,
      y = Math.floor(i / image.width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  if (right < 0) return null;
  const toPixels = (units: number) => (units / k) * scale;
  return {
    x: Math.floor(toPixels(left - 2)),
    y: Math.floor(toPixels(top - 2)),
    w: toPixels(right - left + 5),
    h: toPixels(bottom - top + 5),
  };
}
function cast(c: Brush, face: Brush, shadow: Rgb, offset: number, x: number, y: number, light: Light) {
  const dir = Math.hypot(light.x, light.y, 0.7);
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.shadowColor = rgbaText(shadow, 0.55);
  c.shadowBlur = offset;
  const shift = c.canvas.width + face.canvas.width + offset * 2;
  c.shadowOffsetX = shift - (0.6 * offset * light.x) / dir;
  c.shadowOffsetY = (-0.6 * offset * light.y) / dir;
  c.drawImage(face.canvas, x - shift, y);
  c.restore();
}

export function volume(cache: Pictures, version: () => string) {
  let warned = false;
  return function form(c: Paintable, _frame: unknown, name: string, width: number, height: number, source: Lamp, build: Build) {
    const w = clampTo(width, 1, 4000, 100) + 80,
      h = clampTo(height, 1, 4000, 100) + 80;
    const light = lamp(source);
    const m = c.getTransform();
    const scale = scaleFor(Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)), w, h);
    const contentW = w - 80,
      contentH = h - 80;
    const stream = paintKey('form', name, contentW, contentH, light.x, light.y, toHex(light.warm), toHex(light.cool));
    const id = JSON.stringify([stream, scale, version()]);
    const picture = cache.draw(id, stream, (observe) => {
      const out = buffer(w * scale, h * scale);
      const shadow = shadeRgb(light.cool, -0.5);
      build((draw, part = {}) => {
        const seed = Math.random();
        const brush = (g: Brush) => {
          observe(g);
          seeded(seed, () => draw(g));
        };
        const region = measure(brush, w, h, scale);
        if (!region) return;
        const paint = buffer(region.w, region.h);
        paint.save();
        paint.translate(-region.x, -region.y);
        paint.scale(scale, scale);
        paint.translate(w / 2, h / 2);
        brush(paint);
        paint.restore();
        const distance = scale * clampTo(part.cast, 0, 200, 14);
        if (!part.sunk && distance) cast(out, paint, shadow, distance, region.x, region.y, light);
        lighting(paint, part, scale, light);
        out.drawImage(paint.canvas, region.x, region.y);
      });
      return Object.assign(out.canvas, { box: [contentW, contentH, scale] as const });
    });
    const [firstW, firstH, density] = picture.box ?? [contentW, contentH, scale];
    const rx = contentW / firstW,
      ry = contentH / firstH;
    if (!warned && Math.abs(rx - 1) > 0.01) {
      warned = true;
      console.error(`FX.form "${name}" changes size. Scale the drawing context instead`);
    }
    c.drawImage(
      picture,
      -(firstW / 2 + 40) * rx,
      -(firstH / 2 + 40) * ry,
      (picture.width * rx) / density,
      (picture.height * ry) / density,
    );
    return picture;
  };
}
