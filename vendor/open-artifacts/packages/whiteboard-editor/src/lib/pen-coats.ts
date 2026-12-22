/**
 * The old colors a pen shows while it takes a new one: whether two inks
 * differ enough to show the change, and the wave the old color drains away
 * along (CSS keyframes, from the tip end down to nothing).
 */

/** How many old colors may show at once. */
export const MAX_INK_COATS = 2;

/** The least change of any channel (0–255) that shows as a new color. */
const SEEN_STEP = 20;

/** An ink's red, green and blue (0–255), or `undefined` for a color written another way. */
export function inkChannels(ink: string): [number, number, number] | undefined {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(ink.trim());
  if (hex) {
    const digits = hex[1]!.length === 3 ? [...hex[1]!].map((d) => d + d) : hex[1]!.match(/../g)!;
    return [parseInt(digits[0]!, 16), parseInt(digits[1]!, 16), parseInt(digits[2]!, 16)];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(ink.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : undefined;
}

/** Whether `a` and `b` look like different colors. */
export function distinctInks(a: string, b: string): boolean {
  const [from, to] = [inkChannels(a), inkChannels(b)];
  if (from === undefined || to === undefined) return a !== b;
  return from.some((channel, at) => Math.abs(channel - to[at]!) > SEEN_STEP);
}

/** Where the old color's lower edge stands at each step, percent of the pen's height. */
export const DRAIN_LEVELS = [84, 66, 47, 29, 13, 1, -8] as const;

/** One step of the drain: the old color shows above a wave edge at `level`%, the wave travelling as it rises. */
export function drainStep(level: number, step: number, steps = DRAIN_LEVELS.length): string {
  const edge = Array.from({ length: 17 }, (_, at) => {
    const across = at / 16;
    const y = level + 1.6 * Math.sin(across * 9 + step * 1.9) + 1.2 * (across - 0.5) * Math.sin(step * 1.4);
    return `${(across * 100).toFixed(1)}% ${y.toFixed(1)}%`;
  });
  return `${((100 * step) / (steps - 1)).toFixed(1)}%{visibility:visible;clip-path:polygon(100% -25%,0% -25%,${edge.join(',')})}`;
}

/** The drain's keyframes, named `name`. */
export function drainKeyframes(name: string): string {
  return `@keyframes ${name}{${DRAIN_LEVELS.map((level, step) => drainStep(level, step)).join('')}}`;
}
