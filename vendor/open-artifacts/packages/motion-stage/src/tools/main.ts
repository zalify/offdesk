import { SNAPSHOT_SETTINGS, type PlaySeconds } from '@openartifactsai/motion-core';
import { STAGE_SANDBOX, openStagePort, stageDocument } from '../host.ts';
import type { StagePort } from '../host.ts';
import { ANIM_PLAYER_ID, MOTIFS_ID, OFFLINE_RUNTIME_ID } from '../offline/data.ts';
import { namesMotifs } from '../runtime/kit/motif-names.ts';
import { namesAnimFile } from '../runtime/anim/names.ts';
import { STAGE_PROTOCOL_VERSION } from '../protocol.ts';
import type { HostToStage, NarrationReport, PlayedScore, StageFilm, StageMeta, StageToHost } from '../protocol.ts';
import { drawSnapshot, makeHoldFirstDraw, whyNoDecode } from '../raster.ts';
import { createFlashAnalyzer, FLASH_RASTER_SCALE, FLASH_SAMPLE_FPS, flashesTooFast } from '@openartifactsai/wasm-motion';
import { spaceStep } from '../runtime/look/space.ts';
import { firstFlashSpan, flashSpans, MOST_FLASH_SECONDS, MOST_MISSED_PICTURES, type FlashScan } from './flash-spans.ts';
import { toolsFilm } from './film.ts';
import { narrationHolds } from './holds.ts';
import { sceneLevels, sceneSound } from './levels.ts';
import { scoreReport } from './score.ts';
import { TOOLS_GLOBAL } from './types.ts';
import type { FilmTools, ToolsFiles, ToolsLoad, ToolsLogLine } from './types.ts';

type FrameReply = Extract<StageToHost, { type: 'frame' }>;
type FrameAsk = Extract<HostToStage, { type: 'frame' }>;

const LOAD_TIMEOUT_MS = 60000;
/** The stage's own budget for a pull is 12 s, with its render; the page gives it 15. */
const FRAME_TIMEOUT_MS = 15000;
const SHOW_TIMEOUT_MS = 15000;

interface Waiter<T> {
  resolve(value: T): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

interface Loaded {
  meta: StageMeta;
  score: PlayedScore | null;
  narration: NarrationReport | null;
  clips: { at: number; dur: number }[];
}

interface Mounted {
  frame: HTMLIFrameElement;
  port: StagePort | null;
  film: StageFilm;
  loaded: Loaded | null;
  settle: { resolve(loaded: Loaded): void; reject(error: Error): void };
  shows: Map<number, Waiter<void>>;
  pulls: Map<number, Waiter<FrameReply>>;
}

const holdFirstDraw = makeHoldFirstDraw();
let log: ToolsLogLine[] = [];
let mounted: Mounted | null = null;
let seq = 0;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function wait<T>(waiters: Map<number, Waiter<T>>, at: number, ms: number, late: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiters.delete(at);
      reject(new Error(late));
    }, ms);
    waiters.set(at, { resolve, reject, timer });
  });
}

function rejectAll<T>(waiters: Map<number, Waiter<T>>, error: Error): void {
  for (const waiter of waiters.values()) {
    clearTimeout(waiter.timer);
    waiter.reject(error);
  }
  waiters.clear();
}

function unmount(why: string): void {
  if (mounted === null) return;
  const gone = mounted;
  mounted = null;
  const error = new Error(why);
  gone.settle.reject(error);
  rejectAll(gone.shows, error);
  rejectAll(gone.pulls, error);
  gone.port?.close();
  gone.frame.remove();
}

