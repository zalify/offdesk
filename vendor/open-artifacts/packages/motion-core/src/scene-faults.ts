/**
 * Why a scene failed to load: a kind, a moment and a place in the code, never the error's own words. The Continue
 * request names it so the agent need not find the error again, and a film's code can throw any text.
 */

import { MAX_SCENES } from './limits.ts';

export const SCENE_FAULT_KINDS = {
  parse: 'the file does not parse',
  open: 'the file ends with a bracket, a quote, or a backtick left open',
  name: 'a name is not defined',
  early: 'a name was used before its declaration ran',
  nothing: 'a property of null or undefined was read or set',
  call: 'something that is not a function was called',
  argument: 'the browser was handed a value that it cannot use',
  loop: 'something that cannot be looped over',
  selector: 'a selector or other text is not valid',
  slow: 'it took too long',
  unnamed: 'the file does not call kit.scene with its own id and a render',
  other: 'another error',
} as const;
export type SceneFaultKind = keyof typeof SCENE_FAULT_KINDS;

export const SCENE_FAULT_WHENS = {
  read: 'as the file was read',
  init: 'in init',
  render: 'in the first render',
  later: 'in a timer, a listener, or a promise',
} as const;
export type SceneFaultWhen = keyof typeof SCENE_FAULT_WHENS;

export interface SceneFault {
  kind?: SceneFaultKind;
  when?: SceneFaultWhen;
  /** Whose file the line is in: a scene's (`n` its place, from 1) or a shared module's (`n` its number, none for shared.js). */
  in?: 'scene' | 'shared';
  n?: number;
  /** From 1. */
  line?: number;
}

/** A shared module that failed as it was read, before the scene did: often the scene's fault too. */
export interface SharedFault {
  n?: number;
  why: SceneFault;
}

const isCount = (value: unknown, least: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= least && value < 100_000;
const isKey = <K extends string>(record: Readonly<Record<K, string>>, key: unknown): key is K => typeof key === 'string' && Object.hasOwn(record, key);
const field = (value: object, key: string): unknown => (Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined);

/** A fault as read off the stage: fields that do not make sense are dropped, a place without a line with them. */
export function parseSceneFault(value: unknown): SceneFault {
  if (typeof value !== 'object' || value === null) return {};
  const kind = field(value, 'kind');
  const when = field(value, 'when');
  const where = field(value, 'in');
  const n = field(value, 'n');
  const line = field(value, 'line');
  const fault: SceneFault = {};
  if (isKey(SCENE_FAULT_KINDS, kind)) fault.kind = kind;
  if (isKey(SCENE_FAULT_WHENS, when)) fault.when = when;
  if (!isCount(line, 1)) return fault;
  if (where === 'scene' && isCount(n, 1) && n <= MAX_SCENES) return { ...fault, in: 'scene', n, line };
  if (where === 'shared' && n === undefined) return { ...fault, in: 'shared', line };
  if (where === 'shared' && isCount(n, 0)) return { ...fault, in: 'shared', n, line };
  return fault;
}

export function parseSharedFault(value: unknown): SharedFault | null {
  if (typeof value !== 'object' || value === null) return null;
  const n = field(value, 'n');
  const why = parseSceneFault(field(value, 'why'));
  if (n === undefined) return { why };
  return isCount(n, 0) ? { n, why } : null;
}

const sharedFile = (n: number | undefined): string => (n === undefined ? 'shared.js' : `shared-${n}-….js`);

/** " failed to load: <what>, <when>, at line <n> of <file>." `ownFile`: the line is in the file of what is named. */
export function sceneFaultWords(fault: SceneFault | undefined, ownFile: boolean): string {
  const where =
    fault?.line === undefined
      ? null
      : `at line ${fault.line} of ${ownFile ? 'its file' : fault.in === 'scene' ? `scene ${fault.n}’s file` : sharedFile(fault.n)}`;
  const said = [fault?.kind === undefined ? null : SCENE_FAULT_KINDS[fault.kind], fault?.when === undefined ? null : SCENE_FAULT_WHENS[fault.when], where].filter(
    (part): part is string => part !== null,
  );
  return ` failed to load${fault?.kind === undefined ? '' : ':'}${said.length === 0 ? '' : ` ${said.join(', ')}`}.`;
}

export const CONTINUE_FAULT_NOTE = 'That is how it stood when Continue was pressed. If the code no longer has the fault, change nothing.';
const MOST_FAULT_LINES = 8;

export interface FaultedScene {
  why?: SceneFault;
  first?: SharedFault;
}

/**
 * What the Continue request adds about the failed scenes at `positions` (from 1, in `scenes`): the shared module
 * that failed first, then the scenes, those that failed the same way on one line, then a note that the code may
 * have moved on since. Each sentence starts with a space; '' when no scene failed.
 */
export function sceneFaultsText(scenes: readonly (FaultedScene | undefined)[], positions: readonly number[]): string {
  const first = positions.map((position) => scenes[position - 1]?.first).find((each) => each !== undefined);
  const groups = new Map<string, { words: string; at: number[] }>();
  for (const position of positions) {
    const why = scenes[position - 1]?.why;
    const own = why?.in === 'scene' && why.n === position;
    const words = sceneFaultWords(why, own);
    const key = `${own ? position : ''}|${words}`;
    const group = groups.get(key) ?? { words, at: [] };
    group.at.push(position);
    groups.set(key, group);
  }
  const lines = [...groups.values()].slice(0, MOST_FAULT_LINES).map((group) => `${group.at.length === 1 ? 'Scene' : 'Scenes'} ${group.at.join(', ')}${group.words}`);
  const shared = first === undefined ? [] : [sharedFile(first.n) + sceneFaultWords(first.why, first.why.in === 'shared' && first.why.n === first.n)];
  return [...shared, ...lines, ...(positions.length === 0 ? [] : [CONTINUE_FAULT_NOTE])].map((line) => ` ${line}`).join('');
}

/** A scene as the stage reports it: its id and state, and for one that failed, why. */
export interface ReportedScene extends FaultedScene {
  id: string;
  state: string;
}

/**
 * The faults text for a Continue that names scenes `left` (from 1, among those played, as the working bar counts
 * them). A scene's file named in a fault is renumbered the same way; one not played loses its line.
 */
export function continueFaultsText(reports: readonly ReportedScene[] | null, played: ReadonlySet<string> | null, left: readonly number[]): string {
  if (reports === null) return '';
  const shown = reports.filter((report) => played === null || played.has(report.id));
  const counted = shown.length > 0 ? shown : reports;
  const renumbered = (why: SceneFault | undefined): SceneFault | undefined => {
    if (why?.in !== 'scene' || why.n === undefined) return why;
    const at = counted.findIndex((report) => report.id === reports[why.n! - 1]?.id) + 1;
    if (at > 0) return { ...why, n: at };
    return { ...(why.kind === undefined ? {} : { kind: why.kind }), ...(why.when === undefined ? {} : { when: why.when }) };
  };
  const scenes = counted.map((report): FaultedScene => {
    const why = renumbered(report.why === undefined ? undefined : parseSceneFault(report.why));
    const first = report.first === undefined ? null : parseSharedFault(report.first);
    return { ...(why === undefined ? {} : { why }), ...(first === null ? {} : { first }) };
  });
  return sceneFaultsText(scenes, left.filter((position) => counted[position - 1]?.state === 'failed'));
}
