import { describe, expect, it } from "vitest";
import { shouldSeedDialogState } from "./useDialogOpenSeed";

describe("shouldSeedDialogState", () => {
  it("seeds on false -> true open transition", () => {
    expect(shouldSeedDialogState(false, true, null, "agent-1")).toBe(true);
    expect(shouldSeedDialogState(false, true, null, null)).toBe(true);
  });

  it("does NOT re-seed on background poll re-renders while open for the same entity", () => {
    expect(shouldSeedDialogState(true, true, "agent-1", "agent-1")).toBe(false);
    expect(shouldSeedDialogState(true, true, null, null)).toBe(false);
  });

  it("re-seeds when switching to a different entity while open", () => {
    expect(shouldSeedDialogState(true, true, "agent-1", "agent-2")).toBe(true);
  });

  it("does not seed when closed", () => {
    expect(shouldSeedDialogState(false, false, null, "agent-1")).toBe(false);
    expect(shouldSeedDialogState(true, false, "agent-1", "agent-1")).toBe(false);
  });
});
