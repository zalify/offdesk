import type { ClockFrame, EditFrame, Json, SheetFrame } from '@openartifactsai/runtime/sheet-api';
import type { PersonEditing } from '@openartifactsai/sheets-core';
import type { ClockReading } from '@openartifactsai/sheets-core/clock';
import { isRecord, isUint32 } from './json.ts';
import { madeAtUnixSeconds, type SheetState } from './sheet-state.ts';

export type { ClockReading };

/** An edit as the engine hears it streamed (`receiveStreamedEdit`), and what the page shows of who made it. */
export interface StreamedEdit {
  revision: number;
  applied: { node: string; v: number; base: number; ops: Json[] };
  isOfLayoutAlone: boolean;
  isByAgent: boolean;
  madeUnder: string | null;
}

/** A workbook made in the last three minutes (its first sheet is shown as the agent's work as it opens). */
export function isSheetJustMade(state: SheetState, clock: ClockReading | null, elapsedMs: number, nowUnixMilliseconds: number): boolean {
  const madeAt = madeAtUnixSeconds(state);
  if (madeAt === null) return false;
  const ageSeconds = (clock === null ? nowUnixMilliseconds : clock.unixMilliseconds + Math.max(0, elapsedMs)) / 1000 - madeAt;
  const earliestAge = clock === null ? -JUST_MADE_WINDOW_SECONDS : 0;
  return ageSeconds >= earliestAge && ageSeconds < JUST_MADE_WINDOW_SECONDS;
}

/** The time a frame tells (a clock frame, or the snapshot a stream starts with), or null. */
export function timeToldBy(frame: SheetFrame): ClockReading | null {
  if (frame.phase === 'clock') return readClock(frame);
  return frame.phase === 'snapshot' && isRecord(frame.clock) ? readClock(frame.clock) : null;
}

function readClock({ unixMilliseconds, utcOffsetInMinutes, timeZone }: Omit<ClockFrame, 'phase'>): ClockReading | null {
  if (!(Number.isSafeInteger(unixMilliseconds) && Number.isSafeInteger(utcOffsetInMinutes) && (timeZone === null || typeof timeZone === 'string')))
    return null;
  return { unixMilliseconds, utcOffsetInMinutes, timeZone };
}

export function readStreamedEdit(frame: EditFrame, nodeId: string): StreamedEdit | null {
  if (!isUint32(frame.revision) || !isUint32(frame.v) || !Array.isArray(frame.ops)) return null;
  const { ops, actor } = frame;
  return {
    revision: frame.revision,
    applied: { node: nodeId, v: frame.v, base: frame.base, ops },
    isOfLayoutAlone: ops.length > 0 && ops.every((op) => isRecord(op) && LAYOUT_OP_KINDS.has(op.kind)),
    isByAgent: actor?.isAgent === true,
    madeUnder: typeof actor?.personId === 'string' ? actor.personId : null,
  };
}

/** Who makes the page's edits, as the engine is told (`receivePerson`): protections are held against them. */
export type Person = PersonEditing;

/** Who the person on this page is: the owner, a user with an id, or nobody named. */
export function personOfViewer(viewer: string | null, isOwner: boolean): Person {
  if (isOwner) return { kind: 'owner' };
  return viewer !== null && USER_ID_PATTERN.test(viewer) ? { kind: 'user', userId: viewer } : { kind: 'unnamed' };
}

export const JUST_MADE_WINDOW_SECONDS = 180;

export const USER_ID_PATTERN = /^u_\w{22}$/;

export const LAYOUT_OP_KINDS: ReadonlySet<unknown> = new Set(['setColumnWidths', 'setRowHeights', 'setSheetSettings']);
