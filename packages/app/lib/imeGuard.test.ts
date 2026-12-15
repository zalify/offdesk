import { beforeEach, describe, expect, it } from "vitest";
import {
  isImeComposingEvent,
  markImeCompositionEnd,
  markImeCompositionStart,
  resetImeGuardForTests,
} from "./imeGuard";

describe("imeGuard", () => {
  beforeEach(() => {
    resetImeGuardForTests();
  });

  it("returns false for a normal Enter keydown", () => {
    expect(
      isImeComposingEvent({
        key: "Enter",
        keyCode: 13,
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(false);
  });

  it("blocks when nativeEvent.isComposing, keyCode 229, or Process key is set", () => {
    expect(
      isImeComposingEvent({
        key: "Enter",
        nativeEvent: { isComposing: true, keyCode: 13 },
      }),
    ).toBe(true);
    expect(
      isImeComposingEvent({
        key: "Enter",
        keyCode: 229,
        nativeEvent: { isComposing: false, keyCode: 229 },
      }),
    ).toBe(true);
    expect(
      isImeComposingEvent({
        key: "Process",
        nativeEvent: { isComposing: false },
      }),
    ).toBe(true);
  });

  it("blocks Enter during composition and within 120ms after compositionend (macOS WKWebView)", () => {
    markImeCompositionStart();
    expect(
      isImeComposingEvent(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1000,
      ),
    ).toBe(true);

    markImeCompositionEnd(1000);
    // 20ms later: WKWebView fires Enter right after compositionend
    expect(
      isImeComposingEvent(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1020,
      ),
    ).toBe(true);
    // 150ms later: genuine user Enter to submit
    expect(
      isImeComposingEvent(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1150,
      ),
    ).toBe(false);
  });
});
