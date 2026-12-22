/**
 * Which refused rows a right-click menu leaves out instead of showing them
 * greyed with the reason. A row that can never run in the situation (editing
 * on a read-only board, moving a locked item) only adds noise; a row refused
 * for a reason the person can act on (Select all on an empty board, Group
 * with nothing to group) stays, so they learn why.
 */

/** What decides which refused rows a menu leaves out. */
export interface LeftOutFacts {
  /** Every selected item is locked. */
  readonly locked: boolean;
  /** The board can't be edited here. */
  readonly readOnly: boolean;
  /** A drawing layer or screen part is picked, rather than the whole item. */
  readonly partPicked: boolean;
  /** Grouping is refused because it would nest groups too deep (that reason stays readable). */
  readonly groupTooDeep: boolean;
}

/** Copy and clipboard rows, and the gentle tidying ones: gone whenever they can't run. */
const QUIET_WHEN_REFUSED = ['cut', 'copy', 'duplicate', 'copy-element-link', 'ungroup', 'tidy', 'heat-cols', 'heat-rows'] as const;

/** Rows that move, turn or reshape items. */
const SHAPING = ['move', 'move-start', 'move-end', 'bend', 'curve', 'turn', 'size-turn', 'resize'] as const;

/** Rows that change the stacking or grouping of items. */
const ARRANGING = ['front', 'back', 'group', 'ungroup', 'tidy'] as const;

/** Rows of a table cell's rows and columns. */
const TABLE_ROWS = ['row-above', 'row-below', 'row-delete', 'col-left', 'col-right', 'col-delete', 'heat-cols', 'heat-rows', 'heat-cols-off', 'heat-rows-off', 'move-up', 'move-down', 'move-left', 'move-right', 'header'] as const;

/** What a locked selection can't do. */
const LOCKED_OUT = [...SHAPING, ...ARRANGING, 'cut', 'delete', 'rename', 'alt'] as const;

/** What can't be done on a read-only board. */
const READ_ONLY_OUT = [...SHAPING, ...ARRANGING, ...TABLE_ROWS, 'connect', 'cut', 'paste', 'duplicate', 'delete', 'rename', 'alt', 'lock', 'add-note'] as const;

/** What a picked layer or part can't do on its own. */
const PART_OUT = ['cut', 'copy', 'duplicate', 'group', 'ungroup', 'tidy', 'turn', 'size-turn', 'resize', 'connect', 'more', 'alt'] as const;

/** The ids of refused rows to leave out of the menu. */
export function rowsLeftOut(refusals: Readonly<Partial<Record<string, string>>>, facts: LeftOutFacts): ReadonlySet<string> {
  const out = new Set<string>();
  const leaveOut = (ids: readonly string[]): void => {
    for (const id of ids) if (refusals[id] !== undefined) out.add(id);
  };
  leaveOut(QUIET_WHEN_REFUSED);
  if (!facts.groupTooDeep) leaveOut(['group']);
  if (facts.locked) leaveOut(LOCKED_OUT);
  if (facts.readOnly) leaveOut(READ_ONLY_OUT);
  if (facts.partPicked) leaveOut(PART_OUT);
  // Neither way to restack: both go.
  if (refusals.front !== undefined && refusals.back !== undefined) leaveOut(['front', 'back']);
  return out;
}
