/**
 * The Whiteboard element schema: every element type, its fields, the named
 * enums (colors, sizes, shapes, arrow ends) and the limits the page and the
 * agent tools both enforce.
 *
 * Elements are flat JSON. Each one is stored as its own document
 * (`elements/<id>`, without the `id` field) so two people, or a person and
 * the agent, can change different elements, or different fields of one
 * element, at the same time without losing each other's work.
 *
 * Colors, sizes and shapes are names, never CSS: the renderer maps them to
 * theme colors, so a board reads the same in light and dark themes.
 */

import type { StickerDrawingSlots } from './sticker-drawing/index.ts';
import type { SketchWord } from './screen-sketch/pen.ts';
import type { BoardPage, PageId } from './pages.ts';

/* -------------------------------------------------------------------------- */
/* Limits                                                                     */
/* -------------------------------------------------------------------------- */

/** Most elements one board holds, across all its pages. */
export const MAX_BOARD_ELEMENTS = 3000;
/** Most characters of an element's text. */
export const MAX_TEXT_CHARS = 4000;
/** Most characters of an arrow label. */
export const MAX_LABEL_CHARS = 200;
/** Most points (x, y pairs) of one stroke. */
export const MAX_STROKE_POINTS = 4000;
/** Longest inline raster image (`data:image/png;base64,…`), in characters. */
export const MAX_RASTER_DATA_URL_CHARS = 102_400;
/** Coordinates are clamped to ±this. */
export const COORDINATE_LIMIT = 1e6;
/** Smallest width or height of an element. */
export const MIN_ELEMENT_SIZE = 8;
/** Largest width or height of an element. */
export const MAX_ELEMENT_SIZE = 8000;
/** Default sticker width and height. */
export const DEFAULT_STICKER_SIZE = 48;
/** Largest tilt of a note, degrees either way. */
export const MAX_NOTE_TILT = 2;
/** Gap between an image and its selection frame. */
export const IMAGE_FRAME_PADDING = 6;
/** A new note is tilted by a random amount in ±this, degrees. */
export const NEW_NOTE_TILT_RANGE = 1;
/** Most groups one element belongs to (groups nest up to this deep). */
export const MAX_ELEMENT_GROUPS = 8;
/** Most bend values of an arrow's manual route. */
export const MAX_ARROW_BENDS = 12;
/** Largest manual elbow offset (`jog`) of an arrow. */
export const MAX_ARROW_JOG = 2000;
/** Most an arrow bows either way (`bow`, as a share of the distance between its ends). */
export const MAX_ARROW_BOW = 1.5;
/** Thickest arrow line (`weight`, units). */
export const MAX_ARROW_WEIGHT = 6;
/** The widest a drawing's pen gets. */
export const MAX_PEN_WIDTH = 40;
/** The widest a highlighter stroke gets. */
export const MAX_HIGHLIGHTER_WIDTH = 400;

/** The brushes a stroke can be drawn with; a stroke without one is a plain pen line. */
export const STROKE_BRUSHES = ['pencil', 'highlighter', 'marker', 'watercolor'] as const;
export type StrokeBrush = (typeof STROKE_BRUSHES)[number];

/** Whether `value` is a brush. */
export function isStrokeBrush(value: unknown): value is StrokeBrush {
  return typeof value === 'string' && (STROKE_BRUSHES as readonly string[]).includes(value);
}

/** Whether strokes of this brush keep a paint replay ({@link StrokeReplay}). */
export function brushKeepsReplay(brush: StrokeBrush | undefined): brush is 'pencil' | 'marker' | 'watercolor' {
  return brush === 'pencil' || brush === 'marker' || brush === 'watercolor';
}

/** The widest a stroke of this brush gets. */
export function maxStrokeWidth(brush: StrokeBrush | undefined): number {
  return brush === 'highlighter' ? MAX_HIGHLIGHTER_WIDTH : MAX_PEN_WIDTH;
}
/** Most characters of an embed's HTML; longer markup is cut. */
export const MAX_HTML_CHARS = 16_384;
/** Most characters of an embed's saved state (JSON text). */
export const MAX_HTML_STATE_CHARS = 16_384;
/** Longest shared timer, ms (6 hours). */
export const MAX_TIMER_MS = 21_600_000;
/** Default shared timer, ms (5 minutes). */
export const DEFAULT_TIMER_MS = 300_000;
/** Most custom ink colors a board keeps. */
export const MAX_BOARD_INKS = 64;
/** Most agent claims with an area or ids kept at once. */
export const MAX_CLAIMS_WITH_AREA = 4;
/** Most element ids one claim lists. */
export const MAX_CLAIM_IDS = 50;
/** Most claims without area or ids kept at once. */
export const MAX_BARE_CLAIMS = 32;
/** Most characters of a note's author name. */
export const MAX_AUTHOR_CHARS = 80;
/** Most characters of an author id. */
export const MAX_AUTHOR_ID_CHARS = 128;
/** Longest link-card address. */
export const MAX_LINK_HREF_CHARS = 512;
/** Longest link-card title. */
export const MAX_LINK_TITLE_CHARS = 120;
/** Longest image link (`href`). */
export const MAX_IMAGE_HREF_CHARS = 2048;
/** Longest text placeholder. */
export const MAX_PLACEHOLDER_CHARS = 200;

