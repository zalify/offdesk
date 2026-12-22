/** Count draws in the last second, and keep the longest gap of the last camera gesture until the next one. */
export class CanvasFrames {
  private times: number[] = [];
  private previous: number | undefined;
  private gap = 0;

  draw(now: number, moving: boolean): void {
    this.times.push(now);
    if (moving) {
      this.gap = this.previous === undefined ? 0 : Math.max(this.gap, now - this.previous);
      this.previous = now;
    }
  }

  settle(): void {
    this.previous = undefined;
  }

  sample(now: number) {
    while (this.times.length && this.times[0]! <= now - 1000) this.times.shift();
    return { fps: this.times.length, gap: Math.round(this.gap) };
  }
}
