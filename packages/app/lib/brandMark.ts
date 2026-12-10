// Offdesk Precision v3 Brand Mark: Offset O (Direction A).
// Two solid interlocking offset geometric arcs in a 160 × 160 viewBox.
// Upper arc uses ink/foreground (`currentColor`); lower arc uses the active
// brand accent (`var(--color-brand, #4F46E5)`).

export const MARK_VIEWBOX = "0 0 160 160";
export const MARK_UPPER_ARC =
  "M117.5 34.5C105.5 23.5 89.6 17 72 17C38.9 17 12 43.9 12 77C12 94.6 18.5 110.5 29.5 122.5L51.5 100.5C45.9 94.2 42.5 86 42.5 77C42.5 60.7 55.7 47.5 72 47.5C81 47.5 89.2 50.9 95.5 56.5L117.5 34.5Z";
export const MARK_LOWER_ARC =
  "M130.5 37.5L108.5 59.5C114.1 65.8 117.5 74 117.5 83C117.5 99.3 104.3 112.5 88 112.5C79 112.5 70.8 109.1 64.5 103.5L42.5 125.5C54.5 136.5 70.4 143 88 143C121.1 143 148 116.1 148 83C148 65.4 141.5 49.5 130.5 37.5Z";
export const MARK_UPPER_FILL = "currentColor";
export const MARK_LOWER_FILL = "var(--color-brand, #4F46E5)";
export const MARK_DEFAULT_BRAND_HEX = "#4F46E5";

/**
 * Standalone SVG export for the Offset O (Direction A) mark.
 * Defaults to explicit hex `#4F46E5` for the lower arc so exported SVGs
 * render outside CSS custom-property contexts.
 */
export function brandMarkSvg(options?: {
  upperFill?: string;
  lowerFill?: string;
  size?: number;
}): string {
  const upperFill = options?.upperFill ?? MARK_UPPER_FILL;
  const lowerFill = options?.lowerFill ?? MARK_DEFAULT_BRAND_HEX;
  const sizeAttr = options?.size ? ` width="${options.size}" height="${options.size}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg"${sizeAttr} viewBox="${MARK_VIEWBOX}" fill="none"><path d="${MARK_UPPER_ARC}" fill="${upperFill}"/><path d="${MARK_LOWER_ARC}" fill="${lowerFill}"/></svg>`;
}

// Legacy v1 desk-and-terminal mark constants preserved for backward
// compatibility with existing exports and docs/site sync checks.
export const MARK_LEGACY_VIEWBOX = "0 0 40 32";
export const MARK_PLACE = "translate(-10.166 -12.133) scale(0.057)";
export const MARK_TRACED = [
  "translate(513.875 495.125) scale(2.211) translate(-143.79 -105.01)",
  "translate(0 -20) scale(0.3486512205789726)",
  "translate(-218.585787,966.764618) scale(0.1,-0.1)",
] as const;
export const MARK_TILT = "translate(20 -14) rotate(-14 704.79 348.71)";

export const MARK_DESK =
  "M3325 4991 c-437 -12 -944 -40 -1002 -57 -162 -46 -187 -260 -40 -336 43 -22 175 -28 283 -12 l42 6 8 -339 c5 -186 7 -522 4 -748 -3 -225 -5 -514 -5 -641 l0 -231 30 -48 c70 -113 218 -118 301 -10 42 56 47 174 41 1161 l-6 872 97 6 c169 11 595 14 952 5 190 -4 660 -7 1045 -6 792 2 1327 -1 1334 -9 3 -2 6 -429 7 -947 1 -698 4 -957 13 -1000 42 -198 298 -217 360 -26 9 27 9 94 1 270 -5 129 -10 562 -10 962 l0 729 158 -7 c180 -8 219 1 271 61 79 90 58 220 -46 281 -39 23 -61 27 -176 34 -352 23 -3085 45 -3662 30z";
export const MARK_SPEED = [
  "M6563 7695 c-59 -26 -556 -383 -702 -504 -97 -82 -124 -166 -81 -251 28 -56 72 -83 141 -88 74 -5 79 -3 290 155 96 72 251 183 344 248 200 139 211 148 236 197 75 146 -77 309 -228 243z",
  "M6663 6931 c-53 -25 -611 -398 -741 -496 -137 -103 -177 -189 -129 -281 56 -109 177 -124 300 -36 99 71 517 352 654 439 136 88 165 123 171 203 10 139 -127 231 -255 171z",
  "M7114 6396 c-37 -17 -476 -314 -692 -469 -186 -133 -207 -160 -207 -258 0 -102 64 -168 163 -169 63 0 89 14 292 160 102 72 284 199 406 280 233 157 267 186 284 251 38 139 -114 265 -246 205z",
] as const;
export const MARK_WINDOW =
  "M 616.75 269.21 C 604.90 269.71 597.70 279.71 597.70 293.71 L 597.70 388.71 C 598.13 411.71 611.67 428.21 635.38 428.21 L 791.56 428.21 C 804.68 427.71 811.88 417.71 811.88 403.21 L 811.88 294.21 C 811.45 279.71 802.99 269.21 790.29 269.21 Z";
export const MARK_CHEVRON = "M 646.20 321.71 L 675.20 349.21 L 644.70 375.71";
export const MARK_UNDERSCORE = "M 704.20 375.71 C 723.20 377.21 743.20 374.71 763.20 376.21";

/**
 * Stroke weights for a detail level, as brand.mjs sets them: `full` (speed
 * lines and `>_`) at its drawn weight; `medium` (no speed lines, `>` alone)
 * heavier, for small sizes. `outline` thickens the traced fills (0: none).
 */
export function markWeights(detail: "full" | "medium") {
  return detail === "full"
    ? { window: 24.9, prompt: 26, outline: 0 }
    : { window: 33.955, prompt: 35.455, outline: 117.459 };
}
