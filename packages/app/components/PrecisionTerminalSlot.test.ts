// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string) => fs.readFileSync(path.join(DIR, name), "utf8") as string;

describe("PrecisionTerminalSlot (OFF-194)", () => {
  const SLOT = read("PrecisionTerminalSlot.web.tsx");
  const TERMINAL = read("TerminalView.native.tsx");

  it("keeps Fit to Window in a toolbar outside the terminal grid", () => {
    const toolbar = SLOT.indexOf('data-testid="precision-terminal-toolbar"');
    const fit = SLOT.indexOf('data-testid="precision-terminal-fit"');
    const terminal = SLOT.indexOf("<LazyTerminalView");
    expect(toolbar).toBeGreaterThan(-1);
    expect(fit).toBeGreaterThan(toolbar);
    // The button comes before the terminal, not layered over it
    expect(terminal).toBeGreaterThan(fit);
    expect(SLOT).not.toMatch(/absolute[^"]*top-/);
  });

  it("fits through the terminal's own ref, so each terminal fits only itself", () => {
    expect(SLOT).toContain("terminalRef.current?.fitToWindow()");
  });

  it("takes control before fitting, since the Hub drops resizes from non-controllers", () => {
    const control = SLOT.indexOf("await requestControl(machineId, getDeviceId())");
    const fit = SLOT.indexOf("terminalRef.current?.fitToWindow()");
    expect(control).toBeGreaterThan(-1);
    expect(fit).toBeGreaterThan(control);
  });

  it("repaints from a fresh attach when the size already matches", () => {
    const start = TERMINAL.indexOf("fitToWindow: () => {");
    expect(start).toBeGreaterThan(-1);
    const body = TERMINAL.slice(start, start + 600);
    expect(body).toContain("fitToContainer()");
    expect(body).toContain("setSessionGen((v) => v + 1)");
  });
});
