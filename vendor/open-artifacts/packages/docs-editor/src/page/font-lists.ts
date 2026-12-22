/** What the font menu lists for headings and for text, and how its search finds a font. */
import {
  DEVICE_FONT_KEYS,
  DEVICE_FONTS,
  type DeviceFont,
  type DocFont,
  type FontFamilyKind,
  WEB_FONT_CATEGORIES,
  WEB_FONTS,
  type WebFontCategory,
  webFontBySlug,
} from '@openartifactsai/docs-core';

export interface FontChoice {
  font: DocFont;
  name: string;
  /** Other words the search finds it by. */
  keywords: readonly string[];
  /** A font drawn in its own face (device or web font). */
  stack?: string;
  /** Web font category when applicable. */
  category?: WebFontCategory;
}

/** A list longer than this gets a search field. */
export const MAX_UNSEARCHABLE_FONTS = 5;

const KIND_NAMES: Record<FontFamilyKind, string> = { sans: 'Sans', serif: 'Serif', mono: 'Mono' };

export const CATEGORY_LABELS: Record<WebFontCategory, string> = {
  serif: 'Serif',
  sans: 'Sans',
  display: 'Display',
  handwriting: 'Handwriting',
  mono: 'Mono',
};

export const CATEGORY_SEARCH_PLACEHOLDER: Record<WebFontCategory | 'all', string> = {
  all: 'Search fonts',
  serif: 'Search serif',
  sans: 'Search sans',
  display: 'Search display',
  handwriting: 'Search handwriting',
  mono: 'Search mono',
};

/** The names the menu gives the fonts installed on most computers. */
export const MENU_FONT_NAMES: Record<DeviceFont, string> = {
  arial: 'Arial',
  courier: 'Courier New',
  georgia: 'Georgia',
  helvetica: 'Helvetica',
  times: 'Times New Roman',
  verdana: 'Verdana',
};

export const fontName = (font: DocFont): string => {
  if (font in KIND_NAMES) return KIND_NAMES[font as FontFamilyKind];
  if (font in MENU_FONT_NAMES) return MENU_FONT_NAMES[font as DeviceFont];
  return webFontBySlug(font)?.name ?? font;
};

/**
 * Sans and Serif, then the computer's fonts. Mono is listed only when it is the chosen font (`chosen`, as it was when
 * the menu opened, so picking another doesn't move the rows).
 */
export function fontLists(chosen: DocFont): FontChoice[][] {
  const kinds: FontFamilyKind[] = chosen === 'mono' ? ['sans', 'serif', 'mono'] : ['sans', 'serif'];
  return [
    kinds.map(font => ({ font, name: KIND_NAMES[font], keywords: [font] })),
    DEVICE_FONT_KEYS.map(font => ({ font, name: MENU_FONT_NAMES[font], keywords: [], stack: DEVICE_FONTS[font].stack })),
  ];
}

/** Catalogued Google Web Fonts, optionally filtered to one category. */
export function webFontChoices(category?: WebFontCategory | 'all'): FontChoice[] {
  const list = !category || category === 'all' ? WEB_FONTS : WEB_FONTS.filter(item => item.category === category);
  return list.map(item => ({
    font: item.slug,
    name: item.name,
    keywords: item.keywords ?? [item.category],
    stack: item.stack,
    category: item.category,
  }));
}

export { WEB_FONT_CATEGORIES, type WebFontCategory };

export const isSearchable = (lists: readonly (readonly FontChoice[])[]): boolean => lists.flat().length > MAX_UNSEARCHABLE_FONTS;

/** Fonts whose name or keywords contain `query`, those that start with it first. */
export function matchFonts(lists: readonly (readonly FontChoice[])[], query: string): FontChoice[] {
  const asked = query.trim().toLowerCase();
  const terms = (font: FontChoice) => [font.name, ...font.keywords].map(term => term.toLowerCase());
  const rank = (font: FontChoice) => {
    const at = terms(font).findIndex(term => term.startsWith(asked));
    return at === -1 ? 2 : Math.min(at, 1);
  };
  return lists
    .flat()
    .filter(font => terms(font).some(term => term.includes(asked)))
    .sort((a, b) => rank(a) - rank(b));
}
