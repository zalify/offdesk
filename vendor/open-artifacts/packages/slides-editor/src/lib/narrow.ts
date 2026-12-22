/** How the editor fits a narrow window: whether the slide rail has room beside the stage. */

/** From this window width on the slide rail shows beside the stage, px. */
export const RAIL_MIN_WIDTH = 1024;

/** Keep at least 440px for editing next to the inspector. On a phone it opens below the slide. */
export const PANEL_MIN_WIDTH = 744;

/** How far under {@link RAIL_MIN_WIDTH} the window must fall before the rail hides, px (so a window near the line doesn't flicker). */
export const RAIL_HYSTERESIS = 16;

/**
 * Whether the rail has room at this window width. Between the two lines
 * the previous answer holds (and, with none yet, there's no room).
 */
export function railFits(previous: boolean | null, width: number): boolean {
  if (width >= RAIL_MIN_WIDTH) return true;
  if (width <= RAIL_MIN_WIDTH - RAIL_HYSTERESIS) return false;
  return previous ?? false;
}