function hear(own: Mounted, message: StageToHost): void {
  if (mounted !== own) return;
  switch (message.type) {
    case 'hello':
      if (message.version !== STAGE_PROTOCOL_VERSION) own.settle.reject(new Error('the stage speaks version ' + message.version + ', not ' + STAGE_PROTOCOL_VERSION));
      return;
    case 'ready':
      own.settle.resolve({ meta: message.meta, score: message.score, narration: message.narration, clips: message.clips ?? [] });
      return;
    case 'presented':
      for (const [at, waiter] of own.shows) {
        if (at > message.seq) continue;
        clearTimeout(waiter.timer);
        own.shows.delete(at);
        waiter.resolve();
      }
      return;
    case 'frame': {
      const waiter = own.pulls.get(message.seq);
      if (waiter === undefined) return;
      clearTimeout(waiter.timer);
      own.pulls.delete(message.seq);
      waiter.resolve(message);
      return;
    }
    case 'frame-error': {
      const waiter = own.pulls.get(message.seq);
      if (waiter === undefined) return;
      clearTimeout(waiter.timer);
      own.pulls.delete(message.seq);
      waiter.reject(new Error(message.message));
      return;
    }
    case 'console':
      log.push({ level: message.level, text: message.text });
      return;
    case 'error':
      log.push({ level: 'error', text: message.message + (message.stack ? '\n' + message.stack : ''), phase: message.phase });
      if (message.phase === 'load' && own.loaded === null) own.settle.reject(new Error(message.message));
      return;
    case 'navigating':
      unmount('the stage navigated away, so the film is gone');
      return;
    case 'pong':
    case 'texts':
    case 'layers':
    case 'looked':
    case 'link':
    case 'clip-sound':
    case 'titles':
    case 'typed':
      return;
    default: {
      const never: never = message;
      void never;
    }
  }
}

function mount(film: StageFilm, runtime: string): { own: Mounted; ready: Promise<Loaded> } {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', STAGE_SANDBOX);
  frame.title = 'Film';
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:transparent';
  frame.srcdoc = stageDocument(runtime);
  let settle: Mounted['settle'] = { resolve: () => undefined, reject: () => undefined };
  const ready = new Promise<Loaded>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const own: Mounted = { frame, port: null, film, loaded: null, settle, shows: new Map(), pulls: new Map() };
  mounted = own;
  frame.addEventListener(
    'load',
    () => {
      own.port = openStagePort(frame, (message) => hear(own, message));
      own.port?.send({ type: 'load', film });
    },
    { once: true },
  );
  document.body.appendChild(frame);
  const timer = setTimeout(() => settle.reject(new Error('the film did not load within ' + LOAD_TIMEOUT_MS / 1000 + ' s')), LOAD_TIMEOUT_MS);
  return { own, ready: ready.finally(() => clearTimeout(timer)) };
}

function ready(): { own: Mounted; loaded: Loaded } {
  const own = mounted;
  if (own === null || own.loaded === null) throw new Error('no film is loaded: call load(files) first, and wait for it');
  return { own, loaded: own.loaded };
}

const within = (t: number, meta: StageMeta): PlaySeconds => Math.max(0, Math.min(meta.duration, Number.isFinite(t) ? t : 0)) as PlaySeconds;

/** The snapshot drawn as an export draws it, on a canvas of its own. */
function drawnCanvas(reply: FrameReply, waitMs: number): Promise<HTMLCanvasElement> {
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const picture = new Image();
    picture.onload = () => {
      holdFirstDraw(reply.svg, waitMs, () => {
        drawSnapshot(picture, reply.pw, reply.ph)
          .then((surface) => {
            let canvas = surface;
            if (!(canvas instanceof HTMLCanvasElement)) {
              const copy = document.createElement('canvas');
              copy.width = reply.pw;
              copy.height = reply.ph;
              copy.getContext('2d')?.drawImage(canvas, 0, 0);
              canvas.close();
              canvas = copy;
            }
            resolve(canvas);
          })
          .catch((error: unknown) => reject(new Error('the snapshot could not be drawn: ' + messageOf(error))));
      });
    };
    picture.onerror = () => reject(new Error('snapshot decode failed (foreignObject)' + whyNoDecode(reply.svg)));
    picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(reply.svg);
  });
}

/** Asks the stage for the frame at `t`, drawn as `ask` says. */
/** How small a scan's frames are drawn: the scan reads the stage itself, not the picture. */
const SPACE_SCALE = 0.05;

