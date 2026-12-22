import { buffer, clampTo, paintKey, pixels, scaleFor, type Brush, type Paint, type Pictures } from './buffer.ts';
import type { Frame } from '../paint.ts';
import { softenField } from './filter.ts';

const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
const display = Uint8ClampedArray.from({ length: 4097 }, (_, i) => 255 * (i / 4096) ** (2 / 2.2));
const encode = (sample: number, white: number) => display[Math.round(4096 * Math.sqrt(Math.max(0, sample) / white))];

// Boost isolated highlights only. A white sky should stay a white sky at all aperture settings.
function brightness(data: Uint8ClampedArray, w: number, h: number, step: number, hot: number) {
  const strength = new Float32Array(w * h);
  if (!hot) return () => 1;
  const threshold = 0.72;
  const area = new Float32Array(w * h);
  for (let i = 0; i < area.length; i++) {
    const offset = 4 * i;
    const r = data[offset],
      g = data[offset + 1],
      b = data[offset + 2];
    const luma = r * 0.3 + g * 0.6 + b * 0.1;
    strength[i] = (0.6 * luma + 0.4 * Math.max(r, g, b)) / 255;
    if (strength[i] > threshold) area[i] = 1;
  }
  softenField(area, w, h, step);
  return (index: number) => {
    if (strength[index] <= threshold || area[index] >= 0.2) return 1;
    const boost = 4 * hot * (1 - area[index] / 0.2);
    return 1 + (boost * (strength[index] - threshold)) / (1 - threshold);
  };
}

/** A row prefix lets us integrate one chord of the aperture at a time in premultiplied linear light. */
export function aperture(data: Uint8ClampedArray, w: number, h: number, radius: number, hot: number) {
  const pitch = (w + 1) * 4;
  const rows = new Float32Array(h * pitch);
  const step = Math.ceil(radius);
  const highlights = brightness(data, w, h, step, hot);
  for (let y = 0; y < h; y++) {
    const sums = [0, 0, 0, 0];
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const offset = y * pitch + (x + 1) * 4;
      const a = data[4 * i + 3] / 255;
      const gain = a * highlights(i);
      for (let k = 0; k < 3; k++) {
        sums[k] += linear[data[4 * i + k]] * gain;
        rows[offset + k] = sums[k];
      }
      sums[3] += a;
      rows[offset + 3] = sums[3];
    }
  }
  const half = Array.from({ length: step + 1 }, (_, i) => Math.floor(Math.sqrt(Math.max(0, (radius + 0.5) ** 2 - i * i))));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let red = 0,
        green = 0,
        blue = 0,
        alpha = 0,
        area = 0;
      for (let dy = -step; dy <= step; dy++) {
        const dx = half[Math.abs(dy)] ?? 0;
        const left = Math.max(0, x - dx),
          right = Math.min(w, x + dx + 1);
        const row = pitch * Math.min(h - 1, Math.max(0, y + dy));
        const a = row + left * 4,
          b = row + right * 4;
        red += (rows[b] ?? 0) - (rows[a] ?? 0);
        green += (rows[b + 1] ?? 0) - (rows[a + 1] ?? 0);
        blue += (rows[b + 2] ?? 0) - (rows[a + 2] ?? 0);
        alpha += (rows[b + 3] ?? 0) - (rows[a + 3] ?? 0);
        area += right - left;
      }
      const i = (y * w + x) * 4;
      const white = Math.max(red, green, blue, alpha) || 1;
      data[i] = encode(red, white);
      data[i + 1] = encode(green, white);
      data[i + 2] = encode(blue, white);
      data[i + 3] = (255 * alpha) / area;
    }
  }
}

export interface Focus {
  depth?: number;
  focus?: number;
  hot?: number;
}
const sampleScale = (w: number, h: number, px: number, blur: number) =>
  Math.min(0.5, Math.max(px, 2 / blur), 6 / blur, Math.sqrt(1048576 / (w * h)));
