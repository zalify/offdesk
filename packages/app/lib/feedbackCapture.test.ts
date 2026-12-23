import { describe, expect, it } from "vitest";
import { isOutOfView } from "./feedbackCapture";

const box = (left: number, top: number, width: number, height: number) => ({
  left, top, width, height, right: left + width, bottom: top + height,
});

describe("isOutOfView", () => {
  it("is true only when no part of the box is in the view", () => {
    expect(isOutOfView(box(0, -200, 300, 100), 390, 844)).toBe(true);
    expect(isOutOfView(box(0, 844, 300, 100), 390, 844)).toBe(true);
    expect(isOutOfView(box(-300, 0, 300, 100), 390, 844)).toBe(true);
    expect(isOutOfView(box(0, -50, 300, 100), 390, 844)).toBe(false);
    expect(isOutOfView(box(0, -5000, 300, 9000), 390, 844)).toBe(false);
  });

  it("keeps a box without a size: its children may still show", () => {
    expect(isOutOfView(box(0, -200, 300, 0), 390, 844)).toBe(false);
  });
});