function pull(own: Mounted, t: PlaySeconds, ask: Omit<FrameAsk, 'type' | 'seq' | 't'>): Promise<HTMLCanvasElement> {
  const at = ++seq;
  const reply = wait(own.pulls, at, FRAME_TIMEOUT_MS, 'the stage did not answer for the frame at ' + t + ' s in time');
  own.port?.send({ type: 'frame', seq: at, t, ...ask });
  return reply.then((frame) => drawnCanvas(frame, own.film.clippedTextWaitMs));
}

/** The film's pixels at `t`, small, for the flash analysis; small media pictures unless `small` is false. */
async function smallPixels(own: Mounted, t: PlaySeconds, small: boolean): Promise<{ pixels: Uint8ClampedArray; width: number }> {
  const canvas = await pull(own, t, { scale: FLASH_RASTER_SCALE, smallMedia: small, readFx: SNAPSHOT_SETTINGS.fx === 'read', smooth: false });
  const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (pixels === undefined) throw new Error('the frame at ' + t + ' s could not be read');
  return { pixels, width: canvas.width };
}

/** Scans the loaded film for flashing until `going()` stops holding, around `first` (played seconds) first when given. */
async function scanForFlashes(going: () => boolean, first?: number): Promise<FlashScan> {
  const { own, loaded } = ready();
  const meta = loaded.meta;
  const scenes = meta.parts.map((part) => ({ at: part.p0, length: part.dur }));
  const lead = first === undefined || !Number.isFinite(first) ? null : firstFlashSpan(first, meta.duration);
  let small = true;
  let pictures = 0;
  let missed = 0;
  for (const [from, to] of [...(lead === null ? [] : [lead]), ...flashSpans(meta.duration, scenes)]) {
    const start = Math.floor(from * FLASH_SAMPLE_FPS + 1e-6);
    const count = Math.floor(to * FLASH_SAMPLE_FPS + 1e-6) - start + 1;
    const analyzer = createFlashAnalyzer({ fromFrame: 0, toFrame: count - 1 });
    try {
      for (let index = 0; index < count; index++) {
        if (!going() || mounted !== own) return { found: null, done: false, pictures };
        const t = within((start + index) / FLASH_SAMPLE_FPS, meta);
        let frame: { pixels: Uint8ClampedArray; width: number } | null = null;
        try {
          frame = await smallPixels(own, t, small);
        } catch {
          // Small pictures of the film's media are a saving: without them, the media's own.
          if (small) {
            small = false;
            frame = await smallPixels(own, t, false).catch(() => null);
          }
        }
        if (frame === null) {
          if (++missed >= MOST_MISSED_PICTURES) return { found: null, done: false, pictures };
          continue;
        }
        missed = 0;
        pictures++;
        analyzer.add(frame.pixels, frame.width);
        const report = analyzer.report();
        if (report.fastest !== null && flashesTooFast(report.span)) {
          const at = Math.round(((start + report.fastest.first) / FLASH_SAMPLE_FPS) * 100) / 100;
          const scene = meta.parts.filter((part) => part.p0 <= at + 1e-6).at(-1)?.key ?? null;
          return { found: { at, scene }, done: false, pictures };
        }
      }
    } finally {
      analyzer.dispose();
    }
  }
  return { found: null, done: true, pictures };
}

