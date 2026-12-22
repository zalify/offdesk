import type { PageEvent } from '../state/event-reducer.ts';
export function stepsToUndoAfter(count: number, event: PageEvent): number {
  if (event.kind === 'editAnswered') return event.outcome.kind === 'editQueued' ? 0 : count;
  if (event.kind === 'takeBackAnswered') return event.outcome.kind === 'made' ? 0 : count;
  if (event.kind === 'editsDropped') return event.ofPageBefore ? count : 0;
  if (event.kind !== 'undoOrRedoAnswered') return count;
  let { direction, outcome } = event;
  if (outcome.kind === 'made') return direction === 'undo' ? count + 1 : Math.max(0, count - 1);
  if (direction === 'undo' || outcome.kind === 'refused') return count;
  if (outcome.kind === 'nothingLeft' && event.ofSitting !== undefined) return count;
  return outcome.kind === 'nothingLeft' ? 0 : Math.max(0, count - 1);
}
