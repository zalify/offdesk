/**
 * Every fixed number of the Slides format in one place: the canvas, the
 * counting limits the compiler enforces, and the limits the editor and the
 * agent instructions quote. Changing a value here changes what the compiler
 * accepts, so the reference docs must change with it.
 */

/**
 * Slide size stored in deck.json `size`. Absent means 16:9 (1920×1080).
 * Accepts `16:9`, `4:3`, or any `W:H` ratio whose longer side is at most
 * 3× its shorter side (shorter side is fixed at 1080 px).
 */
export type DeckSize = '16:9' | '4:3' | (string & {});

/** Dimensions of a slide canvas in CSS pixels. */
export interface SlideDimensions {
  width: number;
  height: number;
}

/** Named slide size presets shown in the inspector. */
export interface SlideSizePreset {
  size: DeckSize;
  label: string;
  width: number;
  height: number;
}

/** Short side of every slide canvas in CSS pixels. */
export const SLIDE_SHORT_SIDE = 1080;
/** Maximum ratio between the longer and shorter slide edge. */
export const MAX_SLIDE_ASPECT = 3;

export const SLIDE_SIZE_PRESETS: readonly SlideSizePreset[] = [
  { size: '16:9', label: 'Widescreen', width: 1920, height: 1080 },
  { size: '4:3', label: 'Standard 4:3', width: 1440, height: 1080 },
  { size: '9:16', label: 'Portrait', width: 1080, height: 1920 },
  { size: '1:1', label: 'Square', width: 1080, height: 1080 },
  { size: '297:210', label: 'A4 landscape', width: 1527, height: 1080 },
  { size: '210:297', label: 'A4 portrait', width: 1080, height: 1527 },
  { size: '11:8.5', label: 'Letter landscape', width: 1398, height: 1080 },
  { size: '8.5:11', label: 'Letter portrait', width: 1080, height: 1398 },
];

/** Canvas width of the two classic deck sizes (kept for callers referencing them directly). */
export const DECK_SIZE_WIDTHS: Readonly<Record<'16:9' | '4:3', number>> = { '16:9': 1920, '4:3': 1440 };

const RATIO_PATTERN = /^(\d{1,4}(?:\.\d{1,3})?):(\d{1,4}(?:\.\d{1,3})?)$/;

/** Computes pixel dimensions from a valid ratio string, or undefined when invalid. */
export function parseDeckSize(value: unknown): { size: DeckSize; width: number; height: number } | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  const match = RATIO_PATTERN.exec(trimmed);
  if (!match) return undefined;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return undefined;
  const aspect = Math.max(w / h, h / w);
  if (aspect > MAX_SLIDE_ASPECT + 1e-6) return undefined;
  const width = w >= h ? Math.round((SLIDE_SHORT_SIDE * w) / h) : SLIDE_SHORT_SIDE;
  const height = h > w ? Math.round((SLIDE_SHORT_SIDE * h) / w) : SLIDE_SHORT_SIDE;
  return { size: trimmed as DeckSize, width, height };
}

/** Reads deck.json's `size`: canonical ratio string or undefined when invalid. */
export function normalizeDeckSize(value: unknown): DeckSize | undefined {
  return parseDeckSize(value)?.size;
}

/** Resolves pixel dimensions of a deck size (absent or unknown defaults to 1920×1080). */
export function slideDimensions(size: DeckSize | undefined): SlideDimensions {
  const parsed = parseDeckSize(size);
  return parsed ? { width: parsed.width, height: parsed.height } : { width: 1920, height: 1080 };
}

/**
 * Slide canvas dimensions in CSS pixels of the deck currently loaded in the
 * editor page. Live bindings updated via {@link setSlideSize}; multi-deck
 * server checks always call {@link slideDimensions} directly instead.
 */
export let SLIDE_WIDTH = 1920;
export let SLIDE_HEIGHT = 1080;

/** Sets the editor's active canvas dimensions from deck.json `size`. */
export function setSlideSize(size: DeckSize | undefined): void {
  const dims = slideDimensions(size);
  SLIDE_WIDTH = dims.width;
  SLIDE_HEIGHT = dims.height;
}

/** The conventional slide margin (padding of a section). */
export const SLIDE_MARGIN = 128;

