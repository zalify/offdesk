import { create } from 'zustand';
import { activityTargets, groupTargets, type ActivityTarget } from '../lib/activity.ts';

export const useActivity = create<{ targets: ActivityTarget[] }>()(() => ({ targets: [] }));
let clear: ReturnType<typeof setTimeout> | undefined;
let last = -Infinity;

export function noteAgentEdit(path: string, before: string | undefined, after: string | null): void {
  const changed = activityTargets(path, before, after);
  if (!changed.length) return;
  const now = performance.now();
  const related = now - last < 400 ? useActivity.getState().targets : [];
  last = now;
  useActivity.setState({ targets: groupTargets([...related, ...changed]) });
  clearTimeout(clear);
  clear = setTimeout(() => useActivity.setState({ targets: [] }), 4000);
}