function soften(w: number, h: number, blur: number, px: number, hot: number, paint: Paint) {
  const s = sampleScale(w, h, px, blur);
  const tmp = buffer(w * s, h * s);
  const { width, height } = tmp.canvas;
  tmp.save();
  tmp.scale(width / w, height / h);
  paint(tmp);
  tmp.restore();
  const rgba = pixels(tmp);
  let input = tmp.canvas;
  if (rgba) {
    aperture(rgba.data, width, height, s * blur, hot);
    tmp.putImageData(rgba, 0, 0);
  } else {
    const coarse = Math.min(s, 1 / blur);
    const fallback = buffer(w * coarse, h * coarse);
    fallback.imageSmoothingQuality = 'high';
    input = fallback.canvas;
    fallback.drawImage(tmp.canvas, 0, 0, input.width, input.height);
  }
  const out = buffer(2 * input.width, 2 * input.height);
  out.imageSmoothingQuality = 'high';
  out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height);
  return out;
}

function mask(layer: Brush, h: number, focus: number, depth: number) {
  const { width, height } = layer.canvas;
  const gradient = layer.createLinearGradient(0, 0, 0, height);
  const end = clampTo((h - focus - 0.4 * depth) / (1.2 * depth), 0, 1, 1);
  const at = (position: number, opacity: number) =>
    gradient.addColorStop(clampTo(position / h, 0, 1, 0), `rgba(0,0,0,${opacity.toFixed(3)})`);
  at(0, 1);
  at(focus - depth, 1);
  at(focus - depth / 4, 0);
  at(focus + 0.4 * depth, 0);
  at(focus + 1.6 * depth, end);
  at(h, end);
  layer.globalCompositeOperation = 'destination-in';
  layer.fillStyle = gradient;
  layer.fillRect(0, 0, width, height);
}

export function optics(cache: Pictures, version: () => string) {
  return function lens(
    name: string,
    f: Partial<Frame> | null,
    width: number,
    height: number,
    radius: number,
    draw: Paint,
    options: Focus = {},
  ): HTMLCanvasElement {
    const w = clampTo(width, 1, 8000, clampTo(f?.W, 1, 8000, 1920));
    const h = clampTo(height, 1, 8000, clampTo(f?.H, 1, 8000, 1080));
    const hot = clampTo(options.hot, 0, 20, 5);
    const depth = clampTo(options.depth, 1, 4 * h, 0.35 * h);
    const focus = options.focus === undefined ? null : clampTo(options.focus, -h, 2 * h, h / 2);
    const blur = clampTo(radius, 2, 120, 30);
    const px = scaleFor(f?.px, w, h);
    const scale = focus === null ? sampleScale(w, h, px, blur) : px;
    const base = paintKey('lens', name, w, h, Math.round(blur), hot);
    const stream = focus === null ? base : [base, Math.round(focus), Math.round(depth)].join('|');
    return cache.draw(JSON.stringify([stream, scale, version()]), stream, (watch) => {
      const paint = (c: Brush) => {
        watch(c);
        draw(c);
      };
      if (focus === null) return soften(w, h, blur, px, hot, paint).canvas;
      const main = buffer(w * px, h * px);
      main.scale(main.canvas.width / w, main.canvas.height / h);
      main.save();
      paint(main);
      main.restore();
      const source = buffer(w * Math.min(px, 0.5), h * Math.min(px, 0.5));
      source.drawImage(main.canvas, 0, 0, source.canvas.width, source.canvas.height);
      for (const factor of [0.3, 1]) {
        const blurred = soften(w, h, Math.max(6, blur * factor), px, hot, (c) => c.drawImage(source.canvas, 0, 0, w, h));
        const layer = buffer(source.canvas.width, source.canvas.height);
        layer.drawImage(blurred.canvas, 0, 0, layer.canvas.width, layer.canvas.height);
        mask(layer, h, focus, depth * factor);
        main.drawImage(layer.canvas, 0, 0, w, h);
      }
      if (focus > 3 * blur) {
        const edge = blur * 0.8;
        const fade = main.createLinearGradient(0, 0, 0, edge);
        fade.addColorStop(0, 'black');
        fade.addColorStop(1, 'transparent');
        main.globalCompositeOperation = 'destination-out';
        main.fillStyle = fade;
        main.fillRect(0, 0, w, edge);
      }
      return main.canvas;
    });
  };
}
