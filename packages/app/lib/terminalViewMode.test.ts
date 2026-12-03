import { describe, expect, it } from "vitest";
import {
  isChatToggleShortcut,
  loadTerminalViewMode,
  saveTerminalViewMode,
  toggleTerminalViewMode,
  type StorageLike,
} from "./terminalViewMode";

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem(key) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
  };
}

describe("terminalViewMode", () => {
  it("defaults to terminal and persists chat per terminal id", () => {
    const storage = createMemoryStorage();
    expect(loadTerminalViewMode("term-1", storage)).toBe("terminal");

    saveTerminalViewMode("term-1", "chat", storage);
    expect(loadTerminalViewMode("term-1", storage)).toBe("chat");
    expect(loadTerminalViewMode("term-2", storage)).toBe("terminal");

    saveTerminalViewMode("term-1", "terminal", storage);
    expect(loadTerminalViewMode("term-1", storage)).toBe("terminal");
  });

  it("toggles cleanly between terminal and chat", () => {
    expect(toggleTerminalViewMode("terminal")).toBe("chat");
    expect(toggleTerminalViewMode("chat")).toBe("terminal");
  });

  it("matches Cmd+Shift+J and Ctrl+Shift+J shortcuts only", () => {
    expect(
      isChatToggleShortcut({
        key: "J",
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toBe(true);
    expect(
      isChatToggleShortcut({
        key: "j",
        metaKey: false,
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
      }),
    ).toBe(true);
    // Missing shift
    expect(
      isChatToggleShortcut({
        key: "j",
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(false);
    // With alt
    expect(
      isChatToggleShortcut({
        key: "J",
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        altKey: true,
      }),
    ).toBe(false);
    // Different key
    expect(
      isChatToggleShortcut({
        key: "K",
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toBe(false);
  });
});
