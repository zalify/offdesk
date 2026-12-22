/**
 * How the light on one box moves from frame to frame. A box is wanted while the agent works on it, or coming when
 * the agent will make it next. Its outline (`line`), glow (`lit`) and grey "next" look (`ahead`) ease in and out;
 * once the change has landed and played out, the box leaves and fades. Pure: the caller keeps the clock.
 */

import { REVEAL_S } from './shaders.ts';

/** How long the light stays on a box after its change landed, past the reveal, in seconds. */
export const AFTER_LANDING_S = 2.2;
/** A box lights up this long before a change that is about to land on it. */
export const BEFORE_LANDING_S = 1.5;
/** How long a box that leaves takes to fade, in seconds. */
export const LEAVE_S = 0.25;
/** More boxes than this at once and none is lit: the light would say nothing. */
export const MAX_LIT_BOXES = 4;

export interface SpotWish {
  wanted: boolean;
  /** Made next, not now. */
  coming: boolean;
  /** When its change landed, or `null`. */
  lands: number | null;
}

export interface Spot extends SpotWish {
  line: number;
  lit: number;
  ahead: number;
  /** When it first lit up, for the ring that leaves its corner. */
  litAt: number | null;
  /** When it began to leave. */
  left: number | null;
  /** When its light ends, once its change has landed. */
  ends: number;
}

export const ease = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

const toward = (value: number, up: boolean, dt: number, inS: number, outS: number): number => Math.min(1, Math.max(0, value + (up ? dt / inS : -dt / outS)));

export function newSpot(wish: SpotWish): Spot {
  return { ...wish, line: 0, lit: 0, ahead: 0, litAt: null, left: null, ends: wish.lands === null ? Infinity : wish.lands + REVEAL_S + AFTER_LANDING_S };
}

/** Takes in what is wanted of the box now; a new landing starts its light again. */
export function wish(spot: Spot, next: SpotWish): Spot {
  if (next.lands !== null && next.lands !== spot.lands) return { ...spot, ...next, left: null, ends: next.lands + REVEAL_S + AFTER_LANDING_S };
  return { ...spot, ...next, lands: next.lands ?? spot.lands };
}

/** The box `dt` seconds on, at `now`. */
export function stepSpot(spot: Spot, now: number, dt: number): Spot {
  const since = spot.lands === null ? -1 : now - spot.lands;
  // Still being worked on: the light stays on through and past the landing, and only the reveal ends.
  const held = spot.wanted && !spot.coming;
  const played = since > REVEAL_S + 0.1 && !held;
  const lights = !played && (held || (spot.lands !== null && since > -BEFORE_LANDING_S));
  const next = !lights && !played && spot.coming && spot.lands === null;
  const staying = spot.left === null || held;
  const out: Spot = {
    ...spot,
    ahead: spot.line === 0 ? Number(next) : toward(spot.ahead, next, dt, 0.4, 0.4),
    line: toward(spot.line, staying && !played && (spot.wanted || spot.lands !== null), dt, 0.35, 0.45),
    lit: toward(spot.lit, lights && staying, dt, 0.4, 0.45),
    litAt: lights ? (spot.litAt ?? now) : spot.litAt,
  };
  if (spot.lands !== null && now > spot.ends && out.left === null) out.left = now;
  if (out.left !== null && held && stayed(out, now) === 0) return { ...out, lands: null, left: null, ends: Infinity, litAt: now };
  return out;
}

/** How much of the box is still drawn as it leaves: 1 until it starts to, 0 once gone. */
export const stayed = (spot: Spot, now: number): number => (spot.left === null ? 1 : 1 - ease((now - spot.left) / LEAVE_S));

/** Nothing of the box is drawn any more. */
export const spotGone = (spot: Spot, now: number): boolean => spot.line === 0 && (stayed(spot, now) === 0 || (!spot.wanted && !spot.coming && spot.lands === null));

/** The person did something on the box: its reveal ends now, and its light too unless the agent is still on it. */
export const dismiss = (spot: Spot, now: number): Spot => ({ ...spot, left: spot.left ?? now });

/** Seconds since the box's change landed, or -1 before it has. */
export const landedFor = (spot: Spot, now: number): number => (spot.lands === null ? -1 : Math.max(0, now - spot.lands));
