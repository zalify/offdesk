import type { Cast } from './actors.ts';
import { type Frame } from './rhythm.ts';
import { arrayOf, style, timeline, type Scope, type Shot, type Sprite } from './sheet.ts';
import type { Cues } from './cues.ts';

// Bound all of the requested subjects in one pass. Large selections do not fit in a spread argument.
function framing(actors: Cast, nodes: Sprite[], time: number) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const { x, y, w, h } = actors.box(node, time);
    minX = Math.min(minX, x - w / 2);
    minY = Math.min(minY, y - h / 2);
    maxX = Math.max(maxX, x + w / 2);
    maxY = Math.max(maxY, y + h / 2);
  }
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function shots(scope: Scope, actors: Cast, cues: Cues, first: boolean, warn: (message: string) => void): Frame[] {
  const { W, H, module } = scope.kit;
  const factor = Math.min(W, H) / 1080;
  const room = H - (module('narration.js') ? 150 * factor : 0);
  const { near, duration } = cues;
  const keys: Shot[] = timeline(cues.sheet.cam);
  if (!keys.length) keys.push({ t: 0 });
  const result: Frame[] = [];
  let jump = first ? -Infinity : 0;
  let crossing = -Infinity;
  for (const [i, key] of keys.entries()) {
    const t = key.t;
    const prev = result.at(-1);
    if (prev && i > 1 && t - prev.t + 1e-6 < 1 / 3) {
      warn(`Skipped a camera key at ${t}s. Allow at least a third of a second between keys`);
      continue;
    }
    const nodes = arrayOf(key.on).flatMap((s) => scope.all(s));
    let z = key.zoom ?? prev?.z ?? 1;
    let x = key.x ?? prev?.x ?? W / 2,
      y = key.y ?? prev?.y ?? H / 2;
    if (nodes.length) {
      const subject = framing(actors, nodes, t + 0.6);
      const whole = Math.min(W / subject.width, room / subject.height);
      const text = middleSize(nodes);
      const amount = key.fit ?? Math.min(0.94, Math.max(0.8, (36 * factor) / (whole * text)));
      const fit = nodes.some((n) => n.closest('.words')) ? Math.min(0.86, amount) : amount;
      z = Math.max(0.05, key.zoom ?? Math.min(key.max ?? 3.6, whole * fit));
      x = subject.x;
      y = subject.y + (H - room) / (2 * z);
      if ((keys[i + 1]?.t ?? duration) - t > 1.5) {
        if (text * z < 30 * factor) warn(`At ${t}s the middle text size is ${Math.round(text * z)}px. Try a closer view`);
        else if (z / whole < 0.2) warn(`The subject at ${t}s fills less than a fifth of the view`);
      }
    }
    z = Math.max(0.05, z);
    x += (key.dx ?? 0) / z;
    y += (key.dy ?? 0) / z;
    const distance = prev ? Math.max(Math.abs(x - prev.x) / W, Math.abs(y - prev.y) / H) * Math.sqrt(z * prev.z) : 0;
    const change = prev ? Math.abs(Math.log(z / prev.z)) : 0;
    const accent = near(t);
    const jumpy = change > (accent ? 0.35 : 0.75) || distance > (accent ? 0.5 : 0.9);
    let move = key.move ?? (jumpy ? 'snap' : 'glide');
    if (style().calm) move = move === 'cut' || change > 0.05 || distance > 1.2 ? 'cut' : move === 'slow' ? 'slow' : 'glide';
    if (!prev || distance > 5) move = 'cut';
    if (move !== 'cut' && distance > (move === 'slow' ? 2.4 : 1.2)) move = 'snap';
    if (prev && (move === 'cut' || move === 'snap')) {
      if (t - jump < 0.599999 || duration - t < 0.6) {
        move = distance > 0.6 ? 'slow' : 'glide';
        if (style().calm || distance > 2.4) warn(`Allow 0.6s between a large camera change at ${t}s and a cut`);
      } else jump = t;
    }
    if (distance > 0.6) {
      if (t - crossing < 1) warn(`Leave at least a second between long pans near ${t}s to avoid flashing`);
      crossing = t;
    }
    result.push({ t, x, y, z, distance, move });
  }
  return result;
}

function middleSize(nodes: Sprite[]) {
  const heights: number[] = [];
  for (const root of nodes) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.textContent?.trim() && node.parentElement) heights.push(parseFloat(getComputedStyle(node.parentElement).fontSize));
    }
  }
  return heights.sort((a, b) => a - b)[Math.floor(heights.length / 2)] ?? Infinity;
}
