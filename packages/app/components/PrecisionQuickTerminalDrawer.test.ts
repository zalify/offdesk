// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { matchPrecisionGlobalShortcut } from "./PrecisionDesktopShell.web";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DRAWER_SRC = fs.readFileSync(
  path.resolve(HERE, "./PrecisionQuickTerminalDrawer.web.tsx"),
  "utf8",
);

describe("Quick Shell Terminal drawer & shortcuts", () => {
  it("matches Cmd+J, Ctrl+J (outside terminal), and Ctrl+` (everywhere) to quick-terminal", () => {
    expect(
      matchPrecisionGlobalShortcut({
        key: "j",
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe("quick-terminal");

    expect(
      matchPrecisionGlobalShortcut({
        key: "j",
        metaKey: false,
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe("quick-terminal");

    const fakeTermTarget = {
      classList: { contains: (c: string) => c === "xterm-helper-textarea" },
    } as unknown as EventTarget;

    // Ctrl+J yields inside terminal surfaces; Cmd+J and Ctrl+` still toggle cleanly
    expect(
      matchPrecisionGlobalShortcut({
        key: "j",
        metaKey: false,
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        target: fakeTermTarget,
      }),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut({
        key: "j",
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        target: fakeTermTarget,
      }),
    ).toBe("quick-terminal");
    expect(
      matchPrecisionGlobalShortcut({
        key: "`",
        metaKey: false,
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        target: fakeTermTarget,
      }),
    ).toBe("quick-terminal");
  });

  it("uses only ODK-UI primitives without raw HTML form controls", () => {
    expect(DRAWER_SRC).toContain("precision-quick-terminal-drawer");
    expect(DRAWER_SRC).toContain("PrecisionTerminalSlot");
    expect(DRAWER_SRC).not.toMatch(/<(?:button|input|textarea|select)\b/);
  });
});
