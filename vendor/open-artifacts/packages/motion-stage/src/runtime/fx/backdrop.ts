import { observeTime } from '../frame-dependency.ts';
import { gradeFrame, readGrade, type Grade } from './grade.ts';
import { scriptOffset } from '../script-scope.ts';
import { sampler } from './tables.ts';
import type { lighting } from './light/index.ts';
import { toHex, toHexAlpha } from './color.ts';
import { readColor } from './css-color.ts';
import type { GlPainter } from './gl.ts';
import type { UniformValue } from './glsl.ts';
import { stepKey } from './key.ts';
import type { KeyContext } from './key.ts';
import { mix32 } from './numbers.ts';
import { firstLook, laidPointsOn, noteDrawn, paintedAwake, paintsPicture, paintThrough } from './painted.ts';
import { pictureId, pictureSize } from './picture.ts';
import { activeScene, adjustment, markEffect, tuneRevision } from '../kit/controls.ts';
import { withBrushColor } from './light/buffer.ts';
import { film } from '../film.ts';
import { grainOver } from './paint.ts';
import type { Frame } from './paint.ts';

export type PaintDraw = (c: CanvasRenderingContext2D, data: unknown, f: Frame) => void;
export type ThingDraw = (c: CanvasRenderingContext2D, o: Record<string, unknown>, f: Frame) => void;

/** What the backdrops need of the stage around them. */
export interface FxHost {
  lighting: ReturnType<typeof lighting>;
  frame(): number;
  filmTime(): number;
  reseed(seed: number): void;
  keys: Omit<KeyContext, 'frame'>;
  /** null: no WebGL here, and shader steps draw nothing. */
  gl: GlPainter | null;
  /** Each fault is told once. */
  tell(message: string): void;
}

/** How a backdrop is painted this time. */
export interface PaintMode {
  pw: number;
  ph: number;
  /** Shaders show the picture they drew last, if they have one. */
  hold: boolean;
}

interface ThingProps {
  x: number;
  y: number;
  w: number;
  h: number;
  show: number;
  turn: number;
  color: unknown;
  [more: string]: unknown;
}

/** A shader step's own memory: what it was given last, and the picture it holds while a slow computer plays. */
interface ShaderMemo {
  id: number;
  given: Map<string, unknown>;
  held: HTMLCanvasElement | null;
}

type Step =
  | { kind: 'paint'; draw: PaintDraw; data: unknown; still: boolean }
  | { kind: 'thing'; draw: ThingDraw; props: ThingProps; standIn: HTMLElement }
  | { kind: 'shader'; body: string; values: Map<string, unknown>; memo: ShaderMemo };

/** A thing's stand-in as a person has changed it in Layers: hidden, scaled, or filled with a color of their own. */
interface ThingLook {
  hidden: boolean;
  size: number;
  fill: string | null;
}

function lookOf(standIn: HTMLElement): ThingLook {
  const cs = getComputedStyle(standIn);
  const scale = parseFloat(cs.getPropertyValue('scale'));
  const laid = (standIn.getAttribute('data-film-laid') ?? '').split(' ');
  return {
    hidden: cs.visibility === 'hidden',
    size: Number.isFinite(scale) && scale >= 0 ? scale : 1,
    fill: laid.includes('fill') ? toHexAlpha(readColor(cs.backgroundColor)) : null,
  };
}

const finite = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);
const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'thing';

let shaderIds = 0;

/**
 * One scene's painted picture: a canvas under everything else in its box. Calls in render only record steps; the
 * stage paints them afterwards, at the size the picture is shown or exported at.
 */
export class Backdrop {
  readonly canvas: HTMLCanvasElement;
  readonly label: string;
  private readonly context: CanvasRenderingContext2D;
  readonly holder: HTMLElement;
  private readonly standIns = new Map<string, HTMLElement>();
  private steps: Step[] = [];
  private askedIn = -1;
  private gradeForFrame: Grade | null = null;
  private askedAt = 0;
  private drawn = '';
  private timeOfSample: number | null = null;
  private broken = false;
  private readonly host: FxHost;
  private readonly owner = film.kit ? activeScene(film.kit) : undefined;
  readonly W: number;
  readonly H: number;

