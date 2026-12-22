/** Layout of the upstream TabsLeftList. Measure the editor column after any open side panels. */
export const TAB_MIN = 144;
const MIN_LANE = 176;
const STEP = 8;
const GUTTER = 24 + 48;
const PAGE = 672;
const RIGHT = 52;
const BREAKPOINT = MIN_LANE + GUTTER + PAGE + RIGHT;
const snapDown = (value: number) => Math.floor(value / STEP) * STEP;

/** Keep the current layout through small resizes near the breakpoint, including the scrollbar coming and going. */
export function tabsHaveRoom(width: number, height: number, before: boolean | null, commentIcons: boolean): boolean {
  const threshold = BREAKPOINT + (commentIcons ? 36 : 0) + (before === null ? 0 : before ? -20 : 20);
  return width >= threshold && height >= 184;
}

/** Grow the list into spare margin. A manually widened list must leave at least 480px for the page at 100%. */
export function tabsWidths(width: number, wide: boolean, zoom: number | 'fit', commentIcons: boolean) {
  const column = Math.min(Math.floor(width / 16) * 16, wide ? 1700 : 1600);
  const scale = zoom === 'fit' ? 1 : zoom / 100;
  const lane = (column - (commentIcons ? 36 : 0) - PAGE * scale) / 2;
  const auto = wide || zoom === 'fit' ? MIN_LANE : Math.max(MIN_LANE, Math.min(320, snapDown(lane - GUTTER - 48)));
  const cap = snapDown(column - 18 - RIGHT - (commentIcons ? 36 : 0) - 480 * scale - GUTTER);
  return { auto, max: Math.max(MIN_LANE, Math.min(400, cap)) };
}
