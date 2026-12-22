import type { LayerPlace } from '../../protocol/layers.ts';
import { srect } from '../kit/geometry.ts';
import { isPart } from '../layers/parts.ts';
import { stageElement, stageSize } from '../stage-size.ts';
import { LAID } from './state.ts';

/** What of a thing's place is laid on it by hand now: its middle (a part's, in its own units), move, turn and stretch. */
export interface LaidPlace {
  mid: [number, number] | null;
  by: [number, number];
  turn: number;
  tall: number;
}

/** A part's middle in its own units, about which a turn or a scale laid on it goes; null: it has no extent. */
export function middleOf(el: Element): [number, number] | null {
  if (!isPart(el) || !(el instanceof SVGGraphicsElement)) return null;
  try {
    const b = el.getBBox();
    return b.width + b.height > 0 ? [b.x + b.width / 2, b.y + b.height / 2] : null;
  } catch {
    return null;
  }
}

/** The computed transform as a 2D matrix; null where it stands in 3D. */
export function flatTransform(cs: CSSStyleDeclaration): DOMMatrixReadOnly | null {
  const m = new DOMMatrixReadOnly(cs.transform === 'none' ? '' : cs.transform);
  return m.is2D ? m : null;
}

/** Turned or skewed by at most about 3 degrees, so a pull moves what it holds nearly straight. */
export function isLevel(m: { a: number; b: number; c: number; d: number }): boolean {
  const steep = (off: number, along: number): boolean => !(Math.abs(off) <= LEVEL_SLOPE * Math.abs(along));
  return !steep(m.b, m.a) && !steep(m.c, m.d);
}
const LEVEL_SLOPE = 0.06;

/** A turn written as none or as plain degrees, which reads as one number. */
function plainTurn(rotate: string): boolean {
  if (rotate === 'none') return true;
  const amount = rotate.endsWith('deg') ? rotate.slice(0, -3) : '';
  return amount !== '' && [...amount].every((char) => (char >= '0' && char <= '9') || '+-.e'.includes(char));
}
const zoomOf = (cs: CSSStyleDeclaration): number => {
  const zoom = parseFloat((cs as CSSStyleDeclaration & { zoom?: string }).zoom ?? '');
  return zoom > 0 ? zoom : 1;
};
const scaleOf = (cs: CSSStyleDeclaration): number[] => (cs.scale === 'none' ? [1] : cs.scale.split(' ').map(parseFloat));

/**
 * How many stage pixels one of an html element's own makes, across and down. null where what holds it is not level,
 * mirrors, stands in 3D or is an svg, whose viewBox scales it as well.
 */
export function pixelsPer(el: Element, stage: Element): [number, number] | null {
  let total = new DOMMatrixReadOnly().scale(zoomOf(getComputedStyle(el)));
  for (let holder = el.parentElement; holder !== null && holder !== stage; holder = holder.parentElement) {
    const step = holdingMatrix(holder);
    if (step === null) return null;
    total = step.multiply(total);
  }
  const usable = (value: number): boolean => value > 0.01 && value < 100;
  return isLevel(total) && usable(total.a) && usable(total.d) ? [total.a, total.d] : null;
}

/** What one holder does to what it holds (its turn, its scale and zoom, then its transform); null where that isn't flat. */
function holdingMatrix(holder: Element): DOMMatrixReadOnly | null {
  if (holder.tagName.toLowerCase() === 'svg') return null;
  const style = getComputedStyle(holder);
  const transform = flatTransform(style);
  const scale = scaleOf(style);
  if (transform === null || !plainTurn(style.rotate) || scale.length > 2) return null;
  const zoom = zoomOf(style);
  const [across, down = across] = scale;
  return new DOMMatrixReadOnly()
    .rotate(parseFloat(style.rotate) || 0)
    .scale(across! * zoom, down! * zoom)
    .multiply(transform);
}