  constructor(host: FxHost, W: number, H: number, into: HTMLElement, options: { flat?: unknown; label?: unknown; class?: unknown }, ground: string) {
    this.host = host;
    this.W = W;
    this.H = H;
    this.label = typeof options.label === 'string' && options.label.trim() ? options.label.trim() : 'Backdrop';
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    canvas.setAttribute('data-film-backdrop', '');
    canvas.setAttribute('data-label', this.label);
    if (typeof options.class === 'string' && options.class.trim()) canvas.className = options.class.trim();
    const flat = typeof options.flat === 'string' && options.flat.trim() ? options.flat.trim() : ground;
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;z-index:-1;pointer-events:none';
    canvas.style.background = flat;
    if (!canvas.style.background) canvas.style.background = ground;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('this browser gives no 2d canvas');
    const holder = document.createElement('div');
    holder.setAttribute('data-film-things', '');
    holder.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
    into.style.isolation = 'isolate';
    into.insertBefore(holder, into.firstChild);
    into.insertBefore(canvas, holder);
    this.canvas = canvas;
    if (film.kit) {
      markEffect(film.kit, '_warm', this.owner);
      markEffect(film.kit, '_grain', this.owner);
    }
    this.context = context;
    this.holder = holder;
  }

  private beginFrame(): void {
    const frame = this.host.frame();
    if (this.askedIn !== frame) {
      this.askedIn = frame;
      // Painting can run after another scene has taken over the stage.
      this.askedAt = this.host.filmTime() + scriptOffset();
      this.steps = [];
      this.gradeForFrame = null;
    }
  }

  grade(values: unknown): void {
    this.beginFrame();
    this.gradeForFrame = this.host.gl ? readGrade(values) : null;
  }

  private record(step: Step): void {
    this.beginFrame();
    this.steps.push(step);
  }

  /** Every stand-in out of sight until its thing is drawn this frame. */
  hideThings(): void {
    for (const standIn of this.standIns.values()) standIn.style.display = 'none';
  }

  paintStep(draw: unknown, options: unknown): (data?: unknown) => void {
    if (typeof draw !== 'function') throw new TypeError('bg.paint takes a function: (c, d, f) => …');
    const still = !!options && typeof options === 'object' && Reflect.get(options, 'still') === true;
    const paint = (c: CanvasRenderingContext2D, data: unknown, f: Frame): void => void Reflect.apply(draw, undefined, [c, data, f]);
    const blur = still ? Number(Reflect.get(Object(options), 'blur')) : 0;
    const drawLayer: PaintDraw = !(blur > 0)
      ? paint
      : (c, data, f) => {
          const key = stepKey(data, { ...this.host.keys, frame: this.host.frame() });
          const name = 'backdrop/' + this.host.keys.idOf(paint) + '/' + key;
          const plate = this.host.lighting.lens(name, f, this.W, this.H, blur, (brush) => {
            const { width: pw, height: ph } = brush.canvas;
            paint(brush, data, { ...f, pw, ph, px: pw / this.W });
          });
          c.drawImage(plate, 0, 0, this.W, this.H);
        };
    return (data?: unknown) => this.record({ kind: 'paint', draw: drawLayer, data, still });
  }

