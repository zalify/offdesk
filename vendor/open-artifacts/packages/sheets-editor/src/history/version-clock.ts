/** A clock for "how long ago" words, read at most a minute stale and shared by everything that shows such words. */
export function updateVersionClock(): void {
  lastVersionClockTime = Date.now();
}
export function readVersionClock(): number {
  if (lastVersionClockTime === 0 || Math.abs(Date.now() - lastVersionClockTime) >= 30000) updateVersionClock();
  return lastVersionClockTime;
}
export function noVersionClockTime(): null {
  return null;
}
export function subscribeVersionClock(onTick: () => void): () => void {
  versionClockListeners.add(onTick);
  if (versionClockListeners.size === 1)
    versionClockTimer = setInterval(() => {
      updateVersionClock();
      for (let listener of versionClockListeners) listener();
    }, VERSION_CLOCK_INTERVAL_MS);
  return () => {
    versionClockListeners.delete(onTick);
    if (versionClockListeners.size === 0 && versionClockTimer !== undefined) {
      clearInterval(versionClockTimer);
      versionClockTimer = undefined;
    }
  };
}
const versionClockListeners = new Set<() => void>();
let versionClockTimer: ReturnType<typeof setInterval> | undefined = undefined;
let lastVersionClockTime = 0;
export const VERSION_CLOCK_INTERVAL_MS = 60000;
