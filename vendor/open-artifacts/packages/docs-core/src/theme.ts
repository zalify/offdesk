/**
 * Document themes: 10 built-in presets, 7 page background papers, palette derivation, validation, and CSS variable
 * serialization for both the live editor and print/HTML export.
 */
import { type DocFont, isDocFont } from './styles.ts';
import { isWebFont, webFontBySlug } from './web-fonts.ts';

export const THEME_COLOR_KEYS = ['text', 'muted', 'accent', 'header', 'lines', 'background', 'surface'] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

export const THEME_STYLE_KEYS = ['title', 'subtitle', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'body', 'quote', 'caption', 'code'] as const;
export type ThemeStyleKey = (typeof THEME_STYLE_KEYS)[number];

export type ThemeWeight = 400 | 500 | 600 | 700;

export interface ThemeColors {
  text?: string;
  muted?: string;
  accent?: string;
  header?: string;
  lines?: string;
  background?: string;
  surface?: string;
}

export interface ThemeStyleSpec {
  font?: DocFont;
  weight?: ThemeWeight;
  /** Font size in px (body default 16). */
  size?: number;
  color?: string;
  /** Unitless line-height (e.g. 1.5). */
  line?: number;
  /** Margin-top in em. */
  before?: number;
  /** Margin-bottom in em. */
  after?: number;
  italic?: boolean;
  caps?: boolean;
  /** Letter-spacing in em. */
  letterSpacing?: number;
}

export interface DocTheme {
  preset?: string;
  id?: string;
  name?: string;
  colors?: ThemeColors;
  dark?: ThemeColors;
  styles?: Partial<Record<ThemeStyleKey, ThemeStyleSpec>>;
}

export interface BuiltInTheme extends Required<Pick<DocTheme, 'id' | 'name'>> {
  readonly description: string;
  readonly headingFont: DocFont;
  readonly textFont: DocFont;
  readonly colors: Required<ThemeColors>;
  readonly dark: Required<ThemeColors>;
  readonly styles: Partial<Record<ThemeStyleKey, ThemeStyleSpec>>;
}

export interface PageBackgroundPreset {
  readonly id: string;
  readonly name: string;
  readonly light: string;
  readonly dark: string;
}

export const PAGE_BACKGROUNDS: readonly PageBackgroundPreset[] = [
  { id: 'white', name: 'White', light: '#ffffff', dark: '#161616' },
  { id: 'ivory', name: 'Ivory', light: '#faf8f4', dark: '#1b1916' },
  { id: 'sand', name: 'Sand', light: '#f4efe6', dark: '#1f1c17' },
  { id: 'blush', name: 'Blush', light: '#fbf4f4', dark: '#1f1718' },
  { id: 'lilac', name: 'Lilac', light: '#f6f4fb', dark: '#1b1821' },
  { id: 'mist', name: 'Mist', light: '#f3f7fb', dark: '#161b21' },
  { id: 'sage', name: 'Sage', light: '#f2f7f4', dark: '#161d19' },
] as const;

