/**
 * The cursors of the annotation tools that are not the browser's own. Pure strings for CSS `cursor`.
 */

/** Lucide's pencil, filled near-black with a white edge so it shows on dark and light content. */
const PENCIL =
  "<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'>" +
  "<path d='M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' fill='%231f1e1d' stroke='%23fff' stroke-width='1.6' stroke-linejoin='round' paint-order='stroke'/>" +
  "<path d='m15 5 4 4' stroke='%23fff' stroke-width='1.4' stroke-linecap='round'/>" +
  '</svg>';

/** The pen's cursor: a 24 × 24 pencil whose nib (2, 22) is the point drawn at; a crosshair where SVG cursors fail. */
export const PEN_CURSOR = `url("data:image/svg+xml,${PENCIL}") 2 22, crosshair`;
