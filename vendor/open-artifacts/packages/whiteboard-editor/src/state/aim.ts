/**
 * The aim in progress (see `lib/aim.ts` and `services/aim.ts`): what is
 * being placed, connected, re-attached, bent or gathered, and which item the
 * keyboard is on while it lasts.
 */

import type { ArrowBends, ArrowElement, BoardElement, Box, ElementId } from '@openartifactsai/whiteboard-core';
import { create } from 'zustand';
import type { AimDrop, ArrowEndName, CarryHow } from '../lib/aim.ts';
import type { Point } from '../lib/camera.ts';
import type { ToolName } from '../lib/tools.ts';
import type { MoveState } from '../tools/select.ts';

/** A selection being carried to a new place ("Move…"). */
export interface AimCarry {
  /** The move under way: what moves and where it started. */
  move: MoveState;
  /** The moving items' box before the move. */
  box: Box;
  /** The board's items before the move. */
  before: readonly BoardElement[];
  /** Where the selection is held, as an offset from its box's top left. */
  grab: Point;
  /** The offset applied so far. */
  offset: Point;
  /** The item it was last taken to, and how it sits there (`carried`: moved on with the keys since). */
  by?: { id: ElementId; how: CarryHow | 'carried' };
}

/** A leg of an elbow arrow being moved ("Bend arrow…"). */
export interface AimBend {
  /** The arrow as it was shown (going round what is in its way, when it does). */
  arrow: ArrowElement;
  /** The arrow as stored, when that differs from how it was shown. */
  stored?: ArrowElement;
  /** The leg being moved. */
  leg: number;
  /** Where the leg is aimed. */
  at: Point;
  /** The bends the arrow takes there (`null`: back to its automatic route). */
  bends?: ArrowBends | null;
  /** Whether it has moved yet. */
  moved: boolean;
}

/** The aim in progress. */
export interface AimState {
  /** The item the aim started from (the arrow whose end or leg moves, the item a connection starts at). */
  origin: ElementId;
  /** The arrow end being moved; none when connecting. */
  end?: ArrowEndName;
  /** Where the arrow end or new arrow points. */
  drop?: AimDrop;
  /** A carried selection. */
  carry?: AimCarry;
  /** A bent arrow. */
  bend?: AimBend;
  /** Gathering a selection: the item last pointed at. */
  gather?: { on?: ElementId };
  /** The item the keyboard is on. */
  at?: ElementId;
  /** Where the pointer is on the board, while it leads. */
  pointer?: Point;
  /** Started from the keyboard. */
  keyboard: boolean;
  /** The tool the aim runs with: picking another ends it. */
  tool: ToolName;
}

/** What an aim is doing. */
export type AimKind = 'gather' | 'carry' | 'bend' | 'end' | 'connect';

/** What `aim` is doing. */
export function aimKind(aim: AimState): AimKind {
  if (aim.gather) return 'gather';
  if (aim.carry) return 'carry';
  if (aim.bend) return 'bend';
  return aim.end !== undefined ? 'end' : 'connect';
}

export const useAim = create<{ aim: AimState | null; set(aim: AimState | null): void }>()((set) => ({
  aim: null,
  set: (aim) => set({ aim }),
}));