/** Element ids: 1–40 characters of the db path alphabet, not only dots. */
export const ELEMENT_ID_PATTERN = /^(?!\.{1,40}$)[A-Za-z0-9_.~:@+-]{1,40}$/;
/** `#rrggbb`, any case. */
export const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
/** An author's word-tracking stamp: 8 lower-case hex digits. */
export const WORDS_PATTERN = /^[0-9a-f]{8}$/;

/* -------------------------------------------------------------------------- */
/* Named enums                                                                */
/* -------------------------------------------------------------------------- */

/** Fill colors of notes, shapes, sections and table headers. */
export const NOTE_COLORS = ['yellow', 'peach', 'pink', 'green', 'blue', 'purple', 'white'] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];

/** Named pen (ink) colors. */
export const INK_COLOR_NAMES = ['ink', 'terracotta', 'blue', 'green', 'purple'] as const;
export type InkColorName = (typeof INK_COLOR_NAMES)[number];

/** A `#rrggbb` color (stored lower-case). */
export type HexColor = `#${string}`;
/** A fill: a named fill color or any hex color. */
export type FillColor = NoteColor | HexColor;
/** A pen color: a named ink or any hex color. */
export type InkColor = InkColorName | HexColor;

/**
 * Other names a fill is read by: `gray` is the plain fill (stored `white`),
 * `orange` is `peach`, and two more are fixed tints.
 */
export const FILL_COLOR_ALIASES: Readonly<Record<string, NoteColor | HexColor>> = {
  gray: 'white',
  orange: 'peach',
  red: '#f49090',
  teal: '#77ddc7',
};

/** Other names an ink is read by, each a fixed colour. */
export const INK_COLOR_ALIASES: Readonly<Record<string, HexColor>> = {
  gray: '#797979',
  red: '#dc3c3d',
  orange: '#d25f25',
  yellow: '#f2a600',
  teal: '#019c7f',
  pink: '#ce447d',
};

/** Other names a highlighter's color is read by: light tints, and yellow as the default highlighter ink. */
export const HIGHLIGHTER_COLOR_ALIASES: Readonly<Record<string, InkColorName | HexColor>> = {
  gray: '#e0e0e0',
  red: '#f9bebe',
  orange: '#f7d9ca',
  yellow: 'ink',
  green: '#caecc8',
  teal: '#bfeee5',
  blue: '#cce3fd',
  purple: '#e4deff',
  pink: '#fbd6e5',
};

/** The fill names as the agent writes them: `orange` and `gray` stand for `peach` and `white`. */
export const FILL_COLOR_NAMES = 'yellow, orange, pink, green, blue, purple, gray';

