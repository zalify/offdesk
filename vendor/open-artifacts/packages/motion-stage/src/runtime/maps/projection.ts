import { clamp } from '../kit/math.ts';

export type Location = readonly [longitude: number, latitude: number];
export interface Position {
  x: number;
  y: number;
  facing: number;
}

export interface ViewOptions {
  proj?: 'earth' | 'mercator' | 'globe';
  center?: Location;
  span?: number;
  zoom?: number;
}

const rad = Math.PI / 180;
function turn(angle: number): number {
  const within = angle % 360;
  return within < -180 ? within + 360 : within >= 180 ? within - 360 : within;
}
const northing = (latitude: number) => Math.asinh(Math.tan(rad * clamp(latitude, -85, 85)));

// Equal Earth. The derivative of the northing polynomial sets the horizontal scale.
function equalEarth(longitude: number, latitude: number): [number, number] {
  const theta = Math.asin(Math.sin(latitude * rad) * Math.sqrt(3) / 2);
  const a = 1.340264, b = -0.081106, c = 0.000893, d = 0.003796;
  const y = a * theta + b * theta ** 3 + c * theta ** 7 + d * theta ** 9;
  const slope = a + 3 * b * theta ** 2 + 7 * c * theta ** 6 + 9 * d * theta ** 8;
  return [longitude * rad * Math.cos(theta) / (Math.sqrt(3) * slope / 2), y];
}

export class Projection {
  readonly kind: NonNullable<ViewOptions['proj']>;
  readonly center: Location;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  private readonly cosTilt: number;
  private readonly sinTilt: number;
  private readonly origin: number;
  private heading = 0;

  constructor(w: number, h: number, options: ViewOptions) {
    const span = options.span || 360;
    this.kind = options.proj ?? (span < 120 ? 'mercator' : 'earth');
    const center = options.center ?? (this.kind === 'earth' ? [10, 0] : [0, 20]);
    if (!Array.isArray(center) || !Number.isFinite(center[0]) || !Number.isFinite(center[1])) {
      throw new Error('Use [longitude, latitude] for the map center.');
    }
    this.center = [turn(center[0]), clamp(center[1], -90, 90)];
    this.x = w / 2;
    this.y = h / 2;
    this.cosTilt = Math.cos(this.center[1] * rad);
    this.sinTilt = Math.sin(this.center[1] * rad);
    this.origin = northing(this.center[1]);
    switch (this.kind) {
      case 'globe':
        this.scale = Math.min(w, h) * 0.46 * (options.zoom || 1);
        break;
      case 'mercator':
        this.scale = w / (rad * Math.abs(span));
        break;
      case 'earth':
        this.scale = Math.min(w / 5.45, h / 2.65);
        break;
      default:
        throw new Error(`Unknown map projection "${this.kind}". Choose earth, mercator or globe.`);
    }
    if (!(w > 0 && h > 0 && this.scale > 0 && Number.isFinite(w + h + this.scale))) {
      throw new Error('Use positive, finite dimensions and zoom for the map.');
    }
  }

  spin(degrees: number): boolean {
    const next = turn(degrees);
    if (this.kind !== 'globe' || next === this.heading || !Number.isFinite(next)) return false;
    this.heading = next;
    return true;
  }

  focus(): Location {
    return [this.center[0] + this.heading, this.center[1]];
  }

  project([lon, lat]: Location): Position {
    const angle = turn(lon - this.center[0] - this.heading);
    if (this.kind !== 'globe') return this.flat(angle, lat);
    const parallel = Math.cos(lat * rad);
    const up = Math.sin(lat * rad);
    const depth = Math.cos(angle * rad) * parallel;
    return {
      x: this.x + Math.sin(angle * rad) * parallel * this.scale,
      y: this.y + (depth * this.sinTilt - up * this.cosTilt) * this.scale,
      facing: depth * this.cosTilt + up * this.sinTilt,
    };
  }

  /** Longitudes here are relative to the central meridian and may be at either edge. */
  flat(delta: number, lat: number): Position {
    const [east, north] = this.kind === 'earth'
      ? equalEarth(delta, lat)
      : [delta * rad, northing(lat) - this.origin];
    return { x: this.x + east * this.scale, y: this.y - north * this.scale, facing: 1 };
  }
}

type Unit = readonly [x: number, y: number, z: number];

function vector([lon, lat]: Location): Unit {
  const parallel = Math.cos(lat * rad);
  return [parallel * Math.cos(lon * rad), parallel * Math.sin(lon * rad), Math.sin(lat * rad)];
}

/** Follow a great circle in its own plane. For antipodes, choose an eastward departure. */
export function flight(stops: readonly Location[]): Location[] {
  const points = stops.slice(0, 1);
  for (let i = 1; i < stops.length; i++) {
    const start = stops[i - 1]!, end = stops[i]!;
    const [x, y, z] = vector(start), [a, b, c] = vector(end);
    const dot = x * a + y * b + z * c;
    const u = a - x * dot, v = b - y * dot, w = c - z * dot;
    const norm = Math.hypot(u, v, w);
    const [tx, ty, tz] = norm > 1e-12
      ? [u / norm, v / norm, w / norm]
      : [-Math.sin(start[0] * rad), Math.cos(start[0] * rad), 0];
    const arc = Math.atan2(norm, dot);
    for (let j = 1; j < 40; j++) {
      const cos = Math.cos(j * arc / 40), sin = Math.sin(j * arc / 40);
      const longitude = Math.atan2(y * cos + ty * sin, x * cos + tx * sin);
      const latitude = Math.asin(clamp(z * cos + tz * sin, -1, 1));
      points.push([longitude / rad, latitude / rad]);
    }
    points.push(end);
  }
  return points;
}
