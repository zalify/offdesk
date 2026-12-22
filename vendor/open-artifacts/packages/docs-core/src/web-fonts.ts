/**
 * Curated web font catalog for Docs, grouped by five typographic categories (serif, sans, display, handwriting, mono).
 * Loaded on demand from Google Fonts CSS2 when a document selects a web font.
 */
import type { FontFamilyKind } from './styles.ts';

export type WebFontCategory = 'serif' | 'sans' | 'display' | 'handwriting' | 'mono';

export const WEB_FONT_CATEGORIES: readonly WebFontCategory[] = ['serif', 'sans', 'display', 'handwriting', 'mono'];

export interface WebFontEntry {
  readonly slug: string;
  readonly name: string;
  readonly category: WebFontCategory;
  /** Broad fallback family used when web fonts are unavailable (e.g. offline print or Word export). */
  readonly family: FontFamilyKind;
  /** CSS font-family stack with quotes and fallback. */
  readonly stack: string;
  /** Weights requested from Google Fonts. */
  readonly weights: readonly number[];
  /** Optional italic support flag. */
  readonly italic?: boolean;
  /** Search keywords beyond the display name. */
  readonly keywords?: readonly string[];
}

function entry(
  slug: string,
  name: string,
  category: WebFontCategory,
  family: FontFamilyKind,
  weights: readonly number[] = [400, 500, 600, 700],
  italic = true,
  keywords: readonly string[] = [],
): WebFontEntry {
  const generic = family === 'mono' ? 'monospace' : family === 'serif' ? 'Georgia, serif' : 'system-ui, sans-serif';
  return {
    slug,
    name,
    category,
    family,
    stack: `'${name}', ${generic}`,
    weights,
    italic,
    keywords: [category, ...keywords],
  };
}

