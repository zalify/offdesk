/**
 * The drawing tools' case: its words, how its pens move, how the wheel
 * steps the size over it, and which colors it lays out. Pure values and
 * functions; `ui/PencilCase.tsx` draws it.
 */

import { uiText } from '../i18n/locale.ts';
import { capitalizeFirstLetter, highlighterPalette, inkColorHex, inkPalette, isCustomInkColor, type HexColor, type InkColor } from '@openartifactsai/whiteboard-core';
import { DEFAULT_INK_LABEL } from './color-rows.ts';
import { isMarkerSlot, readInk, type PenKit, type PenSlot } from './pen-kit.ts';
import type { ToolName } from './tools.ts';

export const CASE_LABEL = uiText('Drawing tools');
/** The pen in hand's tip and description while its options are shut. */
export const PRESS_AGAIN = uiText('Press again for its options');
export const COLOR_LABEL = uiText('Color');
export const SIZE_LABEL = uiText('Size');
export const ERASES_LABEL = uiText('What it erases');
export const RUB_OUT_LABEL = uiText('Pixel');
export const WHOLE_LINE_LABEL = uiText('Line');
/** The Draw button's description. */
export const DRAW_DESCRIPTION = uiText('Shows the drawing tools');

/** How long the case stays after the pen is put down, so its pens can drop, ms. */
export const CASE_LEAVE_MS = 380;

/** Tools whose own tray or placing takes the bar's room at once: the case goes without playing its way out. */
const TAKES_THE_ROOM: readonly ToolName[] = ['arrow', 'shape', 'table', 'container', 'sticker'];

/** Whether the case stays to play its way out when the pen is put down for `next` (never with reduced motion). */
export function caseLeavesSlowly(next: ToolName, reducedMotion: boolean): boolean {
  return !reducedMotion && !TAKES_THE_ROOM.includes(next);
}

/** How high a pen stands out of the case, in case units: put away, resting, pointed at, in hand. */
export const PEN_HEIGHTS = { hidden: -6, rest: 58, hover: 67, up: 84 } as const;

/** How hard the pen in hand is flicked up when its look changes, units a second. */
export const PEN_BOUNCE = 150;

/** A value moving to a goal like a damped spring. */
export interface Spring {
  at: number;
  speed: number;
}

/** A spring standing still at `at`. */
export function springAt(at: number): Spring {
  return { at, speed: 0 };
}

/** Closer than this, and slower, a spring is at rest. */
const AT_REST = { at: 0.01, speed: 0.05 } as const;
/** Longest step a spring takes at once, seconds. */
const SPRING_STEP = 0.008;

/** Moves a spring `seconds` towards `goal`; `false` once it is at rest there. */
export function moveSpring(spring: Spring, goal: number, seconds: number, stiffness: number, damping: number): boolean {
  const steps = Math.max(1, Math.ceil(seconds / SPRING_STEP));
  const dt = seconds / steps;
  for (let step = 0; step < steps; step++) {
    spring.speed += (stiffness * (goal - spring.at) - damping * spring.speed) * dt;
    spring.at += spring.speed * dt;
  }
  if (Math.abs(goal - spring.at) > AT_REST.at || Math.abs(spring.speed) > AT_REST.speed) return true;
  spring.at = goal;
  spring.speed = 0;
  return false;
}

/** One pen's springs: how high it stands and how far it leans, degrees. */
export interface PenMotion {
  rise: Spring;
  lean: Spring;
}

/** Everything moving in the case. */
export interface CaseMotion {
  /** The case growing in (0 to 1). */
  grown: Spring;
  /** How tall the options' lip is, px. */
  lip: Spring;
  pens: Map<PenSlot, PenMotion>;
  /** The pen pointed at, and where across it (-1 to 1). */
  hovered: PenSlot | undefined;
  across: number;
  /** The pen being pressed. */
  pressed: PenSlot | undefined;
  /** Seconds since the case came, and since it began to leave. */
  age: number;
  leaving: number;
}

/** What the case shows now. */
export interface CaseScene {
  /** The slot in hand. */
  slot: PenSlot;
  leaving: boolean;
  busy: boolean;
  /** The options' height when they are open, px. */
  open: number | undefined;
  /** No motion: everything jumps to where it goes. */
  still: boolean;
}

/** The lip's height while the options are shut, px. */
export const SHUT_LIP_PX = 12;

