import { describe, expect, it } from "vitest";
import {
  movePullDown,
  PULL_DOWN_MAX_PX,
  PULL_DOWN_TRIGGER_PX,
  pullDownOffset,
  startPullDown,
  type PullDown,
} from "./pullDown";

const pull = (points: [number, number][]): PullDown =>
  points.reduce((at, [x, y]) => movePullDown(at, x, y), startPullDown(200, 300));

describe("pullDown", () => {
  it("moves a little for every step of the finger, ever slower, up to a limit", () => {
    const steps = Array.from({ length: 200 }, (_, i) => pullDownOffset(i * 3));
    expect(steps[0]).toBe(0);
    for (let i = 2; i < steps.length; i += 1) {
      const moved = steps[i]! - steps[i - 1]!;
      expect(moved).toBeGreaterThan(0);
      expect(moved).toBeLessThan(steps[i - 1]! - steps[i - 2]!);
    }
    expect(pullDownOffset(100_000)).toBeLessThanOrEqual(PULL_DOWN_MAX_PX);
    expect(pullDownOffset(Number.NaN)).toBe(0);
  });

  it("starts where it was decided, so the list doesn't jump", () => {
    expect(pull([[200, 302]]).phase).toBe("undecided");
    expect(pull([[200, 318]])).toMatchObject({ phase: "pulling", offset: 0, armed: false });
    expect(pull([[200, 318], [200, 320]]).offset).toBeLessThan(3);
  });

  it("opens only far enough down, and not once it is taken back", () => {
    const far = pull([[200, 310], [200, 520]]);
    expect(far.offset).toBeGreaterThan(PULL_DOWN_TRIGGER_PX);
    expect(far.armed).toBe(true);
    expect(movePullDown(far, 200, 340)).toMatchObject({ phase: "pulling", armed: false });
    expect(movePullDown(far, 200, 250)).toMatchObject({ offset: 0, armed: false });
  });

  it("leaves scrolling up and swiping sideways alone, for the whole gesture", () => {
    expect(pull([[200, 290], [200, 500]]).phase).toBe("given-up");
    expect(pull([[230, 310], [230, 500]]).phase).toBe("given-up");
  });
});
