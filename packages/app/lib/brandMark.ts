// Offdesk Brand Mark — Direction C2 (Off the Desk · Floating O).
// A bold geometric O-ring floating cleanly above a grounded horizontal desk bar
// in a 160 × 160 viewBox. Outer O arc runs clockwise and inner hole runs
// counter-clockwise so the ring renders identically under nonzero and evenodd.

export const MARK_VIEWBOX = "0 0 160 160";
export const MARK_DESK_BAR =
  "M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z";
export const MARK_FLOATING_O =
  "M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z";

export const MARK_BAR_FILL = "#A4A4AE";
export const MARK_RING_FILL = "currentColor";
export const MARK_DEFAULT_BRAND_HEX = "#111318";

/**
 * Standalone SVG export for the Offdesk Floating O (Direction C2) mark.
 */
export function brandMarkSvg(options?: {
  barFill?: string;
  ringFill?: string;
  size?: number;
}): string {
  const barFill = options?.barFill ?? MARK_BAR_FILL;
  const ringFill = options?.ringFill ?? MARK_DEFAULT_BRAND_HEX;
  const sizeAttr = options?.size ? ` width="${options.size}" height="${options.size}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg"${sizeAttr} viewBox="${MARK_VIEWBOX}" fill="none"><path d="${MARK_DESK_BAR}" fill="${barFill}"/><path d="${MARK_FLOATING_O}" fill="${ringFill}" fill-rule="evenodd"/></svg>`;
}