/** A case just come, its pens put away. */
export function caseMotion(slots: readonly PenSlot[]): CaseMotion {
  return {
    grown: springAt(0),
    lip: springAt(SHUT_LIP_PX),
    pens: new Map(slots.map((slot) => [slot, { rise: springAt(PEN_HEIGHTS.hidden), lean: springAt(0) }])),
    hovered: undefined,
    across: 0,
    pressed: undefined,
    age: 0,
    leaving: 0,
  };
}

/** Where a pen goes: put away while the case comes (the middle ones first) or leaves (the outer ones first), else up in hand, raised under the pointer, pressed down a little. */
export function penGoal(motion: CaseMotion, scene: CaseScene, slot: PenSlot, index: number): { rise: number; lean: number } {
  const middle = (motion.pens.size - 1) / 2;
  const fromMiddle = Math.abs(index - middle);
  const away = scene.leaving ? motion.leaving > (middle - fromMiddle) * 0.016 : !scene.still && motion.age <= 0.07 + fromMiddle * 0.042;
  if (away) return { rise: PEN_HEIGHTS.hidden, lean: 0 };
  const hovered = motion.hovered === slot;
  const height = slot === scene.slot ? PEN_HEIGHTS.up + (hovered ? 3 : 0) : hovered ? PEN_HEIGHTS.hover : PEN_HEIGHTS.rest;
  return { rise: motion.pressed === slot ? height - 7 : height, lean: hovered && !scene.still ? motion.across * 3 : 0 };
}

/** Moves the case `seconds` on; `false` once all of it is at rest. */
export function moveCase(motion: CaseMotion, scene: CaseScene, seconds: number): boolean {
  motion.age += seconds;
  motion.leaving = scene.leaving ? motion.leaving + seconds : 0;
  if (scene.busy) motion.hovered = undefined;
  const move = (spring: Spring, goal: number, stiffness: number, damping: number): boolean => {
    if (!scene.still) return moveSpring(spring, goal, seconds, stiffness, damping);
    spring.at = goal;
    spring.speed = 0;
    return false;
  };
  const moving = [
    move(motion.grown, scene.leaving && motion.leaving > 0.17 ? 0 : 1, scene.leaving ? 900 : 330, scene.leaving ? 60 : 30),
    move(motion.lip, scene.open ?? SHUT_LIP_PX, 300, 30),
  ];
  [...motion.pens].forEach(([slot, pen], index) => {
    const goal = penGoal(motion, scene, slot, index);
    moving.push(move(pen.rise, goal.rise, scene.leaving ? 800 : 260, scene.leaving ? 54 : 27), move(pen.lean, goal.lean, 240, 24));
  });
  return moving.includes(true) || scene.leaving || motion.age < 0.3;
}

/** How the wheel steps the size: how far it rolls for one step (px), the pause that starts a new roll, and how long one step holds before the next in the same direction, ms. */
export const SIZE_WHEEL = { travel: 24, pauseMs: 160, holdMs: 650 } as const;

/** The wheel's roll over the case so far. */
export interface WheelRoll {
  rolled: number;
  at: number;
  steppedAt: number;
  /** The direction of the last step. */
  way: number;
}

export function wheelRoll(): WheelRoll {
  return { rolled: 0, at: -Infinity, steppedAt: -Infinity, way: 0 };
}

/**
 * Rolls the wheel by `deltaY` (`deltaMode` 0: pixels, else lines) at
 * `time` (ms): `1` steps thicker (rolled up), `-1` thinner, `0` not yet.
 */
export function rollWheel(roll: WheelRoll, deltaY: number, deltaMode: number, time: number): 1 | -1 | 0 {
  const going = time - roll.at <= SIZE_WHEEL.pauseMs;
  roll.at = time;
  if (!going || Math.sign(deltaY) !== Math.sign(roll.rolled)) roll.rolled = 0;
  if (going && roll.at - roll.steppedAt < SIZE_WHEEL.holdMs && Math.sign(deltaY) === roll.way) return 0;
  roll.rolled += deltaMode === 0 ? deltaY : deltaY * SIZE_WHEEL.travel;
  if (Math.abs(roll.rolled) < SIZE_WHEEL.travel) return 0;
  roll.way = Math.sign(roll.rolled);
  roll.steppedAt = roll.at;
  roll.rolled = 0;
  return roll.way < 0 ? 1 : -1;
}

