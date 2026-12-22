import { create } from 'zustand';
import type { Member } from './members.ts';
import type { GroupCorner, Pick, Rect, View } from './picks.ts';

export interface GroupLive {
  /** The picks it carries (the members when it started). */
  of: readonly Pick[];
  /** Those things as they stood when it started: every step is from there. */
  base: readonly Member[];
  by: View;
  copy: boolean;
  /** Arrow keys made it: on the box (`move`) or a corner. It is written once the keys rest. */
  keys?: 'move' | GroupCorner;
}

export interface GroupState {
  /** Two or more things picked together; empty when there is no group. */
  members: readonly Pick[];
  /** The box being swept, in film pixels. */
  sweep: Rect | null;
  /** A move or scale shown before it is written. */
  live: GroupLive | null;
  /** The group's menu, where it opens. */
  menu: { x: number; y: number } | null;
}

export const NO_PICKS: readonly Pick[] = [];

export const useGroup = create<GroupState>()(() => ({ members: NO_PICKS, sweep: null, live: null, menu: null }));
