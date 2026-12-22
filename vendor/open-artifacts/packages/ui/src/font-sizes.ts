/** The font sizes offered beside a size field, in px. */
export const COMMON_FONT_SIZES: readonly number[] = [
  // Body sizes in steps of 2, then heading sizes in growing steps, then display sizes.
  ...range(10, 20, 2),
  ...range(24, 32, 4),
  ...range(40, 48, 8),
  64,
  72,
  96,
  ...range(120, 200, 40),
];

/** From `from` to `to` (both included) in steps of `step`. */
function range(from: number, to: number, step: number): number[] {
  return Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);
}

/** The common sizes and the current one, within the field's bounds, smallest first. */
export function fontSizeChoices(current: number | undefined, min = 1, max = Number.POSITIVE_INFINITY): number[] {
  const all = new Set(COMMON_FONT_SIZES);
  if (current !== undefined && Number.isFinite(current)) all.add(current);
  return [...all].filter((size) => size >= min && size <= max).sort((a, b) => a - b);
}
