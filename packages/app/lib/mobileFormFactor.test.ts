import { describe, expect, it } from "vitest";
import { resolveMobileFormFactor } from "./mobileFormFactor";

describe("resolveMobileFormFactor", () => {
  it("classifies phone widths (< 680px)", () => {
    expect(resolveMobileFormFactor(320, 640)).toBe("phone");
    expect(resolveMobileFormFactor(390, 844)).toBe("phone");
    expect(resolveMobileFormFactor(679, 900)).toBe("phone");
  });

  it("classifies unfolded foldable / tablet widths (680px–1024px)", () => {
    expect(resolveMobileFormFactor(680, 844)).toBe("foldable");
    expect(resolveMobileFormFactor(800, 720)).toBe("foldable");
    expect(resolveMobileFormFactor(1024, 900)).toBe("foldable");
  });

  it("classifies desktop widths (> 1024px)", () => {
    expect(resolveMobileFormFactor(1025, 900)).toBe("desktop");
    expect(resolveMobileFormFactor(1440, 900)).toBe("desktop");
  });

  it("falls back to phone on invalid widths", () => {
    expect(resolveMobileFormFactor(0, 800)).toBe("phone");
    expect(resolveMobileFormFactor(-100, 800)).toBe("phone");
    expect(resolveMobileFormFactor(Number.NaN, 800)).toBe("phone");
  });
});