  thingStep(name: unknown, options: unknown, draw: unknown): (props?: Record<string, unknown>) => void {
    if (typeof name !== 'string' || !name) throw new TypeError('bg.thing takes a name');
    const fn = typeof draw === 'function' ? draw : typeof options === 'function' ? options : null;
    if (!fn) throw new TypeError('bg.thing takes a draw: (c, o, f) => …');
    const label = options && typeof options === 'object' && typeof Reflect.get(options, 'label') === 'string' ? String(Reflect.get(options, 'label')) : name;
    let standIn = this.standIns.get(name);
    if (!standIn) {
      standIn = document.createElement('i');
      standIn.className = 'film-thing thing-' + slug(name);
      standIn.setAttribute('data-film-thing', name);
      standIn.style.cssText = 'position:absolute;display:none;opacity:0;pointer-events:auto;box-sizing:border-box';
      this.holder.appendChild(standIn);
      this.standIns.set(name, standIn);
    }
    standIn.setAttribute('data-label', label);
    const own = standIn;
    const thing = (c: CanvasRenderingContext2D, o: Record<string, unknown>, f: Frame): void => void Reflect.apply(fn, undefined, [c, o, f]);
    return (given?: Record<string, unknown>) => {
      const props: ThingProps = { ...given, x: finite(given?.x, this.W / 2), y: finite(given?.y, this.H / 2), w: finite(given?.w, 100), h: finite(given?.h, 100), show: finite(given?.show, 1), turn: finite(given?.turn, 0), color: given?.color ?? '#808080' };
      if (!(props.show > 0)) return;
      const s = own.style;
      s.left = ((props.x - props.w / 2) / this.W) * 100 + '%';
      s.top = ((props.y - props.h / 2) / this.H) * 100 + '%';
      s.width = (props.w / this.W) * 100 + '%';
      s.height = (props.h / this.H) * 100 + '%';
      s.transform = props.turn ? 'rotate(' + props.turn + 'deg)' : '';
      s.backgroundColor = typeof props.color === 'string' ? props.color : '';
      s.display = '';
      this.record({ kind: 'thing', draw: thing, props, standIn: own });
      if (!paintedAwake()) return;
      // So that its outlines can be read, for a person to pull their points.
      const t = this.askedAt;
      if (firstLook(own)) paintsPicture(own, this.probe(thing, props, t));
      noteDrawn(own, t, this.W, (c, k) => {
        c.scale(k, k);
        this.drawThing(c, thing, props, lookOf(own), { W: this.W, H: this.H, pw: this.W * k, ph: this.H * k, px: k, T: t });
      });
    };
  }

  shaderStep(body: unknown): (values?: Record<string, unknown>) => void {
    if (typeof body !== 'string') throw new TypeError('bg.shader takes the GLSL of a fragment shader as text');
    const gl = this.host.gl;
    if (!gl) return () => undefined;
    gl.compile(body);
    const memo: ShaderMemo = { id: ++shaderIds, given: new Map(), held: null };
    return (values?: Record<string, unknown>) => {
      if (values && typeof values === 'object') for (const [name, value] of Object.entries(values)) memo.given.set(name, value);
      this.record({ kind: 'shader', body, values: new Map(memo.given), memo });
    };
  }

  /** Leaves the canvas one clear pixel: its flat color shows. */
  private blank(): void {
    if (this.canvas.width !== 1 || this.canvas.height !== 1 || this.drawn !== '') {
      this.canvas.width = 1;
      this.canvas.height = 1;
    }
    this.drawn = '';
  }