/** Text sizes, smallest first. */
export const TEXT_SIZES = ['small', 'body', 'large', 'title', 'huge'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** How each text size is set. */
export interface TextSizeStyle {
  label: string;
  /** Font size in board units. */
  px: number;
  /** Regular weight. */
  weight: number;
  /** Bold weight. */
  bold: number;
}

export const TEXT_SIZE_STYLES: Readonly<Record<TextSize, TextSizeStyle>> = {
  small: { label: 'Small', px: 14, weight: 400, bold: 700 },
  body: { label: 'Body', px: 16, weight: 400, bold: 700 },
  large: { label: 'Large', px: 28, weight: 500, bold: 700 },
  title: { label: 'Title', px: 48, weight: 500, bold: 600 },
  huge: { label: 'Huge', px: 96, weight: 500, bold: 600 },
};

/** Font sizes in pixels a text, note, shape or table may take besides the named sizes. */
export const TEXT_SIZE_PIXEL_RANGE = { min: 8, max: 400 } as const;

/** A named text size, or a font size in pixels within {@link TEXT_SIZE_PIXEL_RANGE}. */
export type BoardTextSize = TextSize | number;

/** The named size a size is drawn like: itself, or for a pixel size the largest named size at or below it (else small). */
export function namedTextSize(size: BoardTextSize): TextSize {
  return typeof size === 'string' ? size : (TEXT_SIZES.findLast((name) => TEXT_SIZE_STYLES[name].px <= size) ?? 'small');
}

/** The px and weights a size is set in: a pixel size takes the weights of the largest named size not above it. */
export function textStyleForSize(size: BoardTextSize): { px: number; weight: number; bold: number } {
  if (typeof size === 'string') return TEXT_SIZE_STYLES[size];
  const { weight, bold } = TEXT_SIZE_STYLES[namedTextSize(size)];
  return { px: size, weight, bold };
}

/**
 * A stored size: a named size as it is, a number rounded and kept within
 * {@link TEXT_SIZE_PIXEL_RANGE} (the name when it is a named size's px);
 * `undefined` for anything else.
 */
export function normalizeBoardTextSize(value: unknown): BoardTextSize | undefined {
  if (typeof value !== 'number') return TEXT_SIZES.find((name) => name === value);
  if (!Number.isFinite(value)) return undefined;
  const px = Math.round(value);
  if (px < TEXT_SIZE_PIXEL_RANGE.min || px > TEXT_SIZE_PIXEL_RANGE.max) return undefined;
  return TEXT_SIZES.find((name) => TEXT_SIZE_STYLES[name].px === px) ?? px;
}

/** Line height of every text, as a multiple of the font size. */
export const TEXT_LINE_HEIGHT = 1.35;

export const TEXT_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type TextAlign = (typeof TEXT_ALIGNMENTS)[number];

/** Outlines of a shape. */
export const SHAPE_KINDS = [
  'rect',
  'rounded',
  'ellipse',
  'diamond',
  'pill',
  'hexagon',
  'parallelogram',
  'database',
  'queue',
  'document',
  'cloud',
  'person',
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export const SHAPE_KIND_LABELS: Readonly<Record<ShapeKind, string>> = {
  rect: 'Rectangle',
  rounded: 'Square',
  ellipse: 'Circle',
  diamond: 'Diamond',
  pill: 'Pill',
  hexagon: 'Hexagon',
  parallelogram: 'Parallelogram',
  database: 'Database',
  queue: 'Queue',
  document: 'Document',
  cloud: 'Cloud',
  person: 'Person',
};

/** Sides of a box an arrow may attach to. */
export const ARROW_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type ArrowSide = (typeof ARROW_SIDES)[number];

/**
 * The side an arrow end keeps to: an edge of what it joins or, when that is
 * a screen sketch, one of its parts, named by its words or else by its tag
 * (`"Email"`, `"img"`, `"img 2"`).
 */
export type ArrowEndSide = ArrowSide | (string & {});

/** The edge `side` names, if it names one. */
export function findArrowSide(side: ArrowEndSide | undefined): ArrowSide | undefined {
  return ARROW_SIDES.find((edge) => edge === side);
}

/** The part of a screen sketch `side` names, if it names no edge. */
export function arrowPartSide(side: ArrowEndSide | undefined): string | undefined {
  return side === undefined || findArrowSide(side) !== undefined ? undefined : side;
}

/** Legacy arrow-head modes (`head`): which ends get an arrowhead. */
export const ARROW_HEAD_MODES = ['end', 'both', 'none'] as const;
export type ArrowHeadMode = (typeof ARROW_HEAD_MODES)[number];

/** What one end of an arrow looks like (`heads`). */
export const ARROW_HEAD_KINDS = ['none', 'arrow', 'circle'] as const;
export type ArrowHeadKind = (typeof ARROW_HEAD_KINDS)[number];

/** The heads each legacy mode stands for: `[start, end]`. */
export const ARROW_HEADS_BY_MODE: Readonly<Record<ArrowHeadMode, readonly [ArrowHeadKind, ArrowHeadKind]>> = {
  end: ['none', 'arrow'],
  both: ['arrow', 'arrow'],
  none: ['none', 'none'],
};

/** Section layouts the page keeps tidy. */
export const SECTION_LAYOUTS = ['rows', 'columns'] as const;
export type SectionLayout = (typeof SECTION_LAYOUTS)[number];

/** Kinds of artifact a link card can point at; picks the card's icon. */
export const LINK_KINDS = ['whiteboard', 'design', 'design-system', 'slides', 'doc', 'sheet', 'dashboard', 'motion', 'web'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const LINK_KIND_LABELS: Readonly<Record<LinkKind, string>> = {
  whiteboard: 'Whiteboard',
  design: 'Design',
  'design-system': 'Design system',
  slides: 'Slide deck',
  doc: 'Doc',
  sheet: 'Spreadsheet',
  dashboard: 'Dashboard',
  motion: 'Motion',
  web: 'Web page',
};

/** Looks an SVG drawing can be drawn in (`style`). */
export const DRAWING_STYLES = ['watercolor', 'comic', 'draft', 'paper', 'blueprint', 'marker', 'plain'] as const;
export type DrawingStyle = (typeof DRAWING_STYLES)[number];
/** A `style` value the format keeps: a lowercase slug, so a look added later survives older peers. */
export const DRAWING_STYLE_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

/** Default size of a link card. */
export const LINK_CARD_SIZE = { w: 320, h: 56 } as const;
/** Size of a card of one of the board's pages (`look: "page"`), and the height of its picture. */
/** What a card to a top-level page says under its name, and what one to a deleted page is called. */
export const PAGE_CARD_TOP_LEVEL = 'Page';
export const DELETED_PAGE_NAME = 'Deleted page';

export const PAGE_CARD_SIZE = { w: 240, h: 176, picture: 116 } as const;

/** The size a link card is drawn at. */
export function linkCardSize(link: Pick<LinkElement, 'look' | 'preview'>): { w: number; h: number } {
  if (link.preview) return { w: link.preview.w, h: link.preview.h };
  return link.look === 'page' ? { w: PAGE_CARD_SIZE.w, h: PAGE_CARD_SIZE.h } : { ...LINK_CARD_SIZE };
}

/** Element types that may be rotated (`turn`). */
export const ROTATABLE_ELEMENT_TYPES = ['note', 'text', 'shape', 'image', 'stroke', 'sticker', 'link'] as const;

/** The special sticker art that draws the placer's avatar (a vote). */
export const FACE_STICKER_ART = 'face';

/* -------------------------------------------------------------------------- */
/* Elements                                                                   */
/* -------------------------------------------------------------------------- */

export type ElementId = string;

/** Who wrote an element: absent for people, `agent` for the agent. */
export type ElementAuthor = 'agent';

/** Fields every element may carry. */
export interface ElementBase {
  id: ElementId;
  /** Rotation in whole degrees, in (-180, 180]; only on rotatable types, never 0. */
  turn?: number;
  /** Locked elements cannot be moved, deleted, restyled or grouped. */
  locked?: true;
  /** Group ids, innermost first; at most {@link MAX_ELEMENT_GROUPS}. */
  groups?: string[];
}

/** Authorship stamps: the agent marks what it wrote. */
export interface Authorship {
  /** `agent` when the agent wrote the element. */
  by?: ElementAuthor;
  /** 8 hex digits identifying the agent's wording, so edits by people show. */
  words?: string;
}

/** Text styling shared by notes, shapes and tables. */
export interface TextStyle {
  size?: BoardTextSize;
  /** Text color; by default the renderer picks a readable one for the fill. */
  ink?: InkColor;
  textAlign?: TextAlign;
}

/** A position and size. */
export interface BoxGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A sticky note (people's notes; the agent uses yellow rounded shapes). */
export interface NoteElement extends ElementBase, Authorship, BoxGeometry, TextStyle {
  type: 'note';
  color: FillColor;
  /** Limited Markdown (see `text/markup.ts`). */
  text: string;
  /** Tilt in degrees, ±{@link MAX_NOTE_TILT}. */
  tilt: number;
  /** Display name of the person who wrote it. */
  author?: string;
  /** Id of the person who wrote it. */
  authorId?: string;
}

/** A box with an outline and text. */
export interface ShapeElement extends ElementBase, Authorship, BoxGeometry, TextStyle {
  type: 'shape';
  kind: ShapeKind;
  color: FillColor;
  /** Outline color; none by default. */
  stroke?: InkColor;
  /** No fill (needs a stroke). */
  hollow?: true;
  /** The stroke keeps its exact color in both themes. */
  solid?: true;
  text: string;
}

/** A titled section that holds other elements. */
export interface ContainerElement extends ElementBase, Authorship, BoxGeometry {
  type: 'container';
  color: FillColor;
  /** The title, drawn above the box. */
  text: string;
  /** Optional layout the page keeps when items are added. */
  lay?: SectionLayout;
}

/** Text without a box. */
export interface TextElement extends ElementBase, Authorship {
  type: 'text';
  x: number;
  y: number;
  text: string;
  size: BoardTextSize;
  color: InkColor;
  /** Wrap width; the text does not wrap without it. */
  wrap?: number;
  textAlign?: TextAlign;
  /** Shown while the text is empty; one plain line. */
  placeholder?: string;
}

/** A freehand stroke. */
export interface StrokeElement extends ElementBase {
  type: 'stroke';
  x: number;
  y: number;
  /** Flat `[x0, y0, x1, y1, …]`, relative to `x, y`. */
  points: number[];
  color: InkColor;
  /** Pen width, 1–40 (a highlighter's up to 400). */
  width: number;
  /** Pen pressure: one base-36 digit per point, the width factor there (see `stroke-widths.ts`). Never with a brush. */
  widths?: string;
  /** What it was drawn with; none is a plain pen line. */
  brush?: StrokeBrush;
  /** A highlighter's host and where both were, as a sticker's (see {@link StickerOn}). */
  on?: StickerOn;
  /** How a pencil, marker or watercolor stroke's paint is laid down again (see `stroke-replay.ts`). */
  wet?: StrokeReplay;
}

/**
 * The recipe a brush stroke's paint is replayed from: its samples (packed
 * text), the brush size and seed, the zoom it was drawn at and the box the
 * samples fill. Optional parts describe pen input and cut pieces.
 */
export interface StrokeReplay {
  points: string;
  size: number;
  seed: number;
  zoom: number;
  pen?: true;
  box: [number, number, number, number];
  count: number;
  joins?: string;
  cut?: [number, number];
  part?: [number, 0 | 1];
}

/** One end of an arrow: an element id or a free point. */
export type ArrowEnd = ElementId | readonly [number, number];

/**
 * A manual route: the first axis (`h` or `v`) then alternating offsets.
 * The first ceil(n/2) values are relative to the start box center, the rest
 * to the end box center.
 */
export type ArrowBends = readonly ['h' | 'v', ...number[]];

/** An arrow between two elements or points. */
export interface ArrowElement extends ElementBase, Authorship {
  type: 'arrow';
  from: ArrowEnd;
  to: ArrowEnd;
  fromSide?: ArrowEndSide;
  toSide?: ArrowEndSide;
  /** Offset of the middle segment of an elbow route. */
  jog?: number;
  bends?: ArrowBends;
  /**
   * A line straight between its ends instead of an elbow route: 0 is
   * straight, otherwise it curves to the left (+) or right (−) of the way it
   * runs by this share of the distance between its ends. Only counts without
   * `bends`.
   */
  bow?: number;
  /** Chord fraction under the curve handle. Defaults to one half. */
  bowAt?: number;
  /** Line thickness, 1–6; the default line without. */
  weight?: number;
  head: ArrowHeadMode;
  /** Exact end styles `[start, end]`; wins over `head`. */
  heads?: readonly [ArrowHeadKind, ArrowHeadKind];
  dash: boolean;
  /** Dashes travel along a dashed line in the arrow's direction; only kept with `dash: true`. */
  flow?: true;
  color: InkColor;
  label?: string;
}

/** How an image is cropped inside its frame (cover fit, then zoom and pan). */
export interface ImageCrop {
  /** 1–50. */
  zoom: number;
  /** Pan, 0–1 (0.5 is centered). */
  x: number;
  y: number;
}

/** An image, an agent drawing (SVG) or an uploaded video's poster. */
export interface ImageElement extends ElementBase, BoxGeometry {
  type: 'image';
  /** `/_blob/<id>`, a small inline raster, or a base64 SVG drawing. */
  src: string;
  crop?: ImageCrop;
  /** `/_blob/<id>` of an uploaded video; the image is its poster. */
  video?: string;
  /** What the image links to: a web page, an element of the board or an artifact (as a link card's `href`). */
  href?: string;
  /** How an SVG drawing is drawn; only SVG drawings carry it. */
  style?: string;
  /** What screen readers say for it (one line, at most 500 characters). */
  alt?: string;
  /**
   * A screen sketch: the markup it is drawn from. It is stored with its
   * width only; the board draws the picture (`src`), its height and its
   * words when it reads the board.
   */
  sketch?: string;
  /** The words written over a drawn sketch, where the drawing puts them. */
  sketchWords?: readonly SketchWord[];
  /** The size a sketch was drawn at (its words scale with the element). */
  sketchAt?: { w: number; h: number };
  /** Why a sketch is not drawn, or (on a picture) that a sketch was dropped for it. */
  sketchWhy?: string;
  by?: ElementAuthor;
  /** Strokes drawn on an SVG drawing, by key (see {@link DrawingStroke}); only SVG drawings carry them. */
  brushed?: Readonly<Record<string, DrawingStroke>>;
  /** Shapes of an SVG drawing given another fill: shape key to `"<fill before> <fill now>"`. */
  recolored?: Readonly<Record<string, string>>;
  /** The drawing's strokes and fills are kept but not shown; only with `brushed` or `recolored`. */
  brushedOff?: true;
}

/** What a stroke on a drawing does: an ink line, a crayon line, a broad fill stroke, or rubbing out. */
export const DRAWING_STROKE_TOOLS = ['line', 'pencil', 'fill', 'away'] as const;
export type DrawingStrokeTool = (typeof DRAWING_STROKE_TOOLS)[number];

/** The drawing styles a stroke on a drawing is drawn for. */
export const DRAWING_STROKE_STYLES = ['watercolor', 'marker', 'draft', 'comic', 'paper', 'blueprint'] as const;
export type DrawingStrokeStyle = (typeof DRAWING_STROKE_STYLES)[number];

/** The styles whose strokes are laid in wet paint. */
export function isWetDrawingStyle(style: DrawingStrokeStyle): boolean {
  return style === 'watercolor' || style === 'marker' || style === 'draft';
}

/**
 * One stroke drawn on a drawing. Its samples (`points`, packed as a replay
 * recipe's, see `stroke-replay.ts`) are in the drawing's viewBox units;
 * `unit` is the drawing's longer side over 800 and `zoom` the screen pixels
 * per viewBox unit it was drawn at. An `away` stroke rubs out the strokes
 * before it, and the drawing itself unless it `spares` it; `layer` keeps a
 * stroke to one layer of a layered drawing.
 */
export interface DrawingStroke {
  tool: DrawingStrokeTool;
  style: DrawingStrokeStyle;
  /** Size step: 0 thin, 1 medium, 2 thick. */
  size: 0 | 1 | 2;
  /** `ink` (the drawing's pen) or `#rrggbb`. */
  color: string;
  unit: number;
  zoom: number;
  seed: number;
  points: string;
  pen?: true;
  spares?: true;
  behind?: string;
  joins?: string;
  layer?: string;
}

/**
 * Where a sticker (or a highlighter) sits on its host:
 * `[hostId, hostX, hostY, stickerX, stickerY, offX?, offY?]`. When the host
 * moved and the sticker did not, the sticker follows.
 */
export type StickerOn =
  | readonly [ElementId, number, number, number, number]
  | readonly [ElementId, number, number, number, number, number, number];

/**
 * A vote attached to the row identity. A pending vote can leave off the
 * column (defaults to the last one) and offsets until the table is laid out.
 */
export type StickerCell =
  | readonly [ElementId, string]
  | readonly [ElementId, string, string]
  | readonly [ElementId, string, string, number, number];

/**
 * A sticker: an emoji or icon from the catalog, the placer's face (a vote),
 * or a picture it carries itself: hand-drawn lines (`title` + `strokes`) or
 * pixels (`title` + `grid`). A sticker with a picture has no `art`.
 */
export interface StickerElement extends ElementBase, BoxGeometry, StickerDrawingSlots {
  type: 'sticker';
  /** The emoji shown when the art is unknown, and read by screen readers. */
  glyph: string;
  /** A catalog key, or {@link FACE_STICKER_ART}. */
  art?: string;
  /** Who placed it (a face sticker shows this person). */
  authorId?: string;
  on?: StickerOn;
  cell?: StickerCell;
}

/** A small live web page in a sealed sandbox. */
/** What an embed may do with its board: read it, or read and change it. */
export type EmbedBoardAccess = 'read' | 'change';

/** The values of {@link EmbedBoardAccess}. */
export const EMBED_BOARD_ACCESS: readonly EmbedBoardAccess[] = ['read', 'change'];

export interface HtmlElement extends ElementBase, BoxGeometry {
  type: 'html';
  html: string;
  /** Shared state the embed saved (`boardEmbed.save`), JSON text. */
  state?: string;
  /** Whether the embed's script sees the board (`read`) and may also change it (`change`). */
  board?: EmbedBoardAccess;
  by?: ElementAuthor;
}

/** An embed's access to its board, or `undefined` for any other element and an embed without it. */
export function embedBoardAccess(element: BoardElement | undefined): EmbedBoardAccess | undefined {
  if (element?.type === 'link') return element.preview?.page === true ? 'change' : undefined;
  return element?.type === 'html' ? element.board : undefined;
}

/** Shared countdown fields. */
export interface TimerFields {
  durationMs: number;
  /** When it ends (epoch ms) while running; `null` when paused or stopped. */
  endsAt: number | null;
  /** Time left while paused. */
  remainingMs: number;
}

/** A timer placed on the board. */
export interface TimerElement extends ElementBase, TimerFields {
  type: 'timer';
  x: number;
  y: number;
}

/** A card linking to an element of the same board, another artifact (or a place in it) or a web page. */
export interface LinkElement extends ElementBase {
  type: 'link';
  x: number;
  y: number;
  /** `#element=<id>`, `#page-<id>`, `open-artifacts://artifact/<id>` (optionally `#<place>`) or an `http(s)` URL. */
  href: string;
  title?: string;
  kind?: LinkKind;
  /** `page`: a card of one of the board's pages (`href` `#page-<id>`), showing a picture of it. */
  look?: 'page';
  /**
   * A host-confirmed artifact displayed in place of its card. Editing still requires access to it.
   * `page`: the person connected it to the board, so the page shown can read the board and, for people
   * who can edit, change it.
   */
  preview?: { w: number; h: number; editable: boolean; page?: true };
}

/** One column of a table. */
export interface TableColumn {
  /** Sort key. */
  at?: number;
  /** Width, 48–800. */
  w?: number;
}

/** One row of a table: its sort key and its cells by column id. */
export type TableRow = { at?: number } & { [columnId: string]: string | number | undefined };

/** Cell backgrounds of a table: `{ [rowId]: { [columnId]: color } }`. */
export type TableFills = Record<string, Record<string, FillColor>>;

/** Column alignments of a table by column id; `""` is a column that follows the table's `textAlign`. */
export type TableAligns = Record<string, TextAlign | ''>;

/** Heat maps of a table: a color per column and per row, tinting its numbers by value. */
export interface TableHeat {
  cols?: Record<string, FillColor>;
  rows?: Record<string, FillColor>;
}

/** A table. Rows and columns are keyed so concurrent edits merge. */
export interface TableElement extends ElementBase, Authorship, TextStyle {
  type: 'table';
  x: number;
  y: number;
  cols: Record<string, TableColumn>;
  rows: Record<string, TableRow>;
  /** The first row is a bold header. */
  head: boolean;
  /** Header fill. */
  color: FillColor;
  fills?: TableFills;
  heat?: TableHeat;
  aligns?: TableAligns;
}

/** Every element. */
export type BoardElement =
  | NoteElement
  | ShapeElement
  | ContainerElement
  | TextElement
  | StrokeElement
  | ArrowElement
  | ImageElement
  | StickerElement
  | HtmlElement
  | TimerElement
  | LinkElement
  | TableElement;

export type ElementType = BoardElement['type'];

export const ELEMENT_TYPES = [
  'note',
  'shape',
  'container',
  'text',
  'stroke',
  'arrow',
  'image',
  'sticker',
  'html',
  'timer',
  'link',
  'table',
] as const satisfies readonly ElementType[];

/** The element of a given type. */
export type ElementOf<T extends ElementType> = Extract<BoardElement, { type: T }>;

/** An element as stored: no `id` (the document path carries it). */
export type StoredElement = DistributiveOmit<BoardElement, 'id'>;

/** `Omit` over each member of a union. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Elements that are boxes: they have a frame, can hold stickers and anchor arrows. */
export type BoxElement = NoteElement | ShapeElement | ImageElement | TextElement | ContainerElement | StickerElement | HtmlElement | TimerElement | LinkElement | TableElement;

/* -------------------------------------------------------------------------- */
/* Board-level records                                                        */
/* -------------------------------------------------------------------------- */

/** A custom ink color added by someone, shared by the board. */
export interface BoardInk {
  /** `#rrggbb`, lower-case. */
  color: HexColor;
  /** When it was added (epoch ms); oldest are dropped first. */
  at: number;
}

/**
 * The agent's claim on part of the board: an area, the ids it will change,
 * or both. Everyone sees it until the agent deletes it (or it expires).
 */
export interface ClaimedArea {
  /** The claim key from the asker's view context. */
  key: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  ids?: ElementId[];
  /** The page its area is on (left out: the first page). */
  page?: PageId;
}

/** The board's content, in drawing order (back to front). */
export interface BoardContent {
  /** Fingerprints of generated meeting items. Kept through edits and page changes. */
  meeting?: import('./meeting-records.ts').MeetingState;
  elements: BoardElement[];
  timer?: TimerFields;
  inks?: BoardInk[];
  claimed?: ClaimedArea[];
  /**
   * The style people pinned for the agent's next drawings (`board/style`);
   * `false` once unpinned on this page. Not part of undo: content put back
   * from history keeps the pin as it is now.
   */
  pinnedStyle?: DrawingStyle | false;
  /** Snap to grid for everyone (`board/grid`): moved items and new notes line up with the grid and their neighbours, and notes go down straight. */
  snap?: boolean;
  /** The board's pages (`board/pages`); left out on a board that never had more than one. */
  pages?: BoardPage[];
  /** The page of each element not on the first page. */
  paged?: Record<ElementId, PageId>;
}

/** A whole board as the editor holds it. */
export interface Board {
  title: string;
  content: BoardContent;
}

/* -------------------------------------------------------------------------- */
/* Small predicates                                                           */
/* -------------------------------------------------------------------------- */

const BOX_TYPES: ReadonlySet<ElementType> = new Set(['note', 'shape', 'image', 'text', 'container', 'sticker', 'html', 'timer', 'link', 'table']);
const ROTATABLE: ReadonlySet<ElementType> = new Set(ROTATABLE_ELEMENT_TYPES);

/** True for elements with a frame (everything but strokes and arrows). */
export function isBoxElement(element: BoardElement): element is BoxElement {
  return BOX_TYPES.has(element.type);
}

/** Boxes that draw a frame: not embeds or stickers. */
export function isFramedBoxElement(element: BoardElement): element is BoxElement {
  return isBoxElement(element) && element.type !== 'html' && element.type !== 'sticker';
}

/** True when the element type can be rotated. */
export function isRotatableElement(element: Pick<BoardElement, 'type'>): boolean {
  return ROTATABLE.has(element.type);
}

/** An arrow's bow when it is drawn by it (a bow counts only without bends). */
export function arrowBow(arrow: Pick<ArrowElement, 'bends' | 'bow'>): number | undefined {
  return arrow.bends === undefined ? arrow.bow : undefined;
}

/** How an arrow runs between its ends: routed round corners, straight, or curved. */
export type ArrowRoute = 'elbow' | 'straight' | 'curved';

/** Arrow routes in the order they are offered. */
export const ARROW_ROUTES: readonly ArrowRoute[] = ['elbow', 'straight', 'curved'];

/** The bow a curved arrow takes when it is made curved. */
export const CURVED_ARROW_BOW = -0.22;

/** How the arrow runs now. */
export function arrowRoute(arrow: Pick<ArrowElement, 'bends' | 'bow'>): ArrowRoute {
  const bow = arrowBow(arrow);
  return bow === undefined ? 'elbow' : bow === 0 ? 'straight' : 'curved';
}

/** The bow that makes an arrow run this way (`undefined`: the elbow route). */
export function arrowRouteBow(route: ArrowRoute): number | undefined {
  return route === 'elbow' ? undefined : route === 'straight' ? 0 : CURVED_ARROW_BOW;
}

/** The element's rotation in degrees (0 for types that do not rotate). */
export function elementTurn(element: BoardElement | undefined): number {
  return element !== undefined && isRotatableElement(element) ? (element.turn ?? 0) : 0;
}

/** The angle the element is drawn at, degrees: its turn, plus a note's tilt. */
export function shownTurn(element: BoardElement | undefined): number {
  return elementTurn(element) + (element?.type === 'note' ? element.tilt : 0);
}

/** True when the element is locked. */
export function isElementLocked(element: BoardElement | undefined): boolean {
  return element?.locked === true;
}

/** The arrow's end styles `[start, end]`. */
export function arrowHeads(arrow: Pick<ArrowElement, 'head' | 'heads'>): readonly [ArrowHeadKind, ArrowHeadKind] {
  return arrow.heads ?? ARROW_HEADS_BY_MODE[arrow.head];
}

/** The `head` / `heads` fields for given end styles. */
export function arrowHeadFields(heads: readonly [ArrowHeadKind, ArrowHeadKind]): Pick<ArrowElement, 'head' | 'heads'> {
  return { head: heads[0] === 'arrow' ? 'both' : heads[1] === 'arrow' ? 'end' : 'none', heads };
}

/** The arrow's ends in reading direction (an arrow drawn backwards reads from its head). */
export function arrowDirectedEnds(arrow: ArrowElement): { from: ArrowEnd; to: ArrowEnd } {
  return arrowFlowsBackward(arrow) ? { from: arrow.to, to: arrow.from } : { from: arrow.from, to: arrow.to };
}

/** An arrow's line styles as people pick them: a plain line, still dashes, moving dashes. */
export const ARROW_LINE_STYLES = ['solid', 'dashed', 'flowing'] as const;
export type ArrowLineStyle = (typeof ARROW_LINE_STYLES)[number];

/** The arrow's line style. */
export function arrowLineStyle(arrow: Pick<ArrowElement, 'dash' | 'flow'>): ArrowLineStyle {
  return arrow.dash ? (arrow.flow === true ? 'flowing' : 'dashed') : 'solid';
}

/** The arrow with a line style: `dash` and `flow` written, the arrow itself when it has that style already. */
export function withArrowLineStyle(arrow: ArrowElement, style: ArrowLineStyle): ArrowElement {
  if (arrowLineStyle(arrow) === style) return arrow;
  const { flow: _flow, ...rest } = arrow;
  return { ...rest, dash: style !== 'solid', ...(style === 'flowing' ? { flow: true as const } : {}) };
}

/** True when any of the elements is a flowing arrow. */
export function hasFlowingArrow(elements: readonly BoardElement[]): boolean {
  return elements.some((element) => element.type === 'arrow' && element.dash && element.flow === true);
}

/**
 * True when a flowing arrow's dashes travel from its `to` end back to its
 * `from` end: the line is drawn from `from` to `to`, and an arrow whose head
 * sits only at the start reads (and flows) the other way.
 */
export function arrowFlowsBackward(arrow: Pick<ArrowElement, 'head' | 'heads'>): boolean {
  const [start, end] = arrowHeads(arrow);
  return start === 'arrow' && end !== 'arrow';
}

/** The element ids an arrow attaches to. */
export function arrowEndIds(arrow: Pick<ArrowElement, 'from' | 'to'>): ElementId[] {
  return [arrow.from, arrow.to].filter((end): end is ElementId => typeof end === 'string');
}

/** True when both ends name the same element, or free points within {@link MIN_ELEMENT_SIZE}. */
export function sameArrowEnd(a: ArrowEnd, b: ArrowEnd): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  return Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_ELEMENT_SIZE;
}

/** Moves a free arrow end; an attached end stays. */
export function offsetArrowEnd(end: ArrowEnd, dx: number, dy: number): ArrowEnd {
  return typeof end === 'string' ? end : [end[0] + dx, end[1] + dy];
}

/** Wraps degrees into (-180, 180], rounded to whole degrees. */
export function normalizeTurnDegrees(degrees: unknown): number {
  if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return 0;
  const wrapped = ((Math.round(degrees) % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

/** The element with a new rotation (omitted when 0), keeping `locked` and `groups` last. */
export function withElementTurn<T extends BoardElement>(element: T, degrees: number): T {
  const { turn: _turn, locked, groups, ...rest } = element;
  const turn = normalizeTurnDegrees(degrees);
  return {
    ...rest,
    ...(turn !== 0 ? { turn } : {}),
    ...(locked !== undefined ? { locked } : {}),
    ...(groups !== undefined ? { groups } : {}),
  } as T;
}

/** True when an embed's HTML reached the cap (so its tail, and maybe its script, was cut). */
export function isHtmlAtCharLimit(element: HtmlElement): boolean {
  return element.html.length >= MAX_HTML_CHARS && [...element.html].length >= MAX_HTML_CHARS;
}

/** The plain text an element shows, for search, outlines and screen readers. */
export function elementPlainText(element: BoardElement, tableHeader?: (table: TableElement) => string[]): string {
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'container':
    case 'text':
      return element.text;
    case 'arrow':
      return element.label ?? '';
    case 'sticker':
      return element.glyph;
    case 'link':
      return element.title ?? '';
    case 'table':
      return (tableHeader?.(element) ?? []).filter((cell) => cell !== '').join(', ');
    case 'image':
    case 'stroke':
    case 'html':
    case 'timer':
      return '';
  }
}

/** A fill color for a new note by its author: stable per person, never white. */
export function noteColorForAuthor(authorId: string): NoteColor {
  let hash = 0;
  for (let index = 0; index < authorId.length; index++) hash = (hash * 31 + authorId.charCodeAt(index)) >>> 0;
  const colors = NOTE_COLORS.filter((color) => color !== 'white');
  return colors[hash % colors.length] ?? 'yellow';
}

let elementIdCounter = 0;

/** A fresh element id for things people make: base36 time, a counter and randomness. */
export function createElementId(): ElementId {
  elementIdCounter = (elementIdCounter + 1) % 1296;
  const random = Math.floor(Math.random() * 46656)
    .toString(36)
    .padStart(3, '0');
  return `${Date.now().toString(36)}-${elementIdCounter.toString(36).padStart(2, '0')}${random}`;
}

/** Ids of the elements, minus the locked ones. */
export function withoutLockedIds(elements: readonly BoardElement[], ids: ReadonlySet<ElementId>): ReadonlySet<ElementId> {
  const locked = new Set(elements.flatMap((element) => (ids.has(element.id) && isElementLocked(element) ? [element.id] : [])));
  return locked.size === 0 ? ids : new Set([...ids].filter((id) => !locked.has(id)));
}

/** {@link withoutLockedIds}, unless that leaves nothing (then every id). */
export function withoutLockedIdsUnlessAll(elements: readonly BoardElement[], ids: ReadonlySet<ElementId>): ReadonlySet<ElementId> {
  const unlocked = withoutLockedIds(elements, ids);
  return unlocked.size > 0 ? unlocked : ids;
}

/** Drops the agent's authorship stamps (a copy is the copier's). */
export function omitAuthorshipFields<T extends BoardElement>(element: T): T {
  const { by: _by, words: _words, ...rest } = element as T & Authorship;
  return rest as T;
}

/** The fields a copy keeps: no authorship, no lock (and a locked element's groups go too). */
export function copyableElementFields<T extends BoardElement>(element: T): T {
  const { locked, ...rest } = omitAuthorshipFields(element) as T & { locked?: true };
  if (locked === true) delete (rest as { groups?: string[] }).groups;
  return rest as T;
}
