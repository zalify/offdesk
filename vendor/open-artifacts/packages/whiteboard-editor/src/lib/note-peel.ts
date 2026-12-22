/**
 * A sticky note held by its top edge, as the Note tool shows it under the
 * pointer: the part near the top lies flat, the rest bends up towards the
 * viewer, more the further it is from the top, and the fold runs a little
 * askew when the note swings.
 *
 * Sheet coordinates: `u` across (-0.5 to 0.5), `v` down (0 to 1), and a
 * height above the board. Everything here is pure, so it can be tested.
 */

export type SheetPoint = readonly [u: number, v: number, height: number];

/** How a held note looks at one moment. */
export interface PeelPose {
  /** Where the grip is, in client pixels. */
  x: number;
  y: number;
  /** Drawn size against the note's own size. */
  scale: number;
  /** Turn of the whole sheet, radians, clockwise. */
  lean: number;
  /** 0 lying on the board, 1 held up (deeper shadow). */
  lift: number;
  /** How far the free part bends up, 0 to 1. */
  curl: number;
  /** Which way the fold runs askew, -1 to 1. */
  twist: number;
  /** Share of the sheet from the top that stays flat. */
  stuck: number;
}

/** The sheet as it is bent: the face up, the part that has turned over, and how steep it is along the bend. */
export interface BentSheet {
  face: SheetPoint[];
  over?: SheetPoint[];
  /** Unit direction the bend runs in, in sheet coordinates. */
  axis: readonly [number, number];
  /** Where the bend starts, along `axis`. */
  start: number;
  /** Samples along the bend: distance along `axis` (as drawn) and the slope there, radians. */
  steps: { along: number; slope: number }[];
}

/** Share of a held note that stays flat by its top edge. */
export const GRIP_SHARE = 0.16;

const CORNERS: readonly (readonly [number, number])[] = [
  [-0.5, 0],
  [0.5, 0],
  [0.5, 1],
  [-0.5, 1],
];
const SAMPLES = 40;
const EDGE_POINTS = 24;
/** Slope at the far end per unit of curl. */
const BEND_PER_CURL = 2.4;

export const clamp = (value: number, low = 0, high = 1): number => (value < low ? low : value > high ? high : value);
export const lerp = (from: number, to: number, share: number): number => from + (to - from) * share;
/** Fast start, gentle end. */
export const easeOut = (t: number): number => 1 - Math.pow(1 - clamp(t), 3);
/** Gentle at both ends. */
export const smooth = (t: number): number => {
  const s = clamp(t);
  return s * s * (3 - 2 * s);
};

/** A damped spring that moves its value towards a target, stepped by elapsed time. */
/** How stiff and how damped each part of the peel's motion is: size, the beside look, fading in, leaning, curling, twisting. */
export const PEEL_SPRING_TUNING = {
  scale: { stiffness: 380, damping: 32 },
  beside: { stiffness: 420, damping: 38 },
  opacity: { stiffness: 700, damping: 53 },
  lean: { stiffness: 150, damping: 17 },
  curl: { stiffness: 170, damping: 18 },
  twist: { stiffness: 120, damping: 17 },
} as const;

/** A spring for one part of the peel's motion, starting at `start`. */
export function tunedSpring(part: keyof typeof PEEL_SPRING_TUNING, start: number): Spring {
  const { stiffness, damping } = PEEL_SPRING_TUNING[part];
  return new Spring(start, stiffness, damping);
}

export class Spring {
  value: number;
  settled = false;
  private velocity = 0;
  private readonly stiffness: number;
  private readonly damping: number;

