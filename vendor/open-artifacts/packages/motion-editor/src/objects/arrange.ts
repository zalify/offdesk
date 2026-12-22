/**
 * Arranging what is laid on the picture and the titles on the timeline's rows, the top row in front: a laid thing
 * goes in front of or behind everything; otherwise a thing moves a row at a time (Bring forward, Send backward, to
 * the very top or bottom), and up or down a row onto one it fits on.
 */

import { laidAtEdge, setLaidLayer, titleStackId, type LaidRecord } from '@openartifactsai/motion-core';

export type ArrangeCommand = 'front' | 'back' | 'forward' | 'backward' | 'up' | 'down';
export type StackEdge = 'front' | 'back';

/** Moving a thing through the rows as they are now: `joins` lets it share a row it fits on. */
export interface RowMoves {
  moved(record: LaidRecord, key: string, step: number, joins: boolean): LaidRecord;
  canMove(key: string, step: number, joins: boolean): boolean;
}

export interface Arranged {
  kind: 'laid' | 'title';
  id: string;
}

const STEPS: Record<ArrangeCommand, number> = { front: -Infinity, forward: -1, up: -1, down: 1, backward: 1, back: Infinity };

/** A thing's key in the stack. */
export const stackKey = (thing: Arranged): string => (thing.kind === 'laid' ? thing.id : titleStackId(thing.id));

const toLayer = (thing: Arranged, command: ArrangeCommand): command is StackEdge => thing.kind === 'laid' && (command === 'front' || command === 'back');
const joins = (command: ArrangeCommand): boolean => command === 'up' || command === 'down';

/** The record with the thing arranged; as it was when it is where `command` takes it already. */
export function arranged(record: LaidRecord, thing: Arranged, command: ArrangeCommand, rows: RowMoves, titleIds: readonly string[]): LaidRecord {
  if (toLayer(thing, command)) return laidAtEdge(record, thing.id, command, titleIds) ? record : setLaidLayer(record, thing.id, command);
  return rows.moved(record, stackKey(thing), STEPS[command], joins(command));
}

/** The end the thing is at already, when `command` can take it no further. */
export function arrangeEdge(record: LaidRecord, thing: Arranged, command: ArrangeCommand, rows: RowMoves, titleIds: readonly string[]): StackEdge | null {
  const up = STEPS[command] < 0;
  const there = toLayer(thing, command) ? laidAtEdge(record, thing.id, command, titleIds) : !rows.canMove(stackKey(thing), up ? -1 : 1, true);
  return there ? (up ? 'front' : 'back') : null;
}