  /** Paints the steps recorded this frame, unless they and the size are what is on the canvas already. */
  paint(mode: PaintMode): void {
    if (this.broken || this.askedIn !== this.host.frame()) {
      this.blank();
      return;
    }
    const T = this.askedAt;
    const at = (still: boolean): string => (still ? '' : '@' + T);
    const keys = { ...this.host.keys, frame: this.host.frame() };
    const looks = new Map<Step, ThingLook>();
    const shaderValues = new Map<Step, Map<string, UniformValue>>();
    const grain = film.kit ? adjustment(film.kit, '_grain', this.owner) : 0;
    const temperature = film.kit ? adjustment(film.kit, '_warm', this.owner) : 0;
    let key = mode.pw + 'x' + mode.ph + ':' + (film.kit ? tuneRevision(film.kit) : 0);
    const under = readColor(getComputedStyle(this.canvas).backgroundColor);
    key += ':' + toHexAlpha(under);
    if (this.gradeForFrame) key += ':' + JSON.stringify(this.gradeForFrame);
    if (grain > 0 || this.gradeForFrame?.grain) key += ':' + Math.floor(T * 24);
    try {
      for (const step of this.steps) {
        if (step.kind === 'paint') key += '|p' + keys.idOf(step.draw) + ':' + stepKey(step.data, keys) + at(step.still);
        else if (step.kind === 'thing') {
          const look = lookOf(step.standIn);
          looks.set(step, look);
          key += '|t' + keys.idOf(step.draw) + ':' + stepKey(step.props, keys) + JSON.stringify(look) + (laidPointsOn(step.standIn)?.key ?? '') + at(false);
        } else {
          const values = uniforms(step.values, this.canvas);
          shaderValues.set(step, values);
          key += '|s' + step.memo.id + (mode.hold && step.memo.held ? ':held' : JSON.stringify([...values]));
        }
      }
    } catch (error) {
      this.fail(error);
      return;
    }
    if (key === this.drawn && (this.timeOfSample === null || this.timeOfSample === T)) return;
    this.timeOfSample = null;
    const c = this.context;
    this.canvas.width = mode.pw;
    this.canvas.height = mode.ph;
    const px = mode.pw / this.W;
    const f: Frame = { W: this.W, H: this.H, pw: mode.pw, ph: mode.ph, px, T };
    try {
      this.host.reseed(mix32(Math.round(T * 1000)) ^ mix32(this.label.length + this.steps.length));
      if (under[3] >= 1) {
        c.fillStyle = toHex(under);
        c.fillRect(0, 0, mode.pw, mode.ph);
      }
      observeTime(
        () => {
          this.timeOfSample = T;
        },
        () => {
          for (const step of this.steps) {
            c.save();
            c.setTransform(px, 0, 0, px, 0, 0);
            if (step.kind === 'paint') step.draw(c, step.data, step.still ? { ...f, T: 0 } : f);
            else if (step.kind === 'thing') this.drawStep(c, step, looks.get(step), f);
            else this.drawShader(c, step.body, shaderValues.get(step) ?? new Map(), step.memo, mode, f);
            c.restore();
          }
        },
      );
      // Color only the painted surface. Text, controls and videos can share its scene box.
      if (temperature) {
        c.save();
        c.globalCompositeOperation = 'soft-light';
        c.fillStyle = temperature < 0 ? 'rgb(31 107 255)' : 'rgb(255 138 31)';
        c.globalAlpha = 0.45 * Math.abs(temperature);
        c.fillRect(0, 0, mode.pw, mode.ph);
        c.restore();
      }
      if (grain > 0) grainOver(c, f, 0.6 * grain, 'overlay');
      if (this.gradeForFrame && this.host.gl) {
        try {
          gradeFrame(c, this.host.gl, f, this.gradeForFrame);
        } catch (error) {
          // Keep all the paint already on screen when the GPU cannot do the final pass.
          this.host.tell('Could not grade "' + this.label + '": ' + String(error));
          this.drawn = '';
          return;
        }
      }
      this.drawn = key;
    } catch (error) {
      this.fail(error);
    }
  }

  /** The thing standing in as `standIn`, drawn alone on a clear canvas the size the backdrop was last painted at. */
  thingAlone(standIn: Element): HTMLCanvasElement | null {
    if (this.broken || this.askedIn !== this.host.frame()) return null;
    const step = this.steps.find((each): each is Extract<Step, { kind: 'thing' }> => each.kind === 'thing' && each.standIn === standIn);
    if (step === undefined) return null;
    const [pw, ph] = [Math.max(1, this.canvas.width), Math.max(1, this.canvas.height)];
    const alone = Object.assign(document.createElement('canvas'), { width: pw, height: ph });
    const c = alone.getContext('2d');
    if (c === null) return null;
    const px = pw / this.W;
    try {
      c.setTransform(px, 0, 0, px, 0, 0);
      this.drawStep(c, step, lookOf(step.standIn), { W: this.W, H: this.H, pw, ph, px, T: this.askedAt });
    } catch {
      return null;
    }
    return alone;
  }

