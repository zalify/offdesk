/** Swatches named by how their color looks ("Blue", "Light gray", "Blue 2"), with the code beside the name. */

import { colorLook, formatHex, lookName, toRgba, type ColorLookName } from '@openartifactsai/ui/color';
import { uiText } from '../i18n/labels.ts';

const NAMES: Readonly<Record<ColorLookName, string>> = {
  White: uiText('White'),
  'Off-white': uiText('Off-white'),
  'Light gray': uiText('Light gray'),
  Gray: uiText('Gray'),
  'Dark gray': uiText('Dark gray'),
  Charcoal: uiText('Charcoal'),
  Black: uiText('Black'),
  Brown: uiText('Brown'),
  Beige: uiText('Beige'),
  Red: uiText('Red'),
  'Light red': uiText('Light pink'),
  'Dark red': uiText('Dark red'),
  Orange: uiText('Orange'),
  'Light orange': uiText('Light orange'),
  'Dark orange': uiText('Dark orange'),
  Yellow: uiText('Yellow'),
  'Light yellow': uiText('Light yellow'),
  'Dark yellow': uiText('Dark yellow'),
  Green: uiText('Green'),
  'Light green': uiText('Light green'),
  'Dark green': uiText('Dark green'),
  Teal: uiText('Teal'),
  'Light teal': uiText('Light teal'),
  'Dark teal': uiText('Dark teal'),
  Blue: uiText('Blue'),
  'Light blue': uiText('Light blue'),
  'Dark blue': uiText('Dark blue'),
  Purple: uiText('Purple'),
  'Light purple': uiText('Light purple'),
  'Dark purple': uiText('Dark purple'),
  Pink: uiText('Pink'),
  'Light pink': uiText('Light pink'),
  'Dark pink': uiText('Dark pink'),
};

/** What a color is called ("Blue", "Blue 50%"), or undefined when it isn't one color. */
export function colorDescription(css: string): string | undefined {
  const seen = colorLook(css);
  if (seen === null) return undefined;
  const name = NAMES[lookName(seen.look)];
  return seen.alpha < 0.995 ? uiText('{0} {1}%', name, Math.round(seen.alpha * 100)) : name;
}

/** Names for a list of colors; a name already used (or in `taken`) gets a number: "Blue", "Blue 2". */
export function colorDescriptions(colors: readonly string[], taken: readonly string[] = []): (string | undefined)[] {
  const counts = new Map<string, number>(taken.map((name) => [name, 1]));
  return colors.map((color) => {
    const name = colorDescription(color);
    if (name === undefined) return undefined;
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    return count === 1 ? name : uiText('{0} {1}', name, count);
  });
}

/** A swatch's tooltip and accessible name: how it looks and its code. */
export function colorWithCode(color: string, code: string): string {
  return uiText('{0}, {1}', color, code);
}

/** A color's code as a swatch shows it: upper-case hex when it is one color. */
export function swatchCode(css: string): string {
  const rgba = toRgba(css.trim());
  return rgba ? formatHex(rgba, { upper: true }) : css.trim();
}

/** Swatch names for colors that have no name of their own. */
export function lookSwatchNames(colors: readonly string[], taken: readonly string[] = []): string[] {
  const looks = colorDescriptions(colors, taken);
  return colors.map((color, at) => {
    const look = looks[at];
    return look === undefined ? swatchCode(color) : colorWithCode(look, swatchCode(color));
  });
}