export const BUILT_IN_THEMES: readonly BuiltInTheme[] = [
  {
    id: 'original',
    name: 'Original',
    description: 'Clean serif headings with neutral sans body.',
    headingFont: 'serif',
    textFont: 'sans',
    colors: { text: '#1f1e1d', muted: '#6b6a65', accent: '#257de0', header: '#f3f3f3', lines: '#e4e3de', background: '#ffffff', surface: '#f7f6f3' },
    dark: { text: '#e8e7e3', muted: '#9c9a92', accent: '#6aabf1', header: '#232323', lines: '#2f2f2d', background: '#161616', surface: '#1e1e1d' },
    styles: {
      h1: { font: 'serif', weight: 400, size: 32, line: 1.2 },
      h2: { font: 'serif', weight: 400, size: 22, line: 1.3 },
      h3: { font: 'serif', weight: 400, size: 18, line: 1.35 },
      body: { font: 'sans', weight: 400, size: 16, line: 1.5 },
    },
  },
  {
    id: 'modern',
    name: 'Modern',
    description: 'Crisp geometric sans headings and body with cobalt accents.',
    headingFont: 'dm-sans',
    textFont: 'inter',
    colors: { text: '#14171f', muted: '#5c6475', accent: '#2563eb', header: '#f1f5f9', lines: '#e2e8f0', background: '#ffffff', surface: '#f8fafc' },
    dark: { text: '#eef2f9', muted: '#94a3b8', accent: '#60a5fa', header: '#1e2533', lines: '#2c3547', background: '#111620', surface: '#181f2c' },
    styles: {
      h1: { font: 'dm-sans', weight: 700, size: 34, line: 1.15, letterSpacing: -0.025 },
      h2: { font: 'dm-sans', weight: 600, size: 22, line: 1.25, letterSpacing: -0.015 },
      h3: { font: 'dm-sans', weight: 600, size: 18, line: 1.3 },
      body: { font: 'inter', weight: 400, size: 15.5, line: 1.55 },
    },
  },
  {
    id: 'warm',
    name: 'Warm',
    description: 'Ivory paper with warm charcoal text and terracotta accents.',
    headingFont: 'newsreader',
    textFont: 'source-sans-3',
    colors: { text: '#2a241f', muted: '#776d63', accent: '#c25934', header: '#f2ebe2', lines: '#e5ddd2', background: '#faf8f4', surface: '#f4efe7' },
    dark: { text: '#efe8df', muted: '#a99d91', accent: '#e58867', header: '#28231e', lines: '#39322b', background: '#1b1815', surface: '#231f1b' },
    styles: {
      h1: { font: 'newsreader', weight: 500, size: 34, line: 1.18 },
      h2: { font: 'newsreader', weight: 500, size: 23, line: 1.28 },
      h3: { font: 'newsreader', weight: 500, size: 19, line: 1.35 },
      body: { font: 'source-sans-3', weight: 400, size: 16, line: 1.58 },
      quote: { italic: true },
    },
  },
  {
    id: 'classic',
    name: 'Classic',
    description: 'Traditional all-serif typesetting with refined proportions.',
    headingFont: 'libre-baskerville',
    textFont: 'eb-garamond',
    colors: { text: '#1d1d1b', muted: '#66645e', accent: '#1d4f91', header: '#f2f1ec', lines: '#dedcd4', background: '#ffffff', surface: '#f8f7f3' },
    dark: { text: '#eae8e1', muted: '#9e9b92', accent: '#7aa7e0', header: '#242420', lines: '#34332d', background: '#161614', surface: '#1e1e1b' },
    styles: {
      h1: { font: 'libre-baskerville', weight: 700, size: 30, line: 1.25 },
      h2: { font: 'libre-baskerville', weight: 700, size: 20, line: 1.32 },
      h3: { font: 'libre-baskerville', weight: 400, size: 17.5, line: 1.38, italic: true },
      body: { font: 'eb-garamond', weight: 400, size: 17.5, line: 1.6 },
    },
  },
  {
    id: 'editorial',
    name: 'Editorial',
    description: 'High-contrast magazine display titles with readable serif prose.',
    headingFont: 'playfair-display',
    textFont: 'source-serif-4',
    colors: { text: '#181818', muted: '#696661', accent: '#9f1239', header: '#f6f1f0', lines: '#e6dedc', background: '#faf8f4', surface: '#f4efec' },
    dark: { text: '#f2efea', muted: '#a59e97', accent: '#fb7185', header: '#262122', lines: '#383032', background: '#171415', surface: '#201b1c' },
    styles: {
      h1: { font: 'playfair-display', weight: 700, size: 36, line: 1.14, letterSpacing: -0.015 },
      h2: { font: 'playfair-display', weight: 600, size: 24, line: 1.25 },
      h3: { font: 'playfair-display', weight: 600, size: 19, line: 1.3 },
      body: { font: 'source-serif-4', weight: 400, size: 16.5, line: 1.62 },
      quote: { italic: true },
    },
  },
  {
    id: 'academic',
    name: 'Academic',
    description: 'Compact scholarly hierarchy tailored for papers and notes.',
    headingFont: 'crimson-pro',
    textFont: 'crimson-pro',
    colors: { text: '#1c1c1c', muted: '#595959', accent: '#2c5282', header: '#eef2f6', lines: '#d7dee6', background: '#ffffff', surface: '#f7f9fb' },
    dark: { text: '#ececec', muted: '#a0a0a0', accent: '#7fb3e8', header: '#20262e', lines: '#313944', background: '#15181c', surface: '#1c2026' },
    styles: {
      h1: { font: 'crimson-pro', weight: 600, size: 30, line: 1.2 },
      h2: { font: 'crimson-pro', weight: 600, size: 21, line: 1.28 },
      h3: { font: 'crimson-pro', weight: 600, size: 18, line: 1.32 },
      body: { font: 'crimson-pro', weight: 400, size: 17, line: 1.55 },
      caption: { size: 14, italic: true },
    },
  },
  {
    id: 'business',
    name: 'Business',
    description: 'Structured slate palette for proposals, memos, and reports.',
    headingFont: 'ibm-plex-sans',
    textFont: 'ibm-plex-sans',
    colors: { text: '#17202a', muted: '#566573', accent: '#0f766e', header: '#eef4f3', lines: '#d8e2e1', background: '#ffffff', surface: '#f5f8f8' },
    dark: { text: '#edf2f4', muted: '#95a5a6', accent: '#2dd4bf', header: '#1b2626', lines: '#2c3a3a', background: '#12181a', surface: '#192123' },
    styles: {
      h1: { font: 'ibm-plex-sans', weight: 600, size: 31, line: 1.2, letterSpacing: -0.02 },
      h2: { font: 'ibm-plex-sans', weight: 600, size: 21, line: 1.28, letterSpacing: -0.01 },
      h3: { font: 'ibm-plex-sans', weight: 600, size: 17, line: 1.35 },
      body: { font: 'ibm-plex-sans', weight: 400, size: 15.5, line: 1.52 },
    },
  },
  {
    id: 'technical',
    name: 'Technical',
    description: 'Precision typography with crisp monospace code and clear rules.',
    headingFont: 'space-grotesk',
    textFont: 'ibm-plex-sans',
    colors: { text: '#161b22', muted: '#57606a', accent: '#0969da', header: '#f0f4f8', lines: '#d0d7de', background: '#ffffff', surface: '#f6f8fa' },
    dark: { text: '#e6edf3', muted: '#8b949e', accent: '#58a6ff', header: '#1c232d', lines: '#30363d', background: '#0d1117', surface: '#161b22' },
    styles: {
      h1: { font: 'space-grotesk', weight: 700, size: 32, line: 1.18, letterSpacing: -0.02 },
      h2: { font: 'space-grotesk', weight: 600, size: 22, line: 1.25, letterSpacing: -0.015 },
      h3: { font: 'space-grotesk', weight: 600, size: 18, line: 1.32 },
      body: { font: 'ibm-plex-sans', weight: 400, size: 15.5, line: 1.55 },
      code: { font: 'jetbrains-mono', size: 13.5 },
    },
  },
  {
    id: 'bold',
    name: 'Bold',
    description: 'Heavy display headings with vivid violet highlights.',
    headingFont: 'syne',
    textFont: 'work-sans',
    colors: { text: '#15131a', muted: '#605a6e', accent: '#7c3aed', header: '#f3effb', lines: '#e4dcf5', background: '#ffffff', surface: '#faf8fe' },
    dark: { text: '#f3f0fa', muted: '#a49bb8', accent: '#a78bfa', header: '#221c30', lines: '#332a47', background: '#13101a', surface: '#1b1624' },
    styles: {
      h1: { font: 'syne', weight: 700, size: 36, line: 1.12, letterSpacing: -0.025 },
      h2: { font: 'syne', weight: 700, size: 24, line: 1.22, letterSpacing: -0.015 },
      h3: { font: 'work-sans', weight: 700, size: 18.5, line: 1.3 },
      body: { font: 'work-sans', weight: 400, size: 16, line: 1.54 },
    },
  },
  {
    id: 'soft',
    name: 'Soft',
    description: 'Gentle rounded sans paired with muted sage and calm spacing.',
    headingFont: 'plus-jakarta-sans',
    textFont: 'nunito',
    colors: { text: '#222b26', muted: '#5e6e65', accent: '#2e7d5b', header: '#ebf2ee', lines: '#d8e5de', background: '#f2f7f4', surface: '#eaf2ed' },
    dark: { text: '#e7f0eb', muted: '#95a89e', accent: '#62c499', header: '#1d2722', lines: '#2c3a33', background: '#151c18', surface: '#1b241f' },
    styles: {
      h1: { font: 'plus-jakarta-sans', weight: 600, size: 32, line: 1.22, letterSpacing: -0.015 },
      h2: { font: 'plus-jakarta-sans', weight: 600, size: 22, line: 1.3 },
      h3: { font: 'plus-jakarta-sans', weight: 600, size: 18, line: 1.35 },
      body: { font: 'nunito', weight: 400, size: 16, line: 1.6 },
    },
  },
] as const;

