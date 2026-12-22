/** An imported scene keeps its source timeline and its own cached drawing resources. */
let shift = 0;
let group = '';
export function shiftScriptClock(seconds: number, key: string): void {
  shift = seconds;
  group = key;
}
export const scriptOffset = () => shift;
export const scriptGroup = () => group;
