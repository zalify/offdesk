import { describe, expect, it } from "vitest";
import { contrastRatio, THEMES } from "./themes";
import {
  clearTerminalContrastCache,
  ensureTerminalContrast,
  parseCssColorRgb,
} from "./terminalContrast";

const LIGHT_TERMINAL_THEMES = [
  "sepia",
  "sage",
  "linen",
  "latte",
  "solarized",
  "mist",
  "dawn",
] as const;

// Exact low-contrast dark-mode colors observed from TUI output in light themes:
// sky blue, bright yellow, canary yellow, dim gray, muted gray, light gray.
const SCREENSHOT_DARK_MODE_COLORS = [
  "#60a5fa",
  "#eab308",
  "#facc15",
  "#737477",
  "#b4b4b4",
  "#d4d4d8",
] as const;

describe("ensureTerminalContrast", () => {
  it("parses #rgb, #rrggbb, and rgb() inputs", () => {
    expect(parseCssColorRgb("#abc")).toEqual([170, 187, 204]);
    expect(parseCssColorRgb("#60a5fa")).toEqual([96, 165, 250]);
    expect(parseCssColorRgb("rgb(234, 179, 8)")).toEqual([234, 179, 8]);
    expect(parseCssColorRgb("rgba(115, 116, 119, 0.8)")).toEqual([115, 116, 119]);
    expect(parseCssColorRgb("not-a-color")).toBeNull();
  });

  it("leaves colors unchanged when minRatio <= 1 or already meeting target", () => {
    expect(ensureTerminalContrast("#60a5fa", "#f4ead3", 1)).toBe("#60a5fa");
    expect(ensureTerminalContrast("#3a2f22", "#f4ead3", 6)).toBe("#3a2f22");
  });

  it("lifts every screenshot dark-mode color to >= 6:1 on all 7 light terminal themes", () => {
    clearTerminalContrastCache();
    for (const id of LIGHT_TERMINAL_THEMES) {
      const bg = THEMES[id].terminal.background;
      for (const fg of SCREENSHOT_DARK_MODE_COLORS) {
        const lifted = ensureTerminalContrast(fg, bg, 6);
        expect(contrastRatio(lifted, bg), `${fg} on ${id} (${bg}) -> ${lifted}`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it("preserves chromatic hue when darkening sky-blue and yellow on light backgrounds", () => {
    const blue = parseCssColorRgb(ensureTerminalContrast("#60a5fa", "#f4ead3", 6))!;
    // Blue channel remains dominant over red/green.
    expect(blue[2]).toBeGreaterThan(blue[1]);
    expect(blue[1]).toBeGreaterThan(blue[0]);

    const yellow = parseCssColorRgb(ensureTerminalContrast("#eab308", "#f4ead3", 6))!;
    // Warm ochre/amber keeps red > green > blue.
    expect(yellow[0]).toBeGreaterThan(yellow[1]);
    expect(yellow[1]).toBeGreaterThan(yellow[2]);
  });

  it("lifts dark text on dark colored status-bar cells inside a light theme", () => {
    // e.g. default light-theme dark ink (#3a2f22) painted on a dark status bar (#1f2937).
    const lifted = ensureTerminalContrast("#3a2f22", "#1f2937", 6);
    expect(contrastRatio(lifted, "#1f2937")).toBeGreaterThanOrEqual(6);
  });

  it("handles rgb() foreground/background strings and returns identical cached results", () => {
    const a = ensureTerminalContrast("rgb(96, 165, 250)", "rgb(244, 234, 211)", 6);
    const b = ensureTerminalContrast("rgb(96, 165, 250)", "rgb(244, 234, 211)", 6);
    expect(a).toBe(b);
    expect(contrastRatio(a, "#f4ead3")).toBeGreaterThanOrEqual(6);
  });
});
