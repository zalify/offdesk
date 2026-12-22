import { describe, expect, it } from "vitest";
import { KEYBOARD_MIN_INSET, softKeyboardOpen } from "./usePhoneKeyboardOpen";

const base = { native: null, editableFocused: false, layoutHeight: 844, viewportHeight: 844 };

describe("softKeyboardOpen (OFF-196)", () => {
  it("trusts the iOS app's keyboard event once it has sent one", () => {
    expect(softKeyboardOpen({ ...base, native: true })).toBe(true);
    expect(
      softKeyboardOpen({ ...base, native: false, editableFocused: true, viewportHeight: 400 }),
    ).toBe(false);
  });

  it("in Safari needs a focused field and a viewport shrunk by a keyboard", () => {
    expect(softKeyboardOpen({ ...base, editableFocused: true, viewportHeight: 500 })).toBe(true);
    // Focused, but no keyboard (hardware keyboard, or still animating)
    expect(softKeyboardOpen({ ...base, editableFocused: true })).toBe(false);
    // The URL bar collapsing is not a keyboard
    expect(
      softKeyboardOpen({
        ...base,
        editableFocused: true,
        viewportHeight: base.layoutHeight - KEYBOARD_MIN_INSET + 40,
      }),
    ).toBe(false);
    // Viewport shrunk (pinch zoom) without a focused field
    expect(softKeyboardOpen({ ...base, viewportHeight: 400 })).toBe(false);
  });
});