  constructor(start: number, stiffness: number, damping: number) {
    this.value = start;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  /** Moves towards `target` over `seconds` (`Infinity` jumps there) and returns the new value. */
  step(target: number, seconds: number): number {
    if (!Number.isFinite(seconds)) {
      this.value = target;
      this.velocity = 0;
      this.settled = true;
      return target;
    }
    const slices = Math.max(1, Math.ceil(seconds / 0.004));
    const dt = seconds / slices;
    for (let i = 0; i < slices; i++) {
      const pull = this.stiffness * (target - this.value) - this.damping * this.velocity;
      this.velocity += pull * dt;
      this.value += this.velocity * dt;
    }
    this.settled = Math.abs(target - this.value) < 0.001 && Math.abs(this.velocity) < 0.01;
    if (this.settled) {
      this.value = target;
      this.velocity = 0;
    }
    return this.value;
  }
}

/** The sheet's outline as points, `per` to an edge. */
function outline(per: number): [number, number][] {
  const points: [number, number][] = [];
  CORNERS.forEach((corner, i) => {
    const next = CORNERS[(i + 1) % CORNERS.length]!;
    for (let k = 0; k < per; k++) points.push([lerp(corner[0], next[0], k / per), lerp(corner[1], next[1], k / per)]);
  });
  return points;
}

/** The part of a closed polygon where `keep` is at least 0, `keep` being linear. */
function clipPolygon(points: readonly [number, number][], keep: (point: readonly [number, number]) => number): [number, number][] {
  const kept: [number, number][] = [];
  points.forEach((point, i) => {
    const next = points[(i + 1) % points.length]!;
    const [a, b] = [keep(point), keep(next)];
    if (a >= 0) kept.push([point[0], point[1]]);
    if ((a < 0) !== (b < 0)) {
      const share = a / (a - b);
      kept.push([lerp(point[0], next[0], share), lerp(point[1], next[1], share)]);
    }
  });
  return kept;
}

/**
 * Bends a sheet held by its top: beyond the flat strip it bends up with a
 * slope that grows with the square of the distance, reaching
 * `curl × 2.4` radians at the far edge; past a quarter turn the paper has
 * turned over and shows its back.
 */
export function bendSheet(curl: number, twist: number, stuck = GRIP_SHARE): BentSheet {
  const swing = 0.55 * Math.tanh(1.7 * twist);
  const axis: [number, number] = [Math.sin(swing), Math.cos(swing)];
  const along = ([u, v]: readonly [number, number]): number => u * axis[0] + v * axis[1];
  const start = Math.max(along(CORNERS[0]!), along(CORNERS[1]!)) + stuck * axis[1];
  const reach = Math.max(along(CORNERS[2]!), along(CORNERS[3]!)) - start;
  const maxSlope = BEND_PER_CURL * Math.max(0, curl);
  // Walk the bend in small steps: how far along it lands (as drawn) and how high.
  const table: { run: number; rise: number; slope: number }[] = [{ run: 0, rise: 0, slope: 0 }];
  for (let i = 1; i <= SAMPLES; i++) {
    const last = table[i - 1]!;
    const slope = maxSlope * Math.pow((i - 0.5) / SAMPLES, 2);
    const ds = reach / SAMPLES;
    table.push({ run: last.run + Math.cos(slope) * ds, rise: last.rise + Math.sin(slope) * ds, slope });
  }
  const lookup = (distance: number): { run: number; rise: number } => {
    const at = clamp(distance / reach, 0, 1) * SAMPLES;
    const low = Math.min(SAMPLES - 1, Math.floor(at));
    const [a, b] = [table[low]!, table[low + 1]!];
    return { run: lerp(a.run, b.run, at - low), rise: lerp(a.rise, b.rise, at - low) };
  };
  const place = ([u, v]: readonly [number, number]): SheetPoint => {
    const distance = along([u, v]) - start;
    if (distance <= 0 || reach <= 0 || maxSlope === 0) return [u, v, 0];
    const { run, rise } = lookup(distance);
    const shift = run - distance;
    return [u + axis[0] * shift, v + axis[1] * shift, rise];
  };
  // Where the slope reaches a quarter turn, the paper turns over.
  const turnAt = maxSlope > Math.PI / 2 ? reach * Math.sqrt(Math.PI / 2 / maxSlope) : undefined;
  const edge = outline(EDGE_POINTS);
  const face = (turnAt === undefined ? edge : clipPolygon(edge, (p) => start + turnAt - along(p))).map(place);
  const over = turnAt === undefined ? undefined : clipPolygon(edge, (p) => along(p) - start - turnAt).map(place);
  const lastStep = turnAt === undefined ? SAMPLES : Math.floor((turnAt / reach) * SAMPLES);
  const steps = table.slice(0, lastStep + 1).map((step) => ({ along: start + step.run, slope: step.slope }));
  return { face, ...(over !== undefined && over.length > 2 ? { over } : {}), axis, start, steps };
}

/** Where a point of the sheet shows: a raised part looks nearer, so larger and higher up. */
export function seen([u, v, height]: SheetPoint): [number, number] {
  const near = 1 / (1 - height / 3.3);
  return [u * near, 0.5 + (v - 0.5) * near - 0.36 * height];
}

/** Light on the bend by its slope: brighter as it rises towards the light, darker once it turns away (-1 to 1). */
export function bendLight(slope: number): number {
  return 0.28 * smooth(slope / 0.9) - 0.55 * smooth((slope - 1) / 0.6);
}

/** A `#rrggbb` colour lightened (`amount` > 0, towards white) or deepened (< 0, darker and richer), as `rgb()`. */
export function shadeColor(hex: string, amount: number): string {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((pair) => parseInt(pair, 16) || 0);
  const shaded = amount >= 0 ? channels.map((c) => c + (255 - c) * amount) : channels.map((c) => c * (1 + 0.45 * amount) * (0.85 + 0.15 * (c / 255)));
  return `rgb(${shaded.map((c) => Math.round(clamp(c, 0, 255))).join(' ')})`;
}

/** Sizes of the held note, in screen pixels. */
export const PEEL_SIZES = {
  /** Resting on the Note button. */
  button: 15,
  /** Over the tool bar. */
  overBar: 26,
  /** Over other controls, beside the arrow pointer. */
  beside: 22,
} as const;

/** Where the held note sits against the arrow pointer over controls. */
export const BESIDE_POINTER = { x: 25, y: 15 } as const;
/** Within this many pixels of the tool bar or the Note button, the held note is drawn as near it. */
export const NEAR_BAR_PX = 170;
/** A held note is drawn at most this much larger than the board shows notes. */
export const ZOOM_CAP = 2;
/** It is drawn a touch larger than the note it places, so the landing shrinks onto it. */
export const OVERSIZE = 1.03;
export const PEEL_TIMES = { fromButton: 200, back: 280, land: 380, fade: 120 } as const;

/** The share of the note above the grip: about 8 screen pixels, but between a tenth and a half. */
export function gripShare(noteSize: number, zoom: number): number {
  return clamp(8 / (noteSize * zoom), 0.1, 0.5);
}

/** How far below the grip a note dropped from the pointer is centered, in board units. */
export function dropDepth(noteSize: number, zoom: number): number {
  return noteSize * (0.5 - gripShare(noteSize, zoom) * Math.min(1, ZOOM_CAP / zoom));
}

/** Distance in pixels from a point to a rectangle (0 inside). */
export function distanceToRect(point: { x: number; y: number }, rect: { left: number; top: number; right: number; bottom: number }): number {
  const dx = Math.max(0, rect.left - point.x, point.x - rect.right);
  const dy = Math.max(0, rect.top - point.y, point.y - rect.bottom);
  return Math.hypot(dx, dy);
}

/** The pose a held note starts its landing from when it was not seen held. */
export const LIFTED_POSE: Omit<PeelPose, 'x' | 'y'> & { x: number; y: number } = { x: -15, y: -9, scale: 1.045, lean: 0.045, lift: 1, curl: 0.35, twist: 0.45, stuck: GRIP_SHARE };