  private fail(error: unknown): void {
    this.host.tell('FX.backdrop "' + this.label + '" shows its flat color: ' + String(error instanceof Error ? error.message : error));
    this.broken = true;
    this.blank();
  }

  /** A thing drawn once on a one-pixel canvas, as its first call does, to tell whether it paints a picture. */
  private probe(draw: ThingDraw, props: ThingProps, t: number): (c: CanvasRenderingContext2D) => void {
    return (c) => draw(c, { ...props, color: toHexAlpha(readColor(props.color)) }, { W: this.W, H: this.H, pw: 1, ph: 1, px: 1 / this.W, T: t });
  }

  /** A thing, with the points a person pulled laid on its outlines; never on one that paints a picture. */
  private drawStep(c: CanvasRenderingContext2D, step: Extract<Step, { kind: 'thing' }>, look: ThingLook | undefined, f: Frame): void {
    const change = laidPointsOn(step.standIn);
    if (change && !paintsPicture(step.standIn, this.probe(step.draw, step.props, f.T))) paintThrough(c, change.meet, () => this.drawThing(c, step.draw, step.props, look, f));
    else this.drawThing(c, step.draw, step.props, look, f);
  }

  private drawThing(c: CanvasRenderingContext2D, draw: ThingDraw, props: ThingProps, look: ThingLook | undefined, f: Frame): void {
    if (look?.hidden) return;
    const size = look?.size ?? 1;
    if (typeof props.ghost === 'number') c.globalAlpha *= Math.min(1, Math.max(0, props.ghost));
    c.translate(props.x, props.y);
    if (props.turn) c.rotate((props.turn * Math.PI) / 180);
    if (size !== 1) c.scale(size, size);
    const color = look?.fill ?? toHex(readColor(props.color));
    withBrushColor(color, () => draw(c, { ...props, color }, { ...f, px: f.px * size }));
  }

  private drawShader(c: CanvasRenderingContext2D, body: string, values: ReadonlyMap<string, UniformValue>, memo: ShaderMemo, mode: PaintMode, f: Frame): void {
    const gl = this.host.gl;
    if (!gl) return;
    if (mode.hold && memo.held) {
      c.drawImage(memo.held, 0, 0, f.W, f.H);
      return;
    }
    const picture = gl.draw(body, f.pw, f.ph, f.W, f.H, values);
    c.drawImage(picture, 0, 0, f.W, f.H);
    if (!mode.hold) return;
    const held = memo.held ?? document.createElement('canvas');
    held.width = f.pw;
    held.height = f.ph;
    held.getContext('2d')?.drawImage(picture, 0, 0);
    memo.held = held;
  }
}

export function uniforms(given: ReadonlyMap<string, unknown>, canvas?: HTMLCanvasElement): Map<string, UniformValue> {
  const out = new Map<string, UniformValue>();
  for (const [name, input] of given) {
    const value = input && typeof input === 'object' && 'canvas' in input && pictureSize(input.canvas) ? input.canvas : input;
    if (sampler(value)) out.set(name, value);
    else if (typeof value === 'string') {
      const color = readColor(value, canvas);
      out.set(name, [color[0], color[1], color[2]]);
    } else if (typeof value === 'object' && value !== null && pictureSize(value) !== null) {
      const [w, h] = pictureSize(value) ?? [0, 0];
      out.set(name, { picture: value as TexImageSource, key: 'picture ' + pictureId(value) + ' ' + w + 'x' + h });
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('uniform "' + name + '" is not a number');
      out.set(name, value);
    } else if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) {
      const items: ArrayLike<unknown> = Array.isArray(value) ? value.flat() : (value as Float64Array);
      const list = Array.from(items, (v) => (typeof v === 'number' ? v : NaN));
      if (!list.every(Number.isFinite)) throw new Error('uniform "' + name + '" is not a number');
      out.set(name, list);
    } else throw new Error('uniform "' + name + '" is not a number');
  }
  return out;
}