const tools: FilmTools = {
  version: 1,
  async load(files: ToolsFiles): Promise<ToolsLoad> {
    unmount('another film was loaded');
    log = [];
    const runtime = document.getElementById(OFFLINE_RUNTIME_ID)?.textContent ?? null;
    if (runtime === null) return { error: { message: 'this page has no stage runtime' }, problems: [] };
    const read = toolsFilm(files);
    if (read.film === null) return { error: { message: read.problems[0] ?? 'the film cannot be read' }, problems: read.problems.slice(1) };
    const film = read.film;
    if (namesAnimFile([film.script, ...film.modules.map((module) => module.text)])) {
      const player = document.getElementById(ANIM_PLAYER_ID)?.textContent;
      if (player) film.animPlayer = player;
    }
    if (namesMotifs([film.script, ...film.modules.map((module) => module.text)])) {
      const drawn = document.getElementById(MOTIFS_ID)?.textContent;
      if (drawn) film.motifs = drawn;
    }
    const { own, ready: loading } = mount(film, runtime);
    try {
      const loaded = await loading;
      own.loaded = loaded;
      return { meta: loaded.meta, problems: read.problems };
    } catch (error) {
      if (mounted === own) unmount('the film failed to load');
      return { error: { message: messageOf(error) }, problems: read.problems };
    }
  },
  seek(t: number): Promise<void> {
    const { own, loaded } = ready();
    const at = ++seq;
    const shown = wait(own.shows, at, SHOW_TIMEOUT_MS, 'the stage did not show ' + t + ' s in time');
    own.port?.send({ type: 'render', seq: at, t: within(t, loaded.meta), playing: false });
    return shown;
  },
  async frame(t, options = {}): Promise<string> {
    const { own, loaded } = ready();
    const scale = options.scale ?? 1;
    if (!(scale > 0 && scale <= 4)) throw new Error('scale must be above 0 and at most 4, not ' + String(options.scale));
    const canvas = await pull(own, within(t, loaded.meta), {
      scale,
      smallMedia: false,
      readFx: SNAPSHOT_SETTINGS.fx === 'read',
      smooth: false,
      ...(options.check ? { check: true, toDraw: (options.toDraw ?? []).map((later) => within(later, loaded.meta)) } : {}),
    });
    return canvas.toDataURL('image/png');
  },
  flashes(waitMs, options = {}) {
    const until = performance.now() + Math.min(MOST_FLASH_SECONDS * 1000, Math.max(0, Number(waitMs) || 0));
    return scanForFlashes(() => performance.now() < until, options.first);
  },
  async space(waitMs) {
    const { own, loaded } = ready();
    if (!own.film.motifs) return null;
    const until = performance.now() + Math.max(0, Number(waitMs) || 0);
    const length = loaded.meta.duration;
    const step = spaceStep(length);
    const count = Math.max(1, Math.floor(length / step));
    let frames = 0;
    for (let i = 0; i <= count; i++) {
      const last = i === count || performance.now() >= until;
      // Each moment is read in the middle of its step, the last a little before the film's end.
      const t = Math.min(length - 0.02, i * step);
      await pull(own, within(t, loaded.meta), { scale: SPACE_SCALE, smallMedia: true, readFx: false, smooth: false, space: last ? 'end' : 'read' }).catch(() => null);
      frames++;
      if (last) return { done: i === count, frames };
    }
    return { done: true, frames };
  },
  scoreReport() {
    const loaded = mounted?.loaded ?? null;
    return loaded === null ? null : scoreReport(loaded.score, loaded.narration);
  },
  async holds(waitMs) {
    const { own, loaded } = ready();
    const finish = performance.now() + Math.min(6000, Math.max(waitMs, 0));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];
    return narrationHolds(
      loaded.meta,
      loaded.narration,
      async (t, w, h) => {
        canvas.width = w;
        canvas.height = h;
        const frame = await pull(own, within(t, loaded.meta), {
          scale: Math.min(1, (2 * w) / loaded.meta.width),
          smallMedia: true,
          readFx: true,
          smooth: false,
        });
        ctx.drawImage(frame, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h).data;
      },
      () => mounted !== own || performance.now() > finish,
    );
  },
  async sound() {
    const { loaded } = ready();
    return sceneSound(loaded.meta, loaded.score, loaded.clips);
  },
  async soundLevels() {
    const loaded = mounted?.loaded ?? null;
    return loaded === null ? null : sceneLevels(loaded.meta, loaded.score);
  },
  consoleLog() {
    return log.slice();
  },
};

Reflect.set(window, TOOLS_GLOBAL, tools);
