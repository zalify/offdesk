export const isNonNullObject = (value: unknown): value is Record<PropertyKey, unknown> => typeof value === 'object' && value !== null;
/** The item at an index that may be missing: `undefined` for `null`, as for an index past the end. */
export const itemAt = <Item>(items: readonly Item[], index: number | null): Item | undefined => (index === null ? undefined : items[index]);