/** One color the case lays out. */
export interface CaseInk {
  ink: InkColor;
  /** The tone's name (`ink` for the plain one). */
  name: string;
  label: string;
}

/** The colors laid out in a short case: an opaque pen's, and the see-through marker's. */
export const SHORT_CASE_INKS: Readonly<Record<'solid' | 'sheer', readonly string[]>> = {
  solid: ['ink', 'orange', 'green', 'blue', 'purple'],
  sheer: ['yellow', 'green', 'blue', 'purple', 'pink'],
};

/** How opaque a see-through marker's swatches are drawn, as the alpha of a `#rrggbbaa` code. */
export const SHEER_SWATCH_ALPHA = 'b3';

/**
 * The palette around a pen's color: the plain ink and the nine tones; the
 * see-through marker's (`sheer`) nine light tones.
 */
export function casePalette(current: string, sheer = false): CaseInk[] {
  if (sheer) return highlighterPalette(current).map(({ tone, ink }) => ({ ink, name: tone, label: uiText(capitalizeFirstLetter(tone)) }));
  return inkPalette(current).flatMap(({ ink, tone }) => {
    const stored = readInk(ink);
    return stored === undefined ? [] : [{ ink: stored, name: tone ?? 'ink', label: tone === undefined ? DEFAULT_INK_LABEL : uiText(capitalizeFirstLetter(tone)) }];
  });
}

/** The palette colors laid out: all of them in a wide case, five in a short one. */
export function shownCaseInks(palette: readonly CaseInk[], wide: boolean, sheer = false): CaseInk[] {
  return wide ? [...palette] : palette.filter((entry) => SHORT_CASE_INKS[sheer ? 'sheer' : 'solid'].includes(entry.name));
}

/** A color picked for the see-through marker, made as light as its swatch looks: laid over white at the swatches' opacity. */
export function sheerPickedInk(hex: HexColor): HexColor {
  const alpha = parseInt(SHEER_SWATCH_ALPHA, 16) / 255;
  const channel = (at: number): string =>
    Math.round(255 - (255 - parseInt(hex.slice(at, at + 2), 16)) * alpha)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/**
 * The color the other marker takes when the see-through switch is pressed
 * (`sheer`: the see-through marker is in hand now): the same tone in the
 * other palette when the color is one of this palette's tones, else the
 * other marker's own color. A color the switch itself just gave (`given`)
 * goes back to the other marker's own color.
 */
export function switchedMarkerInk(kit: PenKit, sheer: boolean, given: string | undefined): InkColor {
  const current = kit.color[sheer ? 'highlighter' : 'marker'];
  const other = kit.color[sheer ? 'marker' : 'highlighter'];
  const tone = current === given ? undefined : casePalette(current, sheer).find((entry) => entry.ink === current)?.name;
  return casePalette(other, !sheer).find((entry) => entry.name === tone)?.ink ?? other;
}

/**
 * The colors past the palette Any color offers for a pen: a marker's last
 * marker colors (see-through or not, as the pen is); another pen's the
 * board's colors and one's own recent ones. Each once, none in the palette.
 */
export function extraCaseInks(pen: PenSlot, kit: PenKit, added: readonly HexColor[], own: readonly HexColor[], palette: readonly CaseInk[]): HexColor[] {
  const pool = isMarkerSlot(pen) ? kit.markers.filter((entry) => entry.sheer === (pen === 'highlighter')).map((entry) => entry.color) : [...added, ...own];
  return [...new Set(pool)].filter((hex) => !palette.some((entry) => entry.ink === hex));
}

/** The palette color whose code is `hex`, else the code itself. */
export function paletteInkFor(hex: HexColor, palette: readonly CaseInk[]): InkColor {
  return palette.find((entry) => inkColorHex(entry.ink).toLowerCase() === hex)?.ink ?? hex;
}

/**
 * Whether a color of one's own picked in Any color is kept as a recent
 * one when the picker closes: a code not in the palette, and for pens
 * other than the markers not already one of the board's colors.
 */
export function keepsPickedInk(pen: PenSlot, color: InkColor, palette: readonly CaseInk[], added: readonly HexColor[]): color is HexColor {
  if (!isCustomInkColor(color) || palette.some((entry) => entry.ink === color)) return false;
  return isMarkerSlot(pen) || !added.some((hex) => hex === color);
}
