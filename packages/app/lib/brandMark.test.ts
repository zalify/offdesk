import { describe, expect, it } from "vitest";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types (CI has none, local installs may).
import { readFileSync } from "node:fs";
import {
  MARK_BAR_FILL,
  MARK_DEFAULT_BRAND_HEX,
  MARK_DESK_BAR,
  MARK_FLOATING_O,
  MARK_RING_FILL,
  MARK_VIEWBOX,
  brandMarkSvg,
} from "./brandMark";

const read = (path: string): string =>
  readFileSync(decodeURIComponent(new URL(`../../../${path}`, import.meta.url).pathname), "utf8");

// The app, the site, and the desktop icon generator share the same Direction C2
// Floating O vector paths so nothing drifts out of sync.
describe("Offdesk Direction C2 brand mark (Floating O / Desk)", () => {
  it("exports the 160x160 viewBox, desk bar, and floating O ring", () => {
    expect(MARK_VIEWBOX).toBe("0 0 160 160");
    expect(MARK_DESK_BAR).toBe(
      "M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z",
    );
    expect(MARK_FLOATING_O).toBe(
      "M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z",
    );
    expect(MARK_BAR_FILL).toBe("#A4A4AE");
    expect(MARK_RING_FILL).toBe("currentColor");
    expect(MARK_DEFAULT_BRAND_HEX).toBe("#111318");
  });

  it("matches docs/media/mark.svg and docs/media/favicon.svg", () => {
    for (const file of ["docs/media/mark.svg", "docs/media/favicon.svg"]) {
      const svg = read(file);
      expect(svg).toContain(MARK_DESK_BAR);
      expect(svg).toContain(MARK_FLOATING_O);
    }
  });

  it("matches the inline mark in the site header", () => {
    const header = read("site/src/components/Logo.astro");
    expect(header).toContain(MARK_DESK_BAR);
    expect(header).toContain(MARK_FLOATING_O);
  });

  it("renders a valid standalone SVG with explicit brand hex by default", () => {
    const svg = brandMarkSvg({ size: 32 });
    expect(svg).toContain('viewBox="0 0 160 160"');
    expect(svg).toContain('width="32" height="32"');
    expect(svg).toContain(`d="${MARK_DESK_BAR}" fill="#A4A4AE"`);
    expect(svg).toContain(`d="${MARK_FLOATING_O}" fill="#111318"`);

    const custom = brandMarkSvg({ barFill: "#71717A", ringFill: "#FFFFFF" });
    expect(custom).toContain('fill="#71717A"');
    expect(custom).toContain('fill="#FFFFFF"');
  });
});
