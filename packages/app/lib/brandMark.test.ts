import { describe, expect, it } from "vitest";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types (CI has none, local installs may).
import { readFileSync } from "node:fs";
import {
  MARK_CHEVRON,
  MARK_DEFAULT_BRAND_HEX,
  MARK_DESK,
  MARK_LOWER_ARC,
  MARK_LOWER_FILL,
  MARK_PLACE,
  MARK_SPEED,
  MARK_TILT,
  MARK_TRACED,
  MARK_UNDERSCORE,
  MARK_UPPER_ARC,
  MARK_UPPER_FILL,
  MARK_VIEWBOX,
  MARK_WINDOW,
  brandMarkSvg,
  markWeights,
} from "./brandMark";

const read = (path: string): string =>
  readFileSync(decodeURIComponent(new URL(`../../../${path}`, import.meta.url).pathname), "utf8");

// The app and the site draw the mark inline (it takes the theme's colours),
// so nothing regenerates them with the brand files: these keep them the same
// drawing as the one brand.mjs writes.
describe("the inline mark", () => {
  it("matches docs/media/mark.svg", () => {
    const svg = read("docs/media/mark.svg");
    for (const part of [MARK_PLACE, ...MARK_TRACED, MARK_TILT, MARK_DESK, ...MARK_SPEED, MARK_WINDOW]) {
      expect(svg).toContain(part);
    }
    expect(svg).toContain(`${MARK_CHEVRON} ${MARK_UNDERSCORE}`);
    expect(svg).toContain(`stroke-width="${markWeights("full").window}"`);
    expect(svg).toContain(`stroke-width="${markWeights("full").prompt}"`);
  });

  it("draws the small sizes as the favicon does", () => {
    const svg = read("docs/media/favicon.svg");
    const { window, prompt, outline } = markWeights("medium");
    expect(svg).toContain(`stroke-width="${outline}"`);
    expect(svg).toContain(`stroke-width="${window}"`);
    expect(svg).toContain(`stroke-width="${prompt}"`);
    expect(svg).not.toContain(MARK_SPEED[0]);
  });

  it("is the one in the site header", () => {
    const header = read("site/src/layouts/Site.astro");
    for (const part of [MARK_PLACE, MARK_DESK, MARK_WINDOW, MARK_CHEVRON]) {
      expect(header).toContain(part);
    }
  });
});

describe("Offset O brand mark (Direction A)", () => {
  it("exports the 160x160 viewBox and two interlocking offset arcs", () => {
    expect(MARK_VIEWBOX).toBe("0 0 160 160");
    expect(MARK_UPPER_ARC).toBe(
      "M117.5 34.5C105.5 23.5 89.6 17 72 17C38.9 17 12 43.9 12 77C12 94.6 18.5 110.5 29.5 122.5L51.5 100.5C45.9 94.2 42.5 86 42.5 77C42.5 60.7 55.7 47.5 72 47.5C81 47.5 89.2 50.9 95.5 56.5L117.5 34.5Z",
    );
    expect(MARK_LOWER_ARC).toBe(
      "M130.5 37.5L108.5 59.5C114.1 65.8 117.5 74 117.5 83C117.5 99.3 104.3 112.5 88 112.5C79 112.5 70.8 109.1 64.5 103.5L42.5 125.5C54.5 136.5 70.4 143 88 143C121.1 143 148 116.1 148 83C148 65.4 141.5 49.5 130.5 37.5Z",
    );
    expect(MARK_UPPER_FILL).toBe("currentColor");
    expect(MARK_LOWER_FILL).toBe("var(--color-brand, #111318)");
    expect(MARK_DEFAULT_BRAND_HEX).toBe("#111318");
  });

  it("renders a valid standalone SVG with explicit brand hex by default", () => {
    const svg = brandMarkSvg({ size: 32 });
    expect(svg).toContain('viewBox="0 0 160 160"');
    expect(svg).toContain('width="32" height="32"');
    expect(svg).toContain(`d="${MARK_UPPER_ARC}" fill="currentColor"`);
    expect(svg).toContain(`d="${MARK_LOWER_ARC}" fill="#111318"`);

    const custom = brandMarkSvg({ upperFill: "#111318", lowerFill: "#0D9488" });
    expect(custom).toContain('fill="#111318"');
    expect(custom).toContain('fill="#0D9488"');
  });
});
