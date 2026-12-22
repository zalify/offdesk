import type { WaitOnPerson } from '../agent/activity.ts';

export const AGENT_NOT_AT_WORK: WaitOnPerson = {
  now: () => false,
  onChanged: () => () => {},
  msWorked: () => null,
  wasStopped: () => false,
};
export const ACTIVITY_SETTLE_MS = 2000;
