import type { KindOfAColumn, ValueContents } from '@openartifactsai/sheets-core';
import type { ColumnHolds } from '../state/initial-state.ts';
export function isPeopleColumn(column: ColumnHolds): boolean {
  let isPeople = peopleColumnCache.get(column) ?? column.values.some(({ userId }) => userId !== null);
  return (peopleColumnCache.set(column, isPeople), isPeople);
}
export const peopleColumnCache = new WeakMap<ColumnHolds, boolean>();
export const valuesOfUserInColumn = (columnHolds: ColumnHolds, userId: string | null): (ValueContents | null)[] =>
  userId === null || columnHolds.areMoreValuesLeftOut
    ? []
    : columnHolds.values.filter((held) => held.userId === userId).map(({ value }) => value);
export const measureOfColumn = ({ kind }: { kind: KindOfAColumn }): 'numbers' | 'days' | null =>
  kind === 'number' || kind === 'currency' || kind === 'percent' ? 'numbers' : kind === 'date' ? 'days' : null;
