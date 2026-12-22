/** Why a scene or a shared module failed to load, read off what it threw: a kind, a moment and a line, never its words. */

import type { SceneFault, SceneFaultKind, SceneFaultWhen } from '@openartifactsai/motion-core';

/** A scene's or a shared module's frame in a stack, by the label the module runner gives its script. */
const MODULE_FRAME = /module (?:scene-([a-z][a-z0-9-]*)|shared(?:-(\d+)-[^:\s()]*)?)\.js:(\d+)/;
/** The runner puts one line of its own before a module's code. */
const RUNNER_LINES = 1;

function messageOf(error: unknown): string {
  try {
    const text = error instanceof Error ? error.message : String(error ?? '');
    return (text || 'error').slice(0, 300);
  } catch {
    return 'error';
  }
}

const nameOf = (error: unknown): unknown => (typeof error === 'object' && error !== null ? Reflect.get(error, 'name') : undefined);

const hasAny = (text: string, parts: readonly string[]): boolean => parts.some((part) => text.includes(part));
/** Whether `word` stands on its own in `text`, not as part of a longer name. */
const hasWord = (text: string, word: string): boolean => text.split(/[^A-Za-z0-9_]+/).includes(word);

/** `unparsed`: thrown as the file was read, with no line of it running: the file itself does not parse. */
export function faultKind(error: unknown, text: string, unparsed: boolean): SceneFaultKind {
  if (error instanceof SyntaxError) return unparsed ? 'parse' : 'selector';
  if (error instanceof ReferenceError) {
    if (hasAny(text, ['before initiali', 'uninitiali'])) return 'early';
    return hasAny(text, ['not defined', 'find variable', 'undeclared']) ? 'name' : 'other';
  }
  if (error instanceof TypeError) {
    if (hasAny(text, ['not a function', 'not a constructor'])) return 'call';
    if (text.includes('iterable')) return 'loop';
    if (hasAny(text, ['not of type', 'could not be converted', 'non-finite', 'finite floating']) || /Argument [0-9]/.test(text)) return 'argument';
    return hasWord(text, 'null') || hasWord(text, 'undefined') ? 'nothing' : 'other';
  }
  // A selector the page cannot read throws a DOMException named SyntaxError.
  if (nameOf(error) === 'SyntaxError') return 'selector';
  return text.startsWith('init was cut off') ? 'slow' : 'other';
}

/** The module that was running: a scene's file (`n` its place, from 1) or a shared module's (`n` its number). */
export interface RunningModule {
  name: string;
  in: 'scene' | 'shared';
  n?: number;
}

export interface FaultClues {
  /** The line the page's error event gave, for code that does not parse; null when there was none. */
  thrownLine: number | null;
  /** How many lines a module has. */
  lines(name: string): number;
  /** A scene's place in the list, from 1; 0 when it is not listed. */
  sceneNumber(id: string): number;
}

export function sceneFault(error: unknown, when: SceneFaultWhen, own: RunningModule, clues: FaultClues): SceneFault {
  try {
    const text = messageOf(error);
    // Some browsers hand on an error from another origin as these words alone.
    if (text === 'Script error.') return { when };
    const frame = MODULE_FRAME.exec(error instanceof Error ? String(error.stack) : '');
    const kind = faultKind(error, text, when === 'read' && frame === null);
    if (kind === 'parse') {
      const line = (clues.thrownLine ?? 0) - RUNNER_LINES;
      if (line > clues.lines(own.name)) return { kind: 'open' };
      return { kind, in: own.in, ...(own.n === undefined ? {} : { n: own.n }), line };
    }
    if (frame === null) return { kind, when };
    const [, scene, shared, line] = frame;
    const n = scene !== undefined ? clues.sceneNumber(scene) : shared === undefined ? undefined : Number(shared);
    return { kind, when, in: scene === undefined ? 'shared' : 'scene', ...(n === undefined ? {} : { n }), line: Number(line) - RUNNER_LINES };
  } catch {
    return { when };
  }
}
