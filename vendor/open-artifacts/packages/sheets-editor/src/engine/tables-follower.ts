/** Reads the tables of the sheets in view again as they change, more slowly when a read takes long. */

import type { TableOfASheet } from '@openartifactsai/sheets-core';

const TABLES_ASSUMED_KEPT = 1000;
const TABLES_OTHERS_KEPT = 1000;
const TABLES_READ_SLOWDOWN_FREE_MS = 16;
const TABLES_READ_MAX_KEEP_UP_MS = 5000;
const TABLES_READ_SLOW_MS = 100;

const keepUpDelayMs = (tookMs: number): number => Math.min(20 * Math.max(0, tookMs - TABLES_READ_SLOWDOWN_FREE_MS), 1000);
const restDelayMs = (tookMs: number): number => (tookMs < TABLES_READ_SLOW_MS ? 0 : Math.min(20 * tookMs, 60000));

/** The tables of a sheet, at most so many found by assumption and so many otherwise. */
export function limitTablesTold<T extends { basis: { kind: string } }>(tables: readonly T[]): T[] {
  const left = { assumed: TABLES_ASSUMED_KEPT, others: TABLES_OTHERS_KEPT };
  return tables.filter(({ basis }) => (left[basis.kind === 'assumed' ? 'assumed' : 'others'] -= 1) >= 0);
}

export interface TablesFollowerOptions {
  sheetAsItStands(sheetId: string): object | null;
  areFormulasLeft(): boolean;
  read(sheetId: string): TableOfASheet[] | null;
  tell(sheetId: string, tables: TableOfASheet[]): void;
  nowMs(): number;
  afterMs(ms: number, then: () => void): void;
}

/** Follows the tables of the sheets in view, and reads those of other sheets at once when asked. */
export interface TablesFollower {
  follow(sheetIds: readonly string[]): void;
  keepUp(): void;
  /** Reads the tables of these sheets now, those not read since they last changed. */
  readNow(sheetIds: readonly string[]): void;
}

export function createTablesFollower(options: TablesFollowerOptions): TablesFollower {
  let followed: readonly string[] = [];
  const reads = new Map<string, { sheet: WeakRef<object>; tookMs: number; endedAtMs: number; isToBeTriedAgain: boolean }>();
  /** Each followed sheet changed since its last read: when this state of it was first seen, and since when it is unread. */
  const unread = new Map<string, { sheet: object; seenAtMs: number; sinceMs: number }>();
  let dueAtMs: number | null = null;
  function keepUp(): void {
    for (const sheetId of followed) keepUpWith(sheetId);
  }
  function keepUpWith(sheetId: string): void {
    const sheet = options.sheetAsItStands(sheetId);
    if (sheet === null || options.areFormulasLeft()) return;
    const last = reads.get(sheetId);
    if (last?.sheet.deref() === sheet && !last.isToBeTriedAgain) return;
    const nowMs = options.nowMs();
    const before = unread.get(sheetId);
    const seenAtMs = before?.sheet === sheet ? before.seenAtMs : nowMs;
    const sinceMs = before?.sinceMs ?? nowMs;
    unread.set(sheetId, { sheet, seenAtMs, sinceMs });
    const readAtMs =
      last === undefined
        ? nowMs
        : Math.max(Math.min(seenAtMs + keepUpDelayMs(last.tookMs), sinceMs + TABLES_READ_MAX_KEEP_UP_MS), last.endedAtMs + restDelayMs(last.tookMs));
    if (readAtMs <= nowMs) {
      const tables = options.read(sheetId);
      const endedAtMs = options.nowMs();
      const isToBeTriedAgain = tables === null && last?.isToBeTriedAgain !== true;
      reads.set(sheetId, { sheet: new WeakRef(sheet), tookMs: endedAtMs - nowMs, endedAtMs, isToBeTriedAgain });
      unread.delete(sheetId);
      if (isToBeTriedAgain) return keepUpWith(sheetId);
      return options.tell(sheetId, limitTablesTold(tables ?? []));
    }
    if (readAtMs >= (dueAtMs ?? Infinity)) return;
    dueAtMs = readAtMs;
    options.afterMs(readAtMs - nowMs, () => {
      if (dueAtMs !== readAtMs) return;
      dueAtMs = null;
      keepUp();
    });
  }
  return {
    follow(sheetIds) {
      followed = sheetIds;
      for (const sheetId of unread.keys()) if (!sheetIds.includes(sheetId)) unread.delete(sheetId);
      keepUp();
    },
    keepUp,
    readNow(sheetIds) {
      if (options.areFormulasLeft()) return;
      for (const sheetId of sheetIds) {
        const sheet = options.sheetAsItStands(sheetId);
        const last = reads.get(sheetId);
        if (sheet === null || (last?.sheet.deref() === sheet && !last.isToBeTriedAgain)) continue;
        const tables = options.read(sheetId);
        if (tables === null) continue;
        const { tookMs, endedAtMs } = last ?? { tookMs: 0, endedAtMs: 0 };
        reads.set(sheetId, { sheet: new WeakRef(sheet), tookMs, endedAtMs, isToBeTriedAgain: false });
        unread.delete(sheetId);
        options.tell(sheetId, limitTablesTold(tables));
      }
    },
  };
}
