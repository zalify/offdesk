import { findCatalogFamily } from './catalog.ts';
import { normalizeFontFamilyKey } from './google.ts';

/** The weight each common weight word in a font file's name stands for. */
const WEIGHT_WORDS: ReadonlyMap<string, number> = new Map(
  (
    [
      [100, 'thin hairline'],
      [200, 'extralight ultralight'],
      [300, 'light'],
      [400, 'regular normal book'],
      [500, 'medium'],
      [600, 'semibold demibold'],
      [700, 'bold'],
      [800, 'extrabold ultrabold'],
      [900, 'black heavy'],
    ] as const
  ).flatMap(([weight, words]) => words.split(' ').map((word): [string, number] => [word, weight])),
);

/** A letter from each script subset a file's name may tell, to check the fetched face holds that subset. */
const SUBSET_LETTERS: Readonly<Record<string, number>> = {
  latin: 0x61,
  'latin-ext': 0x100,
  cyrillic: 0x410,
  'cyrillic-ext': 0x460,
  greek: 0x3ac,
  'greek-ext': 0x1f00,
  vietnamese: 0x1ea0,
  hebrew: 0x5d0,
  arabic: 0x627,
  devanagari: 0x905,
  bengali: 0x985,
  gurmukhi: 0xa05,
  gujarati: 0xa85,
  oriya: 0xb05,
  tamil: 0xb85,
  telugu: 0xc05,
  kannada: 0xc85,
  malayalam: 0xd05,
  sinhala: 0xd85,
  thai: 0xe01,
  lao: 0xe81,
  tibetan: 0xf40,
  myanmar: 0x1000,
  georgian: 0x10d0,
  armenian: 0x531,
  ethiopic: 0x1200,
  khmer: 0x1780,
};

/** The letter checked when a file's name tells no subset. */
export const PLAIN_SUBSET_LETTER = SUBSET_LETTERS.latin as number;

/** A family the catalog spells exactly so. */
const catalogSpelled = (name: string): string | null => (findCatalogFamily(name) === name ? name : null);

const isDigit = (char: string): boolean => char >= '0' && char <= '9';
const isLetter = (char: string): boolean => /^[A-Za-z]$/.test(char);
const allOf = (text: string, test: (char: string) => boolean): boolean => [...text].every(test);

/** A file name cut into its name and extension, `null` without a short extension of letters and digits. */
function nameAndExtension(file: string): { name: string; extension: string } | null {
  const dot = file.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = file.slice(dot + 1);
  if (extension.length === 0 || extension.length > 8 || !allOf(extension, (char) => isDigit(char) || isLetter(char))) return null;
  return { name: file.slice(0, dot), extension };
}

/** The weight a style word tells (`700`, `700i`, `700italic`, `Bold`, `BoldItalic`, `Italic`), and whether it is italic. */
function readStyleWord(word: string): { weight: number | undefined; italic: boolean } | null {
  const lower = word.toLowerCase();
  const digits = lower.slice(0, 3);
  if (digits.length === 3 && allOf(digits, isDigit)) {
    const after = lower.slice(3);
    if (after !== '' && after !== 'i' && after !== 'italic') return null;
    return { weight: Number(digits), italic: after !== '' };
  }
  if (word.length === 0 || word.length > 24 || !allOf(word, isLetter)) return null;
  const italic = lower.endsWith('italic');
  const named = italic ? lower.slice(0, -'italic'.length) : lower;
  return { weight: named === '' ? 400 : WEIGHT_WORDS.get(named), italic };
}

/**
 * The Google Fonts family, weight and style a font file's name tells — `Family-700italic.woff2`, `Family_Bold.ttf`,
 * `Family-Regular-latin.woff2` — when the family is one the catalog spells exactly so; else `null`.
 */
export function guessFontFileFace(file: string): { family: string; weight: number; italic: boolean } | null {
  const cut = nameAndExtension(file);
  if (cut === null) return null;
  const [familyPart = '', styleWord, ...tail] = cut.name.split(/[-_]/);
  if (styleWord === undefined || familyPart.length === 0 || familyPart.length > 64) return null;
  if (!allOf(familyPart, (char) => char === ' ' || isDigit(char) || isLetter(char))) return null;
  if (tail.length > 3 || tail.some((part) => part.length === 0 || part.length > 12 || !allOf(part, isLetter))) return null;
  const style = readStyleWord(styleWord);
  if (style === null) return null;
  const family = catalogSpelled(familyPart);
  const { weight } = style;
  if (family === null || weight === undefined || weight < 100 || weight > 900) return null;
  return { family, weight, italic: style.italic || tail.some((part) => part.toLowerCase() === 'italic') };
}

/** How the film's own faces list a font file: its family, style, the weights it holds, and whether an upright file of
 * the same family covers those weights. */
export interface OwnFontFileFace {
  family: string;
  style: 'normal' | 'italic';
  holds: readonly [number, number];
  hasUpright: boolean;
}

/** The Google Fonts face drawn in place of a font file the film no longer serves. `asUpright`: an italic file's
 * family, fetched upright. */
export interface StandInFontFace {
  family: string;
  weight: number;
  italic: boolean;
  asUpright: boolean;
}

/**
 * The Google Fonts face to draw a font file from when the film's own file can no longer be had: by the face the film's
 * own `fonts` list it under (its family, style and the weights it holds), else by the file's name. None for an italic
 * file the film also has an upright file for: that upright file is slanted instead.
 */
export function standInFontFace(file: string, own?: OwnFontFileFace): StandInFontFace | null {
  if (own === undefined) {
    const guessed = guessFontFileFace(file);
    return guessed === null ? null : { ...guessed, asUpright: false };
  }
  if (own.style === 'italic' && own.hasUpright) return null;
  const family = catalogSpelled(own.family);
  const [low, high] = own.holds;
  const near = Math.min(high, Math.max(low, 400));
  const guessed = family === null ? guessFontFileFace(file) : { family, weight: Math.min(900, Math.max(100, Math.round(near / 100) * 100)) };
  if (guessed === null) return null;
  const italic = own.style === 'italic';
  return { family: guessed.family, weight: guessed.weight, italic, asUpright: italic };
}

/**
 * A letter of the script subset a font file's name tells after its family (`Family-cyrillic-ext.woff2`), latin when
 * it names latin among others; `null` when the name tells none.
 */
export function fontFileSubsetLetter(file: string, family: string): number | null {
  const cut = nameAndExtension(file);
  const parts = (cut?.name ?? file).toLowerCase().split(/[-_]+/);
  const familyKey = normalizeFontFamilyKey(family);
  let end = 0;
  for (let index = 0; index < parts.length; index += 1) {
    if (normalizeFontFamilyKey(parts.slice(0, index + 1).join('')) === familyKey) {
      end = index + 1;
      break;
    }
  }
  const rest = parts.slice(Math.max(1, end));
  const subsets: string[] = [];
  rest.forEach((part, index) => {
    const name = rest[index + 1] === 'ext' ? `${part}-ext` : part;
    if (Object.hasOwn(SUBSET_LETTERS, name)) subsets.push(name);
  });
  if (subsets.length === 0) return null;
  return SUBSET_LETTERS[subsets.includes('latin') ? 'latin' : (subsets[0] as string)] ?? null;
}