/** Its own transform after its own turn; null where either isn't flat. */
function ownTurned(style: CSSStyleDeclaration): DOMMatrixReadOnly | null {
  const transform = flatTransform(style);
  if (transform === null || !plainTurn(style.rotate)) return null;
  if (style.rotate === 'none') return transform;
  return new DOMMatrixReadOnly().rotate(parseFloat(style.rotate)).multiply(transform);
}

/** The place with each number to four places; null when one is not finite. */
function tidyPlace(place: LayerPlace): LayerPlace | null {
  let finite = true;
  const tidy = (value: unknown): unknown => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) finite = false;
      return round4(value);
    }
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, tidy(inner)]));
    return value;
  };
  const tidied = tidy(place) as LayerPlace;
  return finite ? tidied : null;
}

const round4 = (v: number): number => Math.round(v * 1e4) / 1e4 || 0;

/**
 * Where a thing stands, for the frame that moves and scales it by hand; null where a move would not go where the
 * pointer does (what holds it turns, skews or stands in 3D).
 */
export function placeOf(el: Element, laid: LaidPlace | null): LayerPlace | null {
  const stage = stageElement();
  if (typeof DOMMatrixReadOnly !== 'function' || !laid || !stage) return null;
  const frame = stage.getBoundingClientRect();
  const k = frame.width / stageSize.width;
  if (!(k > 0)) return null;
  const holder = laid.mid && el.parentNode instanceof SVGGraphicsElement ? el.parentNode.getScreenCTM() : null;
  const per = holder ? ([holder.a / k, holder.d / k] as [number, number]) : isPart(el) ? null : pixelsPer(el, stage);
  if (!per || (holder && (!isLevel(holder) || !(Math.abs(per[0]) > 0.01 && Math.abs(per[1]) > 0.01)))) return null;
  const middle = (): [number, number] => {
    const m = holder && el instanceof SVGGraphicsElement ? el.getScreenCTM() : null;
    if (m && laid.mid) {
      const [x, y] = laid.mid;
      return [(m.a * x + m.c * y + m.e - frame.left) / k, (m.b * x + m.d * y + m.f - frame.top) / k];
    }
    const r = srect(el);
    return [r.x + r.w / 2, r.y + r.h / 2];
  };
  const at = middle();
  const marks = el.getAttribute(LAID) ?? '';
  // Read without the turn laid on it, then put where the turned thing stands.
  if (laid.turn) el.setAttribute(LAID, marks.split(' ').filter((w) => w !== 'turn').join(' '));
  try {
    const cs = getComputedStyle(el);
    const r = srect(el);
    const was = middle();
    const by = scaleOf(cs);
    let pivot = at;
    if (!holder) {
      const own = ownTurned(cs);
      if (own === null) return null;
      const origin = cs.transformOrigin.split(' ').map(parseFloat);
      const html = el instanceof HTMLElement;
      const w = html ? el.offsetWidth : parseFloat(cs.width);
      const h = html ? el.offsetHeight : parseFloat(cs.height);
      // Its middle, from the point it scales about, after its own transform.
      const c = own.transformPoint({ x: w / 2 - (origin[0] ?? 0), y: h / 2 - (origin[1] ?? 0) });
      pivot = [at[0] - c.x * by[0]! * per[0], at[1] - c.y * by[by.length - 1]! * per[1]];
    }
    // Where its box would stand were it at its laid place.
    const whole = { x: r.x + at[0] - was[0], y: r.y + at[1] - was[1], w: r.w, h: r.h };
    return tidyPlace({
      per: { x: per[0], y: per[1] },
      pivot: { x: pivot[0], y: pivot[1] },
      by: { x: laid.by[0], y: laid.by[1] },
      size: by[0]!,
      whole,
      turn: laid.turn,
      tall: laid.tall,
      about: { x: at[0], y: at[1] },
    });
  } finally {
    if (laid.turn) el.setAttribute(LAID, marks);
  }
}
