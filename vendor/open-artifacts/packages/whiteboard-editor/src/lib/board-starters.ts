/**
 * The starters on an empty board: four kinds of board the owner can ask the
 * agent to begin with one press, when, and the sketch each leaves on the
 * canvas while the agent works.
 */

import { uiText } from '../i18n/locale.ts';

export type BoardStarterId = 'diagram' | 'timeline' | 'brainstorm' | 'prototype';

export interface BoardStarter {
  id: BoardStarterId;
  /** The card's name, in the page's language. */
  name: () => string;
  /** The request's label and words, always in English: the agent reads them. */
  label: string;
  request: string;
}

export const BOARD_STARTERS: readonly BoardStarter[] = [
  { id: 'diagram', name: () => uiText('Diagram'), label: 'Diagram', request: 'Make a diagram on this board.' },
  { id: 'timeline', name: () => uiText('Timeline'), label: 'Timeline', request: 'Make a timeline on this board.' },
  { id: 'brainstorm', name: () => uiText('Brainstorm'), label: 'Brainstorm', request: 'Brainstorm on this board.' },
  { id: 'prototype', name: () => uiText('Prototype'), label: 'Prototype', request: 'Make a clickable prototype on this board.' },
];

export const START_HEADING = (): string => uiText('Start your board');
export const START_LINE = (): string => uiText('Pick one to start with the agent.');
export const START_UNSENT = (): string => uiText('Couldn’t reach the agent just now. Try again in a moment.');

/** The starters shown: Prototype makes an embed, so not where embeds are off. */
export function shownStarters(embeds: boolean): readonly BoardStarter[] {
  return embeds ? BOARD_STARTERS : BOARD_STARTERS.filter((starter) => starter.id !== 'prototype');
}

/** What decides whether the starters show. */
export interface StarterChances {
  /** This person owns the board and may edit it. */
  owner: boolean;
  canEdit: boolean;
  /** An agent takes requests now: one is waiting or is woken by them, and it is not at work or waiting on the person. */
  agent: { available: boolean; busy: boolean; wakesIdle?: boolean; waitingForPerson?: boolean };
  /** The open page has nothing on it. */
  blank: boolean;
  /** Someone else is on the board. */
  company: boolean;
  /** A request is already out: the agent holds ground on the board, or the page is in a tool other than Select. */
  occupied: boolean;
}

/**
 * The starters show on an empty page to its owner, alone there, while an agent
 * would take the request now: queued for an agent that is not listening, it
 * would only run when the person next talks to it.
 */
export function startersOffered(chances: StarterChances): boolean {
  const { agent } = chances;
  const reachable = agent.available && !agent.busy && agent.waitingForPerson !== true && agent.wakesIdle !== false;
  return chances.owner && chances.canEdit && reachable && chances.blank && !chances.company && !chances.occupied;
}

/** The narrowest window that shows the cards side by side, and the shortest that shows them at all. */
export const STARTER_WIDE_PX = 552;
export const STARTER_TALL_PX = 620;
/** How long the cards and the sketch take to leave once they go. */
export const STARTER_LEAVE_MS = 500;
/** The sketch's room at the top of the page. */
export const SKETCH_TOP_PX = 64;
export const SKETCH_W = 1000;
export const SKETCH_H = 480;

/** The sketch's width on screen: as wide as the window lets it, with room below for the working line. */
export function sketchWidth(viewW: number, viewH: number): number {
  const tall = Math.min(440, Math.max(120, viewH - SKETCH_TOP_PX - 400));
  return Math.max(0, Math.min(viewW - 48, (tall * SKETCH_W) / SKETCH_H));
}

/** A tone of the board's block colors for one shape of a sketch. */
export type SketchTone = 'gray' | 'yellow' | 'blue' | 'green' | 'purple' | 'pink';