export const LIMITS = {
  /** Slides in one deck. */
  slides: 500,
  /** Sections (outline rows) in one deck. */
  sections: 100,
  /** Characters of one section description. */
  sectionDescription: 400,
  /** Font faces in one deck. */
  faces: 32,
  /** Font files listed under one face entry. */
  faceFiles: 24,
  /** Saved slide layouts in one deck. */
  layouts: 40,
  /** Ruler guides per axis. */
  guides: 50,
  /** Design systems installed in one deck. */
  designSystems: 4,
  /** Characters of a Google Fonts css2 link. */
  fontHref: 1024,
  /** Table cells in one deck. */
  deckCells: 40000,
  /** Elements on one slide, as the authoring convention. */
  elements: 200,
  /** Elements on one slide, as the editor's hard limit. */
  elementsHard: 5000,
  /** Nested `<div>`s (advisory for legacy/embedded decks). */
  divDepth: 15,
  /** Positioned children of one host (advisory for legacy/embedded decks). */
  pinnedPerHost: 24,
  /** Table cells on one slide. */
  slideCells: 4000,
  /** Rows of one table. */
  tableRows: 100,
  /** Columns of one table. */
  tableColumns: 64,
  /** Characters of one text element. */
  textChars: 20000,
  /** Inline marks (b, i, u, a, span) of one text element. */
  inlineMarks: 100,
  /** Characters of the speaker notes of one slide (soft cap; longer notes stay editable). */
  notes: 4000,
  /** Characters of an image's alt text. */
  alt: 500,
  /** Builds (entrance / exit effects) on one slide. */
  builds: 100,
  /** Highest build order number. */
  buildOrder: 50,
  /** Elements in one group. */
  group: 24,
  /** Stops in one gradient. */
  gradientStops: 8,
  /** Vertices in one clip-path polygon. */
  polygonVertices: 128,
  /** Layers of one box-shadow / text-shadow. */
  shadows: 8,
  /** Tracks of one grid template. */
  gridTracks: 24,
  /** Bytes of one inline `<svg>`. */
  svgBytes: 500 * 1024,
  /** Bytes of one `<x-embed>`. */
  embedBytes: 16 * 1024,
  /** Embeds on one slide. */
  embedsPerSlide: 8,
  /** Bytes of one `<style>` block inside a source slide. */
  slideStyleBytes: 64 * 1024,
  /** Bytes of one slide outside drawings and embeds. */
  slideBodyBytes: 240 * 1024,
  /** Bytes of one slide file; larger files are held read-only. */
  slideFileBytes: 1024 * 1024,
  /** Maximum kilobytes for serialized chart data. */
  chartKb: 190,
  /** Bytes of one video upload. */
  videoBytes: 32 * 1024 * 1024,
  /** Clips playing at once on one slide. */
  playingVideos: 4,
  /** Seconds a self-starting clip may wait. */
  videoDelay: 60,
  /** Maximum uniform border-radius in px. */
  borderRadius: 2048,
  /** Maximum per-corner varied border-radius in px. */
  borderRadiusVaried: 256,
  /** Maximum border width on an image in px. */
  imageBorder: 32,
  /** Undo steps the editor keeps. */
  undo: 200,
  /** Entries of a view context `selected` list. */
  contextSelected: 20,
  /** Entries of a view context `selection` list. */
  contextSelection: 5,
  /** Bytes of the whole view context record. */
  contextBytes: 3072,
  /** Images placed at once by one insert. */
  insertImages: 6,
  /** Longest edge of an uploaded picture after downscaling. */
  imageEdge: 2560,
  /** Bytes of one file the host saves for a download. */
  downloadBytes: 16 * 1024 * 1024,
} as const;

/** Levels of a nested list (an item's `level` is 0 to this − 1). */
export const LIST_LEVELS = 9;

/**
 * The attribute a source slide's reading carries on each element: the
 * element's place in the source file (see `source.ts`). Only the compiler
 * and the serializer of source slides read or write it.
 */
export const SOURCE_MARK = 'data-open-artifacts-src';

/** Font size range in px. */
export const FONT_SIZE_RANGE = { min: 8, max: 1000 } as const;
/** Shrink-to-fit floor: a squeezed box never shrinks its text below these. */
export const FIT_FLOOR = { ratio: 0.6, px: 8 } as const;

/** Tag defaults of text elements: size, weight and line height. */
export const TEXT_DEFAULTS = {
  h1: { fontSize: 96, fontWeight: 600, lineHeight: 1.1 },
  h2: { fontSize: 64, fontWeight: 600, lineHeight: 1.15 },
  h3: { fontSize: 44, fontWeight: 600, lineHeight: 1.2 },
  p: { fontSize: 32, fontWeight: 400, lineHeight: 1.4 },
} as const;

/** The font stack text falls back to when no `font-family` is set. */
export const DEFAULT_FONT_STACK = "system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif";

/** Grammar of slide ids, section keys and element ids. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Grammar of a design-system folder / namespace. */
export const NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Grammar of an uploaded asset reference. */
export const BLOB_PATTERN = /^\/_blob\/[0-9a-f]{32}$/;
/** Grammar of a font family name the deck may declare. */
export const FAMILY_PATTERN = /^[A-Za-z][A-Za-z0-9 _-]{0,39}$/;
