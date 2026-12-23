import { beforeEach, describe, expect, it } from "vitest";
import {
  clearImeCompositionState,
  isActiveImeComposingEvent,
  isImeComposingEvent,
  isPostCompositionTrailingEnter,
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

  it("blocks synchronous WKWebView trailing Enter (< 35ms) but allows fast human Space+Enter (50ms+)", () => {
    markImeCompositionStart();
    expect(
      isActiveImeComposingEvent({
        key: "Enter",
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(true);

    markImeCompositionEnd(1000);
    expect(
      isActiveImeComposingEvent({
        key: "Enter",
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(false);
    // 15ms later: WKWebView fires trailing Enter synchronously right after compositionend
    expect(
      isPostCompositionTrailingEnter(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1015,
      ),
    ).toBe(true);
    expect(
      isImeComposingEvent(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1015,
      ),
    ).toBe(true);
    // 50ms later: fast human Space -> Enter should submit instead of inserting a newline
    expect(
      isPostCompositionTrailingEnter(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1050,
      ),
    ).toBe(false);
    expect(
      isImeComposingEvent(
        { key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } },
        1050,
      ),
    ).toBe(false);
  });

  it("clears stuck active composition state on blur / thread switch", () => {
    markImeCompositionStart();
    expect(
      isActiveImeComposingEvent({
        key: "Enter",
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(true);

    clearImeCompositionState();
    expect(
      isActiveImeComposingEvent({
        key: "Enter",
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(false);
  });
});