/** One part of a sketch: a box (round corners up to a pill), a diamond, or a dotted connector. */
export type SketchPart =
  | { kind: 'box'; tone: SketchTone; x: number; y: number; w: number; h: number; round: number }
  | { kind: 'diamond'; tone: SketchTone; x: number; y: number; w: number; h: number }
  | { kind: 'line'; points: ReadonlyArray<readonly [number, number]> };

const box = (tone: SketchTone, x: number, y: number, w: number, h: number, round = 12): SketchPart => ({ kind: 'box', tone, x, y, w, h, round });
const line = (...points: Array<readonly [number, number]>): SketchPart => ({ kind: 'line', points });

/** A title bar across the top, the board's heading in each sketch but the prototype's. */
const TITLE = box('gray', 0, 0, 320, 26, 13);

function diagramSketch(): SketchPart[] {
  const y = 150;
  const step = 205;
  const steps: SketchPart[] = [];
  for (let i = 0; i < 5; i++) {
    const x = i * step;
    if (i === 2) steps.push({ kind: 'diamond', tone: 'yellow', x: x - 10, y: y - 25, w: 170, h: 120 });
    else steps.push(box(i === 0 || i === 4 ? 'green' : 'gray', x, y, 150, 70, i === 0 || i === 4 ? 35 : 12));
    if (i < 4) steps.push(line([x + (i === 2 ? 160 : 150), y + 35], [x + step - (i === 1 ? 10 : 0), y + 35]));
  }
  return [
    ...steps,
    line([step * 2 + 75, y + 95], [step * 2 + 75, 330]),
    box('gray', step * 2, 330, 150, 70),
    line([step * 2 + 150, 365], [step * 3, 365]),
    box('gray', step * 3, 330, 150, 70),
  ];
}

function timelineSketch(): SketchPart[] {
  const lanes: Array<[SketchTone, Array<[number, number]>]> = [
    ['blue', [[150, 220], [420, 200]]],
    ['purple', [[260, 190], [480, 260]]],
    ['green', [[330, 200], [600, 250]]],
    ['yellow', [[610, 180], [800, 190]]],
  ];
  const parts: SketchPart[] = [line([140, 100], [1000, 100]), line([880, 100], [880, 450])];
  lanes.forEach(([tone, bars], lane) => {
    const y = 150 + lane * 75;
    parts.push(box('gray', 0, y + 18, 70 + ((lane * 23) % 30), 14, 7));
    for (const [x, w] of bars) parts.push(box(tone, x, y, w, 50));
  });
  return parts;
}

function brainstormSketch(): SketchPart[] {
  const tones: SketchTone[] = ['yellow', 'blue', 'pink', 'green', 'yellow', 'purple', 'green', 'blue', 'yellow'];
  return tones.map((tone, i) => {
    const row = i < 5 ? 0 : 1;
    const col = row === 0 ? i : i - 5;
    const x = row === 0 ? 15 + col * 200 : 115 + col * 210;
    const lift = [12, 44, 0, 32, 8][col % 5]!;
    return box(tone, x, (row === 0 ? 100 : 290) + lift, 130, 130, 2);
  });
}

function prototypeSketch(): SketchPart[] {
  return [
    box('gray', 0, 210, 140, 60),
    line([140, 240], [200, 240]),
    box('gray', 200, 210, 140, 60),
    line([340, 240], [400, 240]),
    box('green', 400, 210, 140, 60),
    box('gray', 700, 0, 250, 450, 30),
    box('blue', 724, 76, 202, 56),
    box('purple', 724, 144, 202, 56),
    box('green', 724, 212, 202, 56),
    box('blue', 724, 376, 202, 50, 25),
  ];
}

/** The sketch a starter leaves on the page while the agent begins. */
export function starterSketch(id: BoardStarterId): SketchPart[] {
  switch (id) {
    case 'diagram':
      return [TITLE, ...diagramSketch()];
    case 'timeline':
      return [TITLE, ...timelineSketch()];
    case 'brainstorm':
      return [TITLE, ...brainstormSketch()];
    case 'prototype':
      return prototypeSketch();
  }
}
