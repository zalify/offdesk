import type { Kit } from '../kit/index.ts';

type Many<T> = T | T[];
type Direction = 'up' | 'down' | 'left' | 'right';
export type Motion = 'quick' | 'glide' | 'slow' | 'snap' | 'cut';
export type Sprite = HTMLElement | SVGElement;
export interface Moment {
  t: number;
}
export interface Point {
  x: number;
  y: number;
}
interface Position extends Moment, Partial<Point> {
  dx?: number;
  dy?: number;
  move?: Motion;
}
export interface Shot extends Position {
  on?: Many<string>;
  max?: number;
  fit?: number;
  zoom?: number;
}
export interface Mouse extends Position {
  on?: string;
  click?: boolean | number;
  hide?: boolean;
  hold?: number;
}
export interface Flight extends Position {
  el: string;
  to?: Many<string>;
  gap?: number;
  fill?: boolean;
  size?: number;
  turn?: number;
  tilt?: number;
  arc?: number;
}
interface Lift extends Position {
  el: string;
  as: string;
  size?: number;
  back?: number;
}
export interface Swap extends Moment {
  from: string;
  to: string;
  stay?: boolean;
  move?: Motion;
}
export interface Slide {
  by?: number;
  from?: Direction;
  to?: Direction;
  gap?: number;
  pop?: boolean;
}
export type Row = [string, Many<number>, Slide?];
export type Line = [string, number, number?, number?];
export interface Join {
  kind: 'carry' | 'whip' | 'grow' | 'shrink' | 'push' | 'pull';
  keep?: string;
  from?: string;
  dir?: Direction;
  on?: string;
  peak?: boolean;
  ground?: string;
  w?: number;
  round?: number;
}
export interface Scope {
  kit: Kit;
  q(selector: string): Sprite | null;
  all(selector: string): Sprite[];
}
export interface MoveScene {
  ink?: string;
  ground?: string;
  back?: string;
  far?: number;
  html?: string;
  over?: string;
  pointer?: string;
  touch?: boolean;
  square?: boolean;
  rise?: boolean;
  peak?: Many<number>;
  cam?: Many<Shot>;
  cursor?: Many<Mouse>;
  fly?: Many<Flight>;
  lift?: Many<Lift>;
  become?: Many<Swap>;
  come?: Many<Row>;
  go?: Many<Row>;
  say?: Many<Line>;
  type?: Many<Line>;
  step?(time: number, scope: Scope): void;
}

interface Style {
  firm?: boolean;
  calm?: boolean;
  joins?: Record<string, Join>;
}
export const direction: Record<Direction, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
export const style = (): Style => (globalThis as { W?: Style }).W ?? {};
export const paint = (value: string) => (/^(?:--)?[a-z][\w-]*$/i.test(value) ? `var(--${value.replace(/^--/, '')}, ${value})` : value);
export const arrayOf = <T>(value?: Many<T>): T[] => (value == null ? [] : Array.isArray(value) ? value : [value]);
export function lines<T extends Row | Line>(input?: Many<T>): T[] {
  return !Array.isArray(input) ? [] : typeof input[0] === 'string' ? [input as T] : (input as T[]).filter(Array.isArray);
}
export function timeline<T extends Moment>(input?: Many<T>): T[] {
  return arrayOf(input)
    .filter((event) => !!event && typeof event === 'object')
    .map((event) => ({ ...event, t: Number(event.t) || 0 }))
    .sort((a, b) => a.t - b.t);
}
export const clickTime = (key: Mouse) => (typeof key.click === 'number' ? key.t + key.click : key.click ? key.t + 0.14 : null);
