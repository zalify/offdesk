/**
 * What the empty board says: one tip about asking the agent, picked at
 * random, and the working line while the agent fills the board (that it
 * is working, then how long it usually takes, then that it takes longer).
 *
 * A tip stays until the person scrolls or pinches the board
 * ({@link TIP_ENDING_EVENTS}), or clicks or presses a key, except keys that
 * only move focus or are modifiers ({@link dismissesTip}); one that no
 * longer applies (the screen turned touch) is over at once.
 *
 * On a touch screen the keyboard tips give way to "Tap Ask ...".
 *
 * Pure: unit-tested. `EmptyBoard.tsx` draws it.
 */

/** Window events that end a shown tip: a scroll, or a pinch on a trackpad. */
import { uiFormat, uiText } from '../i18n/locale.ts';
export const TIP_ENDING_EVENTS = ['wheel', 'gesturestart'] as const;

/** The working line first says the agent is working for this long, ms. */
export const WAITING_LABEL_MS = 3000;
/** After this long the working line says it takes longer than usual, ms. */
export const WAITING_LATE_MS = 240_000;
export const WAITING_USUAL = uiText('Usually a minute or two');
export const WAITING_LATE = uiText('Taking longer than usual');

/** Keys that leave the tip up: focus moves and modifiers. */
export const NON_DISMISSING_KEY_PATTERN =
  /^(Tab|F6|Shift|Control|Alt|AltGraph|Meta|OS|Hyper|Super|Fn|FnLock|Symbol|SymbolLock|CapsLock|NumLock|ScrollLock|Dead|Process|Unidentified)$/;

/** True when pressing `key` (a `KeyboardEvent.key`) hides the tip. */
export function dismissesTip(key: string): boolean {
  return !NON_DISMISSING_KEY_PATTERN.test(key);
}

/** The animated scenes, one per tip that has one. */
export type TipSceneKey = 'cmdk' | 'drag' | 'slash' | 'prototype' | 'sketch' | 'flowchart' | 'brainstorm' | 'explain' | 'timeline' | 'retro';

/** How long each scene plays, ms. */
export const TIP_SCENE_MS: Readonly<Record<TipSceneKey, number>> = {
  cmdk: 3000,
  drag: 3000,
  slash: 2300,
  prototype: 2800,
  sketch: 2900,
  flowchart: 2800,
  brainstorm: 2700,
  explain: 2900,
  timeline: 2700,
  retro: 3000,
};

/** A tip: `{}` in its words marks where its keys go. */
export interface EmptyTip {
  words: string;
  /** Key caps shown at `{}` (e.g. `['⌘', 'K']`). */
  keys?: readonly string[];
  scene?: TipSceneKey;
}

/** What decides the tips. */
export interface EmptyTipOptions {
  /** A touch screen: tap tips, no keyboard ones. */
  touch: boolean;
  /** The agent's display name. */
  name: string;
  /** An Apple platform (⌘ rather than Ctrl). */
  mac: boolean;
  /** `/` opens cursor chat here (single-letter keys on, and a room). */
  slash: boolean;
  /** The agent can make embeds (clickable prototypes). */
  embeds: boolean;
}

/** How tips name the agent: its name, or "the agent" for the generic one. */
export function agentWho(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' || /^agent$/i.test(trimmed) ? uiText('the agent') : trimmed;
}

/** The name of the tool bar's Ask button. */
export function askButtonName(name: string): string {
  return uiFormat`Ask ${name.trim() || 'Agent'}`;
}

/** The ⌘K (Ctrl+K) key caps. */
export function askKeys(mac: boolean): readonly string[] {
  return mac ? ['⌘', 'K'] : ['Ctrl', 'K'];
}

/** The tips that apply now, in a fixed order. */
export function emptyBoardTips(options: EmptyTipOptions): EmptyTip[] {
  const who = agentWho(options.name);
  return [
    ...(options.touch
      ? [{ words: uiFormat`Tap ${askButtonName(options.name)}` }]
      : [
          { words: uiFormat`Press ${'{}'} to ask ${who}`, keys: askKeys(options.mac), scene: 'cmdk' as const },
          { words: uiFormat`Drag across an empty spot to ask ${who}`, scene: 'drag' as const },
          ...(options.slash ? [{ words: uiFormat`Press ${'{}'} to type at your cursor, and @${options.name.trim() || 'Agent'}`, keys: ['/'], scene: 'slash' as const }] : []),
        ]),
    ...(options.embeds ? [{ words: uiFormat`Ask ${who} for a clickable prototype`, scene: 'prototype' as const }] : []),
    { words: uiFormat`Ask ${who} for a sketch`, scene: 'sketch' },
    { words: uiFormat`Ask ${who} to map out a system`, scene: 'flowchart' },
    { words: uiFormat`Ask ${who} to brainstorm ideas`, scene: 'brainstorm' },
    { words: uiFormat`Ask ${who} to explain a topic`, scene: 'explain' },
    { words: uiFormat`Ask ${who} for a project timeline`, scene: 'timeline' },
    { words: uiFormat`Ask ${who} to set up a retro`, scene: 'retro' },
  ];
}

/** The tip `chance` (0 ≤ chance < 1) picks. */
export function pickTip(tips: readonly EmptyTip[], chance: number): EmptyTip | undefined {
  return tips[Math.min(tips.length - 1, Math.max(0, Math.floor(chance * tips.length)))];
}

/** The line screen readers hear about getting started. */
export function startedLine(options: Pick<EmptyTipOptions, 'touch' | 'name' | 'mac'>): string {
  return options.touch ? uiFormat`To get started: tap ${askButtonName(options.name)}.` : uiFormat`To get started: press ${options.mac ? '\u2318K' : 'Ctrl+K'} to ask ${agentWho(options.name)}.`;
}

/** The working line: "The agent is working…" (or the agent's name). */
export function workingLabel(name: string): string {
  const who = agentWho(name);
  return uiFormat`${who.charAt(0).toUpperCase()}${who.slice(1)} is working\u2026`;
}

/** The working line `elapsed` ms into the agent's work on the empty board, and how long until it changes. */
export function waitingLineAt(elapsed: number, name: string): { text: string; forMs: number } {
  if (elapsed < WAITING_LABEL_MS) return { text: workingLabel(name), forMs: WAITING_LABEL_MS - elapsed };
  if (elapsed < WAITING_LATE_MS) return { text: WAITING_USUAL, forMs: WAITING_LATE_MS - elapsed };
  return { text: WAITING_LATE, forMs: Number.POSITIVE_INFINITY };
}
