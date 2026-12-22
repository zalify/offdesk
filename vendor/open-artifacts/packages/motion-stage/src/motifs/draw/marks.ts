/** The small badges that land on a drawn thing as it turns (`mark`) or sit on it before (`was`), drawn on 24 by 24. */

const disc = (color: string): string => `<circle cx="12" cy="12" r="11.5" style="fill:${color}"/>`;
const stroke = (d: string, width = 2.4): string =>
  `<path d="${d}" style="fill:none;stroke:#fff;stroke-width:${width};stroke-linecap:round;stroke-linejoin:round"/>`;
const solid = (d: string): string => `<path d="${d}" style="fill:#fff"/>`;

export const MARKS: Record<string, () => string> = {
  check: () => disc('#16803C') + stroke('M7 12.4l3.4 3.4L17 8.8'),
  clock: () => disc('#B9600E') + stroke('M12 6.6V12l3.4 2.2') + `<circle cx="12" cy="12" r="7.6" style="fill:none;stroke:#fff;stroke-width:1.6;opacity:.6"/>`,
  alert: () => disc('#C2410C') + stroke('M12 6.4v7') + `<circle cx="12" cy="17.2" r="1.5" style="fill:#fff"/>`,
  cross: () => disc('#55524E') + stroke('M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6'),
  plus: () => disc('#1F4FCF') + stroke('M12 7v10M7 12h10'),
  heart: () => disc('#D02670') + solid('M12 17.6l-4.9-4.7a3 3 0 0 1 4.3-4.2l.6.6.6-.6a3 3 0 0 1 4.3 4.2z'),
  star: () => disc('#D69A00') + solid('M12 6.2l1.7 3.6 3.9.5-2.9 2.7.8 3.9L12 15l-3.5 1.9.8-3.9-2.9-2.7 3.9-.5z'),
  moon: () => disc('#3B3F8C') + solid('M14.6 6.8a5.6 5.6 0 1 0 2.9 9.4 6.2 6.2 0 0 1-2.9-9.4z'),
  up: () => disc('#16803C') + stroke('M12 17V7.4M8 11.2l4-4 4 4'),
  down: () => disc('#C0262D') + stroke('M12 7v9.6M8 12.8l4 4 4-4'),
};

export const MARK_NAMES = Object.keys(MARKS);

/** A mark as a badge at the thing's top right; `cls` is `flip` (it lands as the thing turns) or `was` (it goes). */
export function badge(name: string | null, cls: 'flip' | 'was'): string {
  const make = name === null ? undefined : MARKS[name];
  if (!make) return '';
  return (
    `<g class="${cls}" style="transform-box:fill-box;transform-origin:50% 50%">` +
    `<circle cx="196" cy="47" r="35" style="fill:#000;opacity:.16"/><circle cx="196" cy="43" r="35" style="fill:#fff"/>` +
    `<g transform="translate(167 14) scale(2.42)">${make()}</g></g>`
  );
}