export const BUILT_IN_THEME_MAP: ReadonlyMap<string, BuiltInTheme> = new Map(BUILT_IN_THEMES.map(theme => [theme.id, theme]));

const ALLOWED_WEIGHTS = new Set<number>([400, 500, 600, 700]);

export function isHexColor(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length !== 7 || trimmed.charCodeAt(0) !== 35) return false;
  for (let i = 1; i < 7; i++) {
    const ch = trimmed.charCodeAt(i);
    const digit = ch >= 48 && ch <= 57;
    const upper = ch >= 65 && ch <= 70;
    const lower = ch >= 97 && ch <= 102;
    if (!digit && !upper && !lower) return false;
  }
  return true;
}

function sanitizeColors(raw: unknown): ThemeColors | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const input = raw as Record<string, unknown>;
  const out: ThemeColors = {};
  for (const key of THEME_COLOR_KEYS) {
    if (isHexColor(input[key])) out[key] = input[key].trim().toLowerCase();
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeStyleSpec(raw: unknown): ThemeStyleSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const input = raw as Record<string, unknown>;
  const out: ThemeStyleSpec = {};
  if (isDocFont(input.font)) out.font = input.font;
  if (typeof input.weight === 'number' && ALLOWED_WEIGHTS.has(input.weight)) out.weight = input.weight as ThemeWeight;
  if (typeof input.size === 'number' && Number.isFinite(input.size) && input.size >= 8 && input.size <= 96) out.size = Math.round(input.size * 10) / 10;
  if (isHexColor(input.color)) out.color = input.color.trim().toLowerCase();
  if (typeof input.line === 'number' && Number.isFinite(input.line) && input.line >= 0.8 && input.line <= 3) out.line = Math.round(input.line * 100) / 100;
  if (typeof input.before === 'number' && Number.isFinite(input.before) && input.before >= 0 && input.before <= 6) out.before = Math.round(input.before * 100) / 100;
  if (typeof input.after === 'number' && Number.isFinite(input.after) && input.after >= 0 && input.after <= 6) out.after = Math.round(input.after * 100) / 100;
  if (typeof input.italic === 'boolean') out.italic = input.italic;
  if (typeof input.caps === 'boolean') out.caps = input.caps;
  if (typeof input.letterSpacing === 'number' && Number.isFinite(input.letterSpacing) && input.letterSpacing >= -0.1 && input.letterSpacing <= 0.4) {
    out.letterSpacing = Math.round(input.letterSpacing * 1000) / 1000;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Validates and cleans an untrusted theme object from disk or user input. Returns null if empty/invalid. */
export function sanitizeDocTheme(raw: unknown): DocTheme | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const out: DocTheme = {};
  if (typeof input.preset === 'string' && BUILT_IN_THEME_MAP.has(input.preset)) out.preset = input.preset;
  if (typeof input.id === 'string' && input.id.trim().length > 0 && input.id.trim().length <= 64) out.id = input.id.trim();
  if (typeof input.name === 'string' && input.name.trim().length > 0 && input.name.trim().length <= 80) out.name = input.name.trim();
  const colors = sanitizeColors(input.colors);
  if (colors) out.colors = colors;
  const dark = sanitizeColors(input.dark);
  if (dark) out.dark = dark;
  if (input.styles && typeof input.styles === 'object' && !Array.isArray(input.styles)) {
    const styles: Partial<Record<ThemeStyleKey, ThemeStyleSpec>> = {};
    for (const key of THEME_STYLE_KEYS) {
      const cleaned = sanitizeStyleSpec((input.styles as Record<string, unknown>)[key]);
      if (cleaned) styles[key] = cleaned;
    }
    if (Object.keys(styles).length) out.styles = styles;
  }
  return Object.keys(out).length ? out : null;
}

export interface ResolvedTheme {
  readonly id: string;
  readonly name: string;
  readonly colors: Required<ThemeColors>;
  readonly styles: Partial<Record<ThemeStyleKey, ThemeStyleSpec>>;
}

/** Resolves a document theme (or null -> Original) for light or dark appearance. */
export function resolveDocTheme(theme: DocTheme | null | undefined, dark: boolean): ResolvedTheme {
  const base = BUILT_IN_THEME_MAP.get(theme?.preset ?? theme?.id ?? '') ?? BUILT_IN_THEMES[0]!;
  const paletteBase = dark ? base.dark : base.colors;
  const overrides = dark ? (theme?.dark ?? (theme?.colors ? { accent: theme.colors.accent } : undefined)) : theme?.colors;
  const colors: Required<ThemeColors> = {
    text: overrides?.text ?? paletteBase.text,
    muted: overrides?.muted ?? paletteBase.muted,
    accent: overrides?.accent ?? paletteBase.accent,
    header: overrides?.header ?? paletteBase.header,
    lines: overrides?.lines ?? paletteBase.lines,
    background: overrides?.background ?? paletteBase.background,
    surface: overrides?.surface ?? paletteBase.surface,
  };
  const styles: Partial<Record<ThemeStyleKey, ThemeStyleSpec>> = {};
  for (const key of THEME_STYLE_KEYS) {
    const merged = { ...(base.styles[key] ?? {}), ...(theme?.styles?.[key] ?? {}) };
    if (Object.keys(merged).length) styles[key] = merged;
  }
  return {
    id: theme?.id ?? base.id,
    name: theme?.name ?? base.name,
    colors,
    styles,
  };
}

/** Mixes two `#rrggbb` colors in sRGB by `weight` (0..1 of `other`). */
export function mixHex(hex: string, other: string, weight: number): string {
  const parse = (color: string): [number, number, number] => [
    parseInt(color.slice(1, 3), 16),
    parseInt(color.slice(3, 5), 16),
    parseInt(color.slice(5, 7), 16),
  ];
  if (!isHexColor(hex) || !isHexColor(other)) return hex;
  const [r1, g1, b1] = parse(hex);
  const [r2, g2, b2] = parse(other);
  const w = Math.max(0, Math.min(1, weight));
  const channel = (a: number, b: number) => Math.round(a * (1 - w) + b * w).toString(16).padStart(2, '0');
  return `#${channel(r1, r2)}${channel(g1, g2)}${channel(b1, b2)}`;
}

/** Returns Light / Base / Dark variants for a theme swatch selector. */
export function colorShades(hex: string): { light: string; base: string; dark: string } {
  return {
    light: mixHex(hex, '#ffffff', 0.55),
    base: hex,
    dark: mixHex(hex, '#000000', 0.3),
  };
}

export const THEME_INKS = ['theme-muted', 'theme-accent-light', 'theme-accent', 'theme-accent-dark'] as const;
export const THEME_FILLS = ['theme-surface', 'theme-header', 'theme-accent-tint'] as const;
export type ThemeInk = (typeof THEME_INKS)[number];
export type ThemeFill = (typeof THEME_FILLS)[number];

/** A selection stores a palette role so changing the theme also updates formatted words. */
export function themeSwatches(colors: ResolvedTheme['colors']): Record<ThemeInk | ThemeFill, string> {
  const accent = colorShades(colors.accent);
  return {
    'theme-muted': colors.muted,
    'theme-accent-light': accent.light,
    'theme-accent': accent.base,
    'theme-accent-dark': accent.dark,
    'theme-surface': colors.surface,
    'theme-header': colors.header,
    'theme-accent-tint': accent.light,
  };
}

/** Collects every web font slug referenced by a theme's typography specs. */
export function themeWebFonts(theme: DocTheme | null | undefined): string[] {
  if (!theme) return [];
  const resolved = resolveDocTheme(theme, false);
  const out = new Set<string>();
  for (const spec of Object.values(resolved.styles)) {
    if (spec?.font && isWebFont(spec.font)) out.add(spec.font);
  }
  return [...out];
}

/** CSS variables injected onto `.doc-page` when a non-default theme (or custom overrides) is active. */
export function themeCssVars(theme: DocTheme | null | undefined, dark: boolean, fontStack: (font: DocFont) => string): Record<string, string> {
  const { colors, styles } = resolveDocTheme(theme, dark);
  const palette = themeSwatches(colors);
  const selections: Record<string, string> = {};
  for (const key of THEME_INKS) selections[`--doc-text-${key}`] = palette[key];
  for (const key of THEME_FILLS) selections[`--doc-mark-${key}`] = palette[key];
  if (!theme) return selections;
  const vars: Record<string, string> = {
    ...selections,
    '--doc-page': colors.background,
    '--doc-text': colors.text,
    '--doc-secondary': colors.muted,
    '--doc-muted': colors.muted,
    '--doc-accent': colors.accent,
    '--doc-link': colors.accent,
    '--doc-table-head': colors.header,
    '--doc-line': colors.lines,
    '--doc-rule': colors.lines,
    '--doc-table-rule': colors.lines,
    '--doc-quote-rule': colors.lines,
    '--doc-code-inline-bg': colors.surface,
    '--doc-code-block-bg': colors.surface,
    '--doc-theme-accent-soft': mixHex(colors.accent, colors.background, dark ? 0.72 : 0.85),
    '--doc-theme-surface': colors.surface,
  };
  for (const key of THEME_STYLE_KEYS) {
    const spec = styles[key];
    if (!spec) continue;
    if (spec.font) vars[`--doc-theme-${key}-font`] = fontStack(spec.font);
    if (spec.weight !== undefined) vars[`--doc-theme-${key}-weight`] = String(spec.weight);
    if (spec.size !== undefined) vars[`--doc-theme-${key}-size`] = `${spec.size}px`;
    if (spec.color) vars[`--doc-theme-${key}-color`] = spec.color;
    if (spec.line !== undefined) vars[`--doc-theme-${key}-line`] = String(spec.line);
    if (spec.before !== undefined) vars[`--doc-theme-${key}-before`] = `${spec.before}em`;
    if (spec.after !== undefined) vars[`--doc-theme-${key}-after`] = `${spec.after}em`;
    if (spec.italic !== undefined) vars[`--doc-theme-${key}-style`] = spec.italic ? 'italic' : 'normal';
    if (spec.caps !== undefined) vars[`--doc-theme-${key}-caps`] = spec.caps ? 'uppercase' : 'none';
    if (spec.letterSpacing !== undefined) vars[`--doc-theme-${key}-tracking`] = `${spec.letterSpacing}em`;
  }
  return vars;
}

/** Print / HTML stylesheet overrides for an exported document theme. */
export function themePrintCss(theme: DocTheme | null | undefined, faceOf: (font: DocFont) => string): string {
  if (!theme) return '';
  const resolved = resolveDocTheme(theme, false);
  const { colors, styles } = resolved;
  const rules: string[] = [
    `body { background: ${colors.background}; color: ${colors.text};${styles.body?.font ? ` font-family: ${faceOf(styles.body.font)};` : ''}${styles.body?.line ? ` line-height: ${styles.body.line};` : ''} }`,
    `a { color: ${colors.accent}; }`,
    `th { background: ${colors.header}; }`,
    `th, td { border-color: ${colors.lines}; }`,
    `hr { border-top-color: ${colors.lines}; }`,
    `blockquote { border-left-color: ${colors.lines}; color: ${colors.muted};${styles.quote?.italic ? ' font-style: italic;' : ''} }`,
    `pre, code { background: ${colors.surface};${styles.code?.font ? ` font-family: ${faceOf(styles.code.font)};` : ''} }`,
  ];
  rules.push(themeTypographyCss(theme, faceOf, 'section'));
  return rules.join('\n');
}

const styleTargets: Record<ThemeStyleKey, string> = {
  title: ' > h1:first-child',
  subtitle: ' > h1:first-child + p',
  body: '',
  h1: ' h1', h2: ' h2', h3: ' h3', h4: ' h4', h5: ' h5', h6: ' h6',
  caption: ' :is(figure, .doc-figure) > :is(figcaption, p:not(:first-child))',
  code: ' :is(pre, code)',
  quote: ' blockquote',
};

export function themeTypographyCss(theme: DocTheme | null, faceOf: (font: DocFont) => string, root: 'section' | '.doc-page[data-doc-theme] .doc-text'): string {
  if (!theme) return '';
  const { styles } = resolveDocTheme(theme, false);
  const rules: string[] = [];
  for (const key of THEME_STYLE_KEYS) {
    const spec = styles[key];
    if (!spec) continue;
    const decls: string[] = [];
    if (spec.font) decls.push(`font-family: ${faceOf(spec.font)}`);
    if (spec.size !== undefined) decls.push(`font-size: ${spec.size}px`);
    if (spec.weight !== undefined) decls.push(`font-weight: ${spec.weight}`);
    if (spec.color) decls.push(`color: ${spec.color}`);
    if (spec.line !== undefined) decls.push(`line-height: ${spec.line}`);
    if (spec.italic !== undefined) decls.push(`font-style: ${spec.italic ? 'italic' : 'normal'}`);
    if (spec.caps !== undefined) decls.push(`text-transform: ${spec.caps ? 'uppercase' : 'none'}`);
    if (spec.letterSpacing !== undefined) decls.push(`letter-spacing: ${spec.letterSpacing}em`);
    const selector = root + styleTargets[key];
    if (decls.length) rules.push(`${selector} { ${decls.join('; ')}; }`);
    const spacing = [];
    if (spec.before !== undefined) spacing.push(`margin-top: ${spec.before}em`);
    if (spec.after !== undefined) spacing.push(`margin-bottom: ${spec.after}em`);
    if (spacing.length) rules.push(`${key === 'body' ? root + ' > p' : selector} { ${spacing.join('; ')}; }`);
  }
  return rules.join('\n');
}

/** Human-readable name of a font key (kind, device font, or web font). */
export function themeFontLabel(font: DocFont): string {
  if (font === 'sans') return 'Sans';
  if (font === 'serif') return 'Serif';
  if (font === 'mono') return 'Mono';
  const web = webFontBySlug(font);
  if (web) return web.name;
  return font.charAt(0).toUpperCase() + font.slice(1);
}
