/** Messages between the page and the video shrink worker. Each worker does one job and answers once (after progress). */

import type { ShrinkPlan, ShrinkProbe } from './plan.ts';

/** `longest`: report the picture size the clip shows longest rather than its header's. */
export type ShrinkJob = { kind: 'probe'; file: Blob; longest?: boolean } | { kind: 'encode'; file: Blob; plan: ShrinkPlan; baseline: boolean };

/** Whether the sound came along: the source had none, it was kept, or it had to go. */
export type ShrinkSound = 'none' | 'kept' | 'dropped';

export type ShrinkAnswer =
  | { kind: 'progress'; value: number }
  | { kind: 'probed'; probe: ShrinkProbe }
  | { kind: 'encoded'; bytes: ArrayBuffer; type: string; sound: ShrinkSound; baseline: boolean }
  | { kind: 'failed'; message: string };
