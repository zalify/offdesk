/**
 * Making videos over the upload limit small enough to store, in a worker:
 * the plan for each try, the queue and its store. The notice that shows the
 * queue is `VideoShrinkNotice` in the React entry.
 */

export * from './plan.ts';
export * from './queue.ts';
export type { ShrinkAnswer, ShrinkJob, ShrinkSound } from './protocol.ts';
