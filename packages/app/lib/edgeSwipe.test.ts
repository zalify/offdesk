import { describe, expect, it } from "vitest";
import { moveEdgeSwipe, startEdgeSwipe } from "./edgeSwipe";

const swipe = (points: [x: number, y: number, at: number][]) => {
  const [first, ...rest] = points;
  const start = startEdgeSwipe(...first!);
  return start && rest.reduce((s, p) => moveEdgeSwipe(s, ...p), start);
};

describe("edge swipe", () => {
  it("only starts at the left edge", () => {
    expect(startEdgeSwipe(60, 300, 0)).toBeNull();
    expect(startEdgeSwipe(8, 300, 0)).not.toBeNull();
  });

  it("goes back once far enough in, and not when it is taken back", () => {
    expect(swipe([[5, 300, 0], [40, 304, 200], [90, 310, 400]])).toMatchObject({ phase: "swiping", dx: 85, armed: true });
    expect(swipe([[5, 300, 0], [90, 304, 300], [20, 306, 700]])).toMatchObject({ phase: "swiping", armed: false });
  });

  it("goes back on a quick flick", () => {
    expect(swipe([[5, 300, 0], [40, 302, 50]])?.armed).toBe(true);
    expect(swipe([[5, 300, 0], [40, 302, 400]])?.armed).toBe(false);
  });

  it("leaves scrolling and taps alone, for the rest of the touch", () => {
    expect(swipe([[5, 300, 0], [8, 303, 40]])?.phase).toBe("undecided");
    expect(swipe([[5, 300, 0], [12, 330, 40], [120, 340, 90]])).toMatchObject({ phase: "given-up", armed: false });
  });
});
