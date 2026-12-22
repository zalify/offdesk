/**
 * Builds the isolated Web Worker script that evaluates a slide's code frame
 * (`<x-embed>` calling `frame({ draw, words, from })`) together with optional
 * shared helpers from `project/scene.js`.
 *
 * The worker receives a transferred `OffscreenCanvas` (or draws command batches
 * onto a local 2D context) and runs without DOM, network, storage, or parent
 * window access.
 */

export interface SceneWorkerOptions {
  width: number;
  height: number;
  sceneJs: string;
  frameCode: string;
  slideId: string;
  fromSlideId?: string;
  fromCode?: string;
}

/** Extracts JS body from `<x-embed>` HTML (inline `<script>` body or bare JS calling `frame(...)`). */
export function extractFrameScript(html: string): string {
  const scripts: string[] = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m[1]?.trim()) scripts.push(m[1]);
  }
  return scripts.length > 0 ? scripts.join('\n') : html;
}

/** Generates the standalone blob-worker source for one code frame. */
export function buildSceneWorkerSource(opts: SceneWorkerOptions): string {
  const W = Math.max(1, Math.round(opts.width));
  const H = Math.max(1, Math.round(opts.height));
  const preamble = `
"use strict";
const W = ${W};
const H = ${H};
const TAU = Math.PI * 2;
const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : clamp((t - a) / (b - a), 0, 1));
const ease = {
  linear: (t) => clamp(t),
  in: (t) => { const c = clamp(t); return c * c * c; },
  out: (t) => { const c = 1 - clamp(t); return 1 - c * c * c; },
  inOut: (t) => { const c = clamp(t); return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2; },
  soft: (t) => Math.sin(clamp(t) * Math.PI / 2),
  smooth: (t) => { const v = clamp(t); return v * v * (3 - 2 * v); },
  spring: (t) => t >= 1 ? 1 : 1 - Math.cos(clamp(t) * 12) * Math.exp(-6 * clamp(t)),
  back: (t) => { const c = clamp(t); const s = 1.70158; return 1 + (s + 1) * Math.pow(c - 1, 3) + s * Math.pow(c - 1, 2); },
};
function rng(seed = 1) {
  let s = (Math.floor(seed) >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function noise(x, y = 0, z = 0) {
  const hash = (a, b, c) => {
    let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647);
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const n000 = hash(ix, iy, iz), n100 = hash(ix + 1, iy, iz);
  const n010 = hash(ix, iy + 1, iz), n110 = hash(ix + 1, iy + 1, iz);
  const n001 = hash(ix, iy, iz + 1), n101 = hash(ix + 1, iy, iz + 1);
  const n011 = hash(ix, iy + 1, iz + 1), n111 = hash(ix + 1, iy + 1, iz + 1);
  return lerp(
    lerp(lerp(n000, n100, u), lerp(n010, n110, u), v),
    lerp(lerp(n001, n101, u), lerp(n011, n111, u), v),
    w,
  );
}
const layers = new Map();
function layer(key, width, height, draw) {
  if (typeof draw !== 'function') {
    const c = new OffscreenCanvas(Math.max(1, Math.round(key || W)), Math.max(1, Math.round(width || H)));
    return { canvas: c, ctx: c.getContext('2d') };
  }
  const w = clamp(Math.round(width || W), 1, 8192), h = clamp(Math.round(height || H), 1, 8192);
  const id = [key, w, h].join('/');
  if (layers.has(id)) return layers.get(id);
  const canvas = new OffscreenCanvas(w,h);
  draw(canvas.getContext('2d'), w, h);
  if (layers.size >= 8) layers.delete(layers.keys().next().value);
  layers.set(id,canvas);
  return canvas;
}
let registered = null;
let departing = null;
let sharedAnyMove = null;
function frame(spec) {
  registered = spec && typeof spec === 'object' ? spec : null;
}
function anyMove(fn) {
  sharedAnyMove = typeof fn === 'function' ? fn : null;
}
function twins(fromMap, toMap, t, otherId) {
  if (typeof toMap === 'string' && fromMap?.letters && t?.letters) {
    const pool = new Map();
    for (const glyph of t.letters(otherId)) {
      const queue = pool.get(glyph.key) || [];
      queue.push(glyph);
      pool.set(glyph.key, queue);
    }
    const pairs = [];
    for (const glyph of fromMap.letters(toMap)) {
      const other = pool.get(glyph.key)?.shift();
      if (other) pairs.push(Object.assign([glyph, other], {a: glyph, b: other}));
    }
    return pairs;
  }
  const out = {};
  if (!fromMap || !toMap) return out;
  for (const id of Object.keys(toMap)) {
    const a = fromMap[id];
    const b = toMap[id];
    if (!a || !b) continue;
    out[id] = {
      x: lerp(a.x - b.x, 0, t),
      y: lerp(a.y - b.y, 0, t),
      scale: lerp((a.w || 1) / (b.w || 1), 1, t),
    };
  }
  return out;
}
// Restrict ambient network and dynamic code APIs inside the frame worker.
for (const blocked of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
  try { Object.defineProperty(self, blocked, { value: undefined, configurable: false }); } catch {}
}
`;

  const runner = `
let canvas = null;
let ctx = null;
let wordBoxes = {};
let fromWordBoxes = {};
let slideId = ${JSON.stringify(opts.slideId)};
let fromSlideId = ${JSON.stringify(opts.fromSlideId ?? '')};

let speech, previousSpeech, foreground, usedFront;
function front() {
  if (!foreground) foreground = new OffscreenCanvas(W, H).getContext('2d');
  if (!usedFront) {
    foreground.reset();
    usedFront = true;
  }
  return foreground;
}

function buildState(spec, id, boxes, narration, time, msg, poses) {
  const box = key => Object.hasOwn(boxes, key) ? boxes[key] : { none: true, x:0, y:0, w:0, h:0 };
  const letters = key => box(key).glyphs || [];
  const api = {
    ...narration, t: time, dt: msg.dt, clock: msg.clock || 0, W, H,
    moving: msg.moving, moveT: msg.moveT, slideId: id, fromSlideId,
    ids: Object.keys(boxes), boxes, box, letters, front, data: spec,
    view: msg.view || { x:0, y:0, w:W, h:H }, pointer: msg.pointer || null,
    fromBoxes: fromWordBoxes,
    draw(context) { if (spec && typeof spec.draw === 'function') spec.draw(context, api); },
    word(key, pose) {
      if (!pose || !Object.hasOwn(boxes, key)) return;
      const result = { ...pose };
      if (typeof pose.letters === 'function') {
        const glyphs = letters(key);
        result.letters = glyphs.map((glyph, index) => pose.letters(glyph, index, glyphs.length));
      }
      poses[key] = result;
    },
    twins(p) {
      const result = twins(fromWordBoxes, boxes, p === undefined ? msg.moveT : p);
      Object.assign(poses, result);
      return result;
    },
  };
  return api;
}

function play(msg, poses) {
  const b = buildState(registered, slideId, wordBoxes, speech, msg.t || 0, msg, poses);
  if (msg.moving) {
    const a = buildState(departing, fromSlideId, fromWordBoxes, previousSpeech, msg.fromTime, msg, {});
    const handler = typeof registered.from === 'function' ? registered.from : registered.from?.[fromSlideId];
    const move = { ...b, a, b, p: msg.moveT, seconds: msg.seconds };
    (handler || sharedAnyMove)(ctx, move);
    const earlier = twins(fromWordBoxes, wordBoxes, ease.smooth(msg.moveT));
    for (const id of b.ids) {
      if (poses[id]) continue;
      if (earlier[id] && wordBoxes[id].text === fromWordBoxes[id].text) poses[id] = earlier[id];
      else poses[id] = { opacity: seg(msg.moveT, .6, 1) };
    }
  } else {
    b.draw(ctx);
    if (typeof registered.words === 'function') registered.words(b);
  }
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'init') {
    canvas = msg.canvas || new OffscreenCanvas(W, H);
    ctx = canvas ? canvas.getContext('2d') : null;
    wordBoxes = msg.boxes || {};
    fromWordBoxes = msg.fromBoxes || {};
    speech = msg.speech;
    previousSpeech = msg.previousSpeech;
    const entry = registered?.from;
    const ownMove = typeof entry === 'function' || typeof entry?.[fromSlideId] === 'function';
    self.postMessage({ type: 'ready', hasFrame: Boolean(registered), move: Boolean(departing && (ownMove || sharedAnyMove)) });
    return;
  }
  if (msg.type === 'boxes') {
    wordBoxes = msg.boxes || {};
    if (msg.fromBoxes) fromWordBoxes = msg.fromBoxes;
    return;
  }
  if (msg.type === 'render') {
    if (!ctx || !registered) {
      self.postMessage({ type: 'frame', seq: msg.seq, poses: {} });
      return;
    }
    try {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const poses = Object.create(null);
      usedFront = false;
      play(msg, poses);
      ctx.restore();
      if (msg.still) {
        if (usedFront) ctx.drawImage(foreground.canvas, 0, 0);
        const image = canvas.transferToImageBitmap();
        self.postMessage({ type: 'still', image }, [image]);
      } else {
        const frontImage = usedFront ? foreground.canvas.transferToImageBitmap() : null;
        self.postMessage({ type: 'frame', seq: msg.seq, poses, t: msg.t, frontImage }, frontImage ? [frontImage] : []);
      }
    } catch (err) {
      try { ctx.restore(); } catch {}
      self.postMessage({ type: 'error', message: String(err && err.message ? err.message : err) });
    }
  }
};
`;

  // Keep per-slide declarations local. Shared helpers stay in the enclosing scope.
  const local = (code: string) => '(() => {\n' + code + '\n})();';
  const setup = [
    opts.sceneJs,
    ...(opts.fromCode ? [local(opts.fromCode), 'departing = registered; registered = null;'] : []),
    local(opts.frameCode),
  ].join('\n;\n');
  return [preamble, local(setup), runner].join('\n;\n');
}