export const WEB_FONTS: readonly WebFontEntry[] = [
  // Serif
  entry('newsreader', 'Newsreader', 'serif', 'serif', [400, 500, 600, 700], true, ['editorial', 'book']),
  entry('source-serif-4', 'Source Serif 4', 'serif', 'serif', [400, 600, 700], true, ['editorial', 'reading']),
  entry('lora', 'Lora', 'serif', 'serif', [400, 500, 600, 700], true, ['warm', 'book']),
  entry('merriweather', 'Merriweather', 'serif', 'serif', [400, 700], true, ['reading']),
  entry('playfair-display', 'Playfair Display', 'serif', 'serif', [400, 600, 700], true, ['editorial', 'classic']),
  entry('eb-garamond', 'EB Garamond', 'serif', 'serif', [400, 500, 600, 700], true, ['academic', 'classic']),
  entry('crimson-pro', 'Crimson Pro', 'serif', 'serif', [400, 500, 600, 700], true, ['academic', 'book']),
  entry('libre-baskerville', 'Libre Baskerville', 'serif', 'serif', [400, 700], true, ['classic']),
  entry('pt-serif', 'PT Serif', 'serif', 'serif', [400, 700], true),
  entry('spectral', 'Spectral', 'serif', 'serif', [400, 500, 600, 700], true),
  entry('bitter', 'Bitter', 'serif', 'serif', [400, 500, 600, 700], true, ['slab']),

  // Sans
  entry('inter', 'Inter', 'sans', 'sans', [400, 500, 600, 700], false, ['modern', 'ui']),
  entry('dm-sans', 'DM Sans', 'sans', 'sans', [400, 500, 600, 700], true, ['modern', 'geometric']),
  entry('plus-jakarta-sans', 'Plus Jakarta Sans', 'sans', 'sans', [400, 500, 600, 700], true, ['soft', 'modern']),
  entry('ibm-plex-sans', 'IBM Plex Sans', 'sans', 'sans', [400, 500, 600, 700], true, ['technical', 'business']),
  entry('source-sans-3', 'Source Sans 3', 'sans', 'sans', [400, 500, 600, 700], true, ['business', 'clean']),
  entry('work-sans', 'Work Sans', 'sans', 'sans', [400, 500, 600, 700], true, ['clean']),
  entry('lato', 'Lato', 'sans', 'sans', [400, 700], true, ['friendly']),
  entry('open-sans', 'Open Sans', 'sans', 'sans', [400, 500, 600, 700], true, ['clean']),
  entry('roboto', 'Roboto', 'sans', 'sans', [400, 500, 700], true),
  entry('manrope', 'Manrope', 'sans', 'sans', [400, 500, 600, 700], false, ['geometric']),
  entry('nunito', 'Nunito', 'sans', 'sans', [400, 500, 600, 700], true, ['rounded', 'soft']),
  entry('outfit', 'Outfit', 'sans', 'sans', [400, 500, 600, 700], false, ['geometric']),
  entry('montserrat', 'Montserrat', 'sans', 'sans', [400, 500, 600, 700], true, ['bold']),

  // Display
  entry('fraunces', 'Fraunces', 'display', 'serif', [400, 600, 700], true, ['editorial', 'expressive']),
  entry('space-grotesk', 'Space Grotesk', 'display', 'sans', [400, 500, 600, 700], false, ['bold', 'tech']),
  entry('syne', 'Syne', 'display', 'sans', [400, 600, 700], false, ['bold', 'poster']),
  entry('oswald', 'Oswald', 'display', 'sans', [400, 500, 600, 700], false, ['condensed', 'headline']),
  entry('abril-fatface', 'Abril Fatface', 'display', 'serif', [400], false, ['headline']),
  entry('cinzel', 'Cinzel', 'display', 'serif', [400, 600, 700], false, ['classic', 'caps']),

  // Handwriting
  entry('caveat', 'Caveat', 'handwriting', 'sans', [400, 500, 600, 700], false, ['script', 'note']),
  entry('kalam', 'Kalam', 'handwriting', 'sans', [400, 700], false, ['note']),
  entry('dancing-script', 'Dancing Script', 'handwriting', 'serif', [400, 600, 700], false, ['script']),
  entry('patrick-hand', 'Patrick Hand', 'handwriting', 'sans', [400], false, ['note']),

  // Mono
  entry('jetbrains-mono', 'JetBrains Mono', 'mono', 'mono', [400, 500, 600, 700], true, ['code', 'technical']),
  entry('ibm-plex-mono', 'IBM Plex Mono', 'mono', 'mono', [400, 500, 600, 700], true, ['code', 'technical']),
  entry('fira-code', 'Fira Code', 'mono', 'mono', [400, 500, 600, 700], false, ['code']),
  entry('source-code-pro', 'Source Code Pro', 'mono', 'mono', [400, 500, 600, 700], true, ['code']),
  entry('space-mono', 'Space Mono', 'mono', 'mono', [400, 700], true, ['code']),
  entry('inconsolata', 'Inconsolata', 'mono', 'mono', [400, 600, 700], false, ['code']),
] as const;

export const WEB_FONT_MAP: ReadonlyMap<string, WebFontEntry> = new Map(WEB_FONTS.map(item => [item.slug, item]));

export const WEB_FONT_SLUGS: readonly string[] = WEB_FONTS.map(item => item.slug);

export const isWebFont = (value: unknown): value is string => typeof value === 'string' && WEB_FONT_MAP.has(value);

export const webFontBySlug = (slug: string): WebFontEntry | undefined => WEB_FONT_MAP.get(slug);

/** Google Fonts CSS2 stylesheet URL for a catalogued web font slug. */
export function webFontCssUrl(slug: string): string | null {
  const font = WEB_FONT_MAP.get(slug);
  if (!font) return null;
  const family = font.name.replaceAll(' ', '+');
  const weights = font.weights;
  if (font.italic) {
    const tuples = [...weights.map(w => `0,${w}`), ...weights.map(w => `1,${w}`)].join(';');
    return `https://fonts.googleapis.com/css2?family=${family}:ital,wght@${tuples}&display=swap`;
  }
  return `https://fonts.googleapis.com/css2?family=${family}:wght@${weights.join(';')}&display=swap`;
}
