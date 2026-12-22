import { uiText } from '../i18n/labels.ts';
/**
 * What the agent's pointer says while it makes a new film: what it is doing (planning, then making the first scene),
 * then a few tips for the page, one at a time.
 */

export interface FilmPlan {
  /** How many scenes `scenes.json` lists. */
  of: number;
  /** The first scene's name. */
  first: string;
}

export interface WaitingCan {
  edits: boolean;
  mouse: boolean;
}

/** How long the first line shows, then each line after it. */
export const FIRST_LINE_MS = 3000;
export const NEXT_LINE_MS = 5000;
const NAME_MOST = 24;
const NAME_LEAST = 8;

export const PLANNING = uiText('Planning your scenes\u2026');
export const planned = (count: number): string => (count === 1 ? uiText('Planned 1 scene') : uiText('Planned {0} scenes', count));
export const makingScene = (name: string): string => uiText('Making \u201c{0}\u201d\u2026', name);
export const CLICK_TEXT_TIP = uiText('Pause and double-click text to edit it.');
export const DRAG_EDGE_TIP = uiText('Drag a scene\u2019s edge to change its length.');
export const ASK_TIP = uiText('Ask the agent to change anything.');
export const AUTOSAVE_TIP = uiText('Edits save automatically.');
export const working = (agent: string): string => uiText('{0} is working\u2026', agent);

/** A scene name kept apart from the words around it, cut to `most` characters. */
export function isolated(name: string, most: number): string {
  const chars = [...name.replace(/\s+/g, ' ')];
  const kept = chars.length > most ? `${chars.slice(0, most - 1).join('').trimEnd()}…` : chars.join('');
  return `\u2068${kept}\u2069`;
}

/** The making line with the scene's name cut until `fits` says it fits (no shorter than eight characters). */
export function makingLine(name: string, fits: (line: string) => boolean): string {
  let most = NAME_MOST;
  while (most > NAME_LEAST && !fits(makingScene(isolated(name, most)))) most -= 1;
  return makingScene(isolated(name, most));
}

export interface WaitingLines {
  first: string;
  doing: string[];
  tips: string[];
}

export function waitingLines(plan: FilmPlan | null, agent: string, can: WaitingCan, fits: (line: string) => boolean = () => true): WaitingLines {
  const tips = [
    ...(can.edits && can.mouse ? [CLICK_TEXT_TIP] : []),
    ...(can.edits && can.mouse && plan?.of !== 1 ? [DRAG_EDGE_TIP] : []),
    ASK_TIP,
    ...(can.edits ? [AUTOSAVE_TIP] : []),
  ];
  return {
    first: plan === null ? working(agent) : planned(plan.of),
    doing: [plan === null ? PLANNING : makingLine(plan.first, fits)],
    tips: tips.filter(fits),
  };
}

/** Where the pointer's line is: the first line (-1), one of the doing lines, or the latest tip. */
export interface LineStep {
  at: number | 'tip';
  shown: number;
}

/** The step after `step`, or `null` when the line stays: tips come one at a time, each once, and not with less motion. */
export function nextLine(step: LineStep, lines: WaitingLines, still: boolean): LineStep | null {
  const last = lines.doing.length - 1;
  const more = !still && step.shown < lines.tips.length;
  const at = step.at === 'tip' ? 0 : step.at < last ? step.at + 1 : more ? 'tip' : null;
  if (at === null) return null;
  return { at, shown: step.shown + (at === 'tip' ? 1 : 0) };
}

export function lineAt(step: LineStep, lines: WaitingLines): string {
  if (step.at === -1) return lines.first;
  if (step.at === 'tip') return lines.tips[step.shown - 1] ?? lines.doing[0] ?? lines.first;
  return lines.doing[Math.min(step.at, lines.doing.length - 1)] ?? lines.first;
}
