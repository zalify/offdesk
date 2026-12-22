/**
 * The in-memory slide model.
 *
 * A slide file is one `<section>` written in a closed HTML/CSS subset. The
 * compiler turns it into the typed tree below and the serializer writes the
 * tree back as the same subset, so the editor edits data, never a DOM. The
 * tree mirrors the markup one element to one node: a node's position in its
 * parent's `children` is its position in the file, which is what keeps paint
 * order (source order) and view-context paths (child indices) trivially in
 * sync with what the agent reads.
 *
 * Styles are kept as normalized declaration strings keyed by property name
 * (`StyleMap`). Values have already been checked against the subset grammar
 * and snapped to its canonical spelling, so the renderer can hand them to the
 * browser as-is and the serializer only has to order them.
 */

import type { VideoLink } from '@openartifactsai/protocol/video-links';
import type { ChartData } from './charts/model.ts';
import type { CssProperty } from './css/properties.ts';
import type { DiagramKind } from './diagram/diagram.ts';
import type { IconName } from './icons.ts';
import type { LineLook, TextColumns, TextTabStop } from './line-looks.ts';
import type { ConnectorHeadSize, ConnectorTurn, ShapeShade, ShapeTextInset } from './shape-geometry.ts';
import type { SlideAdvance, Timing, TransitionDetails } from './timing.ts';

/** Normalized inline style: property → canonical value. */
export type StyleMap = Partial<Record<CssProperty, string>>;

/** Text alignment values supported on blocks, cells, and per-line overrides. */
export type TextAlign = 'left' | 'center' | 'right' | 'justify' | 'start' | 'end';

/** Picture flip axes (`data-flip="x|y|xy"`). */
export type ImageFlip = 'x' | 'y' | 'xy';

/* -------------------------------------------------------------------------- */
/* Motion                                                                      */
/* -------------------------------------------------------------------------- */

/** Entrance / exit effects of a build. */
export const BUILD_EFFECTS = ['fade', 'rise', 'drop', 'left', 'right', 'scale', 'pop'] as const;
export type BuildEffect = (typeof BUILD_EFFECTS)[number];

/** One `data-build-in` / `data-build-out` value. */
export interface BuildSpec {
  effect: BuildEffect;
  /** Step number 1–50; builds without one run in source order after numbered ones. */
  order?: number;
  /** Runs right after the previous step instead of waiting for a click. */
  auto?: boolean;
}

/** How a slide leaves the stage while presenting. */
export const TRANSITIONS = ['fade', 'push', 'magic'] as const;
export type Transition = (typeof TRANSITIONS)[number];

/** `data-fit`: how a squeezed box treats its text. */
export const FIT_MODES = ['shrink', 'none', 'grow'] as const;
export type FitMode = (typeof FIT_MODES)[number];

/* -------------------------------------------------------------------------- */
/* Rich text                                                                   */
/* -------------------------------------------------------------------------- */

/** Inline formatting of a run. Only the subset's inline tags exist. */
export interface Marks {
  /** `<b>` */
  b?: true;
  /** `<span style="font-weight:400">`: regular weight inside bold text. Never with `b`. */
  regular?: true;
  /** `<i>` */
  i?: true;
  /** `<u>` */
  u?: true;
  /** `<sup>` */
  sup?: true;
  /** `<sub>` */
  sub?: true;
  /** `<span data-words="math">`: UnicodeMath expression rendered as MathML and exported as OMML. */
  math?: true;
  /** `<span style="color:…">`, a normalized color. */
  color?: string;
  /** `<a href>`, http(s), mailto:, or internal slide jump (`#id`, `next`, `previous`, `first`, `last`). */
  href?: string;
  /** `<span data-words style>`: type a person set on these words (see {@link WORDS_LOOK_PROPERTIES}). */
  look?: WordsLook;
}

/**
 * The CSS properties a `<span data-words>` keeps as the look of its words.
 * `text-decoration-line` is kept only as `line-through`.
 */
export const WORDS_LOOK_PROPERTIES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'text-decoration-line',
  'background',
  'font-variant-caps',
  'text-shadow',
] as const;
export type WordsLookProperty = (typeof WORDS_LOOK_PROPERTIES)[number];
export type WordsLook = Partial<Record<WordsLookProperty, string>>;

/** The way text runs on a line. */
export type TextDirection = 'ltr' | 'rtl';

/**
 * A run of text with one set of marks. A line break (`<br>`) is a `\n` in the
 * text. Adjacent runs never have equal marks (the compiler and every edit
 * re-normalize), so equality of `Run[]` is equality of the rich text.
 */
export interface Run {
  text: string;
  marks?: Marks;
}

/* -------------------------------------------------------------------------- */
/* Nodes                                                                       */
/* -------------------------------------------------------------------------- */

/** Fields every element node has. */
export interface NodeBase {
  /** The element's own `id` attribute, when written. */
  id?: string;
  /** Normalized inline style. */
  style: StyleMap;
  /** `data-build-in` (pinned children of the section only). */
  buildIn?: BuildSpec;
  /** `data-build-out` (pinned children of the section only). */
  buildOut?: BuildSpec;
  /** `data-timing`: presentation animation / step timing (or `'none'` to turn off). */
  timing?: Timing;
  /** `data-href`: object-level hyperlink (web, mailto:, or internal slide jump). */
  link?: string;
  /** `data-keep-ratio`: lock aspect ratio when resizing. */
  keepRatio?: boolean;
  /** `data-not-shown`: safe inert markup preserved across editor saves. */
  notShown?: string;
  /** `data-diagram-level`: indentation level of a step inside an editable diagram. */
  diagramLevel?: number;
  /** `data-fit`, when not the default `shrink`. */
  fit?: Exclude<FitMode, 'shrink'>;
  /** `data-locked`: held in place in the editor, with everything inside it (see `locks.ts`). */
  locked?: true;
  /**
   * In a slide read from a source deck: the element of the source file this
   * node was read from (its place in document order, see `source.ts`), so an
   * edit can be written back into that element. Never written to a file.
   */
  origin?: number;
}

/** Block text tags. */
export const TEXT_TAGS = ['h1', 'h2', 'h3', 'p'] as const;
export type TextTag = (typeof TEXT_TAGS)[number];

/** `<h1>`…`<h3>` and `<p>`: one block of rich text. */
export interface TextNode extends NodeBase {
  kind: 'text';
  tag: TextTag;
  runs: Run[];
  /** `lang`, canonical, when it differs from the slide's. */
  lang?: string;
  /** `dir`, when it differs from the slide's direction. */
  dir?: TextDirection;
  /** `data-space`: extra space in px between explicit line breaks (`\n`). */
  lineSpaces?: number[];
  /** `data-lines`: per-line overrides (alignment, indent, markers, build step). */
  lineLooks?: Array<LineLook | null>;
  /** `data-columns`: multi-column text flow. */
  columns?: TextColumns;
  /** `data-tabs`: explicit tab stops. */
  tabs?: TextTabStop[];
  /** `data-starter`: placeholder box waiting for first typed text. */
  starter?: true;
}

/** One `<li>`. Items are plain: no style of their own beyond the list's {@link ItemMargin}. */
export interface ListItem {
  runs: Run[];
  /** How far in a nested item sits: 1–8 (absent: the list's own level). */
  level?: number;
}

/** The `margin` every `<li>` of a list gives itself alike, in px (0 or more, not both 0). */
export interface ItemMargin {
  top: number;
  bottom: number;
}

/** `<ul>` / `<ol>` of plain items; an item may sit nested up to eight levels in. */
export interface ListNode extends NodeBase {
  kind: 'list';
  tag: 'ul' | 'ol';
  items: ListItem[];
  /** `<ol start>`: the number of the first item. */
  start?: number;
  /** `<ol reversed>`: the items count down. */
  reversed?: true;
  /** Explicit styling for each nested level, counted from the outer list at zero. */
  levels?: Record<number, StyleMap>;
  levelTags?: Record<number, 'ul' | 'ol'>;
  markerColors?: Record<number, string>;
  itemMargin?: ItemMargin;
  levelMargins?: Record<number, ItemMargin>;
  /** `lang`, canonical, when it differs from the slide's. A list follows the slide's direction. */
  lang?: string;
  /** `data-space`: extra space in px between items. */
  lineSpaces?: number[];
  /** `data-lines`: per-item look overrides. */
  lineLooks?: Array<LineLook | null>;
  /** `data-columns`: multi-column layout. */
  columns?: TextColumns;
  /** `data-tabs`: tab stops. */
  tabs?: TextTabStop[];
}

/** A block inside a text box: an unstyled paragraph, heading or list. */
export type TextBlock = TextNode | ListNode;

/** `<div data-text>`: several unstyled blocks forming one text box. */
export interface TextBoxNode extends NodeBase {
  kind: 'textbox';
  /** `data-text="N"`: list indent in px. */
  indent?: number;
  blocks: TextBlock[];
  /** `lang`, canonical, when it differs from the slide's. */
  lang?: string;
  /** `dir`, when it differs from the slide's direction. */
  dir?: TextDirection;
  /** `data-space` / `data-lines` / `data-columns` / `data-tabs`. */
  lineSpaces?: number[];
  lineLooks?: Array<LineLook | null>;
  columns?: TextColumns;
  tabs?: TextTabStop[];
}

/** A link to another artifact. Its ordinary child elements are the offline fallback. */
export interface ArtifactCard {
  href: string;
  live?: 'read' | 'edit';
  /** `data-call`: explicit callout / live frame label when set. */
  call?: string;
  /** Original card dimensions to restore when leaving the expanded view. */
  size?: [number, number];
}

/** `<div>`: a flex column (default), flex row, grid, or a `position:relative` host. */
export interface BoxNode extends NodeBase {
  kind: 'box';
  /** `data-group`: selected and moved as one. */
  group?: boolean;
  /** `data-diagram`: editable structured diagram layout kind. */
  diagram?: DiagramKind;
  artifact?: ArtifactCard;
  children: SlideNode[];
}

/** `data-crop="ZOOM X% Y%"` or 4-number `data-crop="ZOOM_X ZOOM_Y X% Y%"` for fill stretch. */
export interface Crop {
  /** 1–50: the picture is scaled by this inside its box (horizontal zoom when `down` is set). */
  zoom: number;
  /** Optional vertical zoom (1–50) when `object-fit: fill` stretches axes independently. */
  down?: number;
  /** object-position x in percent (0–100). */
  x: number;
  /** object-position y in percent (0–100). */
  y: number;
}

/** A clip or sound played in place of a picture. */
export interface VideoSpec {
  /** An uploaded clip (`/_blob/<id>`) or sound file (`project/sound/<name>.mp3|wav`). */
  src?: string;
  /** Or a hosted clip. */
  link?: VideoLink;
  /** `data-video-sound="on"`. */
  sound?: boolean;
  /** `data-video-loop="off"` turns looping off. */
  loop?: boolean;
  /** `data-video-start="click"`: waits for a click while presenting. */
  startOnClick?: boolean;
  /** `data-video-delay`: seconds a self-starting clip waits (≤ 60). */
  delay?: number;
  /** `data-video-still`: where the poster came from (`clip`, or a stamp). */
  still?: string;
  /** `data-video-hidden`: hide the audio icon while presenting. */
  hidden?: boolean;
  /** `data-video-after`: build step after which the clip starts (`1..50` or `'none'`). */
  after?: number | 'none';
  /** `data-video-trim`: playback start/end trim in seconds. */
  trim?: { from: number; to?: number };
}

interface PictureDescription {
  alt?: string;
  decorative?: true;
  /** Description to restore if decoration is switched off. */
  altKept?: string;
}

/** `<img>` (and `<video>`, read as an `<img>` with a clip). */
export interface ImageNode extends NodeBase, PictureDescription {
  kind: 'image';
  /** `/_blob/<id>`, a design-system file, or absent for an empty frame. */
  src?: string;
  crop?: Crop;
  /** `data-flip="x|y|xy"`. */
  flip?: ImageFlip;
  /** `data-outline`: SVG path (0–100% space) clipping the picture. */
  outline?: string;
  /** `data-reflection`: reflection strength 0–100. */
  reflection?: number;
  /** `data-contact-shadow`: contact shadow strength 0–100. */
  contactShadow?: number;
  /** `data-unloaded`: placeholder when media has not yet been uploaded during import. */
  unloaded?: string;
  video?: VideoSpec;
}

/** A table cell carries inline text, alignment, color, padding, and optional span. */
export interface TableCell {
  tag: 'th' | 'td';
  runs: Run[];
  style: StyleMap;
  /** `colspan` (> 1) for merged cells in `<table data-cells>`. */
  colspan?: number;
  /** `rowspan` (> 1) for merged cells in `<table data-cells>`. */
  rowspan?: number;
  /** True for slots covered by a prior merged cell (kept for grid indexing when present). */
  covered?: true;
  /** Per-line overrides inside a rich cell (`data-lines`). */
  lineLooks?: Array<LineLook | null>;
}

/** One `<tr>`. */
export interface TableRow {
  style: StyleMap;
  /** Minimum row height in px (`<tr height="N">` or `style="height:Npx"`). */
  height?: number;
  cells: TableCell[];
}

/** `<table>`: rows of cells; `<table data-cells>` supports merges, `<col>` widths, and per-cell styling. */
export interface TableNode extends NodeBase {
  kind: 'table';
  /** `data-cells`: enables per-cell borders/alignment/typography and merged cells. */
  ownCells?: true;
  /** `<colgroup><col style="width:…">` column widths (px or %). */
  colWidths?: string[];
  rows: TableRow[];
}

/** Inline `<svg>`: one opaque graphic, kept as validated markup. */
export interface SvgNode extends NodeBase, PictureDescription {
  kind: 'svg';
  missingAlt?: true;
  /**
   * The whole `<svg …>…</svg>` element as written, minus its `id`, `style`
   * and `data-*` attributes (those live on the node and are written back by
   * the serializer). Empty when a safety check failed: the source is not kept.
   */
  markup: string;
}

/** `<x-shape kind>` kinds. */
export const SHAPE_KINDS = [
  'rect', 'rounded', 'ellipse', 'diamond', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'line',
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** `<x-shape>`: a filled glyph that fills its box. */
export interface ShapeNode extends NodeBase {
  kind: 'shape';
  shape: ShapeKind;
  /** `outline="M…Z"`: custom 0–100% SVG path (freeform shape). */
  outline?: string;
  /** `lines`: extra stroked interior SVG paths. */
  lines?: string[];
  /** `shades`: extra translucent shaded regions. */
  shades?: ShapeShade[];
  /** `dash`: custom stroke dash pattern in px. */
  dash?: number[];
  /** `text-inset`: padding inside the shape's label region (%). */
  textInset?: ShapeTextInset;
  /** `aria-label`: accessible description for decorative/complex shapes. */
  ariaLabel?: string;
  /** The text belongs to the glyph, and moves, scales and rotates with it. */
  label?: TextBlock;
}

/** `<x-icon name>`. */
export interface IconNode extends NodeBase {
  kind: 'icon';
  name: IconName;
}

/** Arrowheads at one end of a connector. */
export const HEAD_KINDS = ['none', 'open', 'filled', 'dot', 'diamond'] as const;
export type HeadKind = (typeof HEAD_KINDS)[number];

/** How a connector runs between its ends. */
export const ROUTES = ['straight', 'hv', 'vh', 'elbow'] as const;
export type Route = (typeof ROUTES)[number];

/** Corners a flow connector starts from. */
export const CORNERS = ['tl', 'tr', 'bl', 'br'] as const;
export type Corner = (typeof CORNERS)[number];

/** A connector coordinate: px in the host's box, or percent of it. */
export interface Coord {
  value: number;
  unit: 'px' | '%';
}

/** A logical endpoint. Explicit positions are percentages of the target's unrotated box. */
export interface ConnectorTarget {
  id: string;
  position?: readonly [number, number];
}

export interface ConnectorBend {
  along: number;
  across: number;
}

/** `<x-connector>`: a pinned line between two points, or a flow diagonal. */
export interface ConnectorNode extends NodeBase {
  kind: 'connector';
  /** Canvas coordinates; absent for a flow connector. */
  points?: { x1: Coord; y1: Coord; x2: Coord; y2: Coord };
  /** Flow connector: the corner the line starts from. */
  from?: Corner;
  /** Pinned connectors can follow named elements. The four coordinates remain the fallback. */
  startTarget?: ConnectorTarget;
  endTarget?: ConnectorTarget;
  /** Midpoint in a local frame with the start at (0,0) and end at (1,0). */
  bend?: ConnectorBend;
  /** `turn="h|v N [curved] [stops…]"`: orthogonal/curved multi-segment routing. */
  turn?: ConnectorTurn;
  /** `head-size="W [L]"`: arrowhead scale multiplier (0.25–4). */
  headSize?: ConnectorHeadSize;
  /** `dash`: custom stroke dash pattern in px. */
  dash?: number[];
  wasLine?: boolean;
  headStart: HeadKind;
  headEnd: HeadKind;
  route: Route;
}

/** `<x-chart>`: a native editable data chart rendered as SVG and exported as OOXML chart XML. */
export interface ChartNode extends NodeBase {
  kind: 'chart';
  chart: ChartData;
}

/** `<x-embed>`: a small sandboxed page (or code frame calling `frame(...)`). */
export interface EmbedNode extends NodeBase {
  kind: 'embed';
  /** `aria-label`: accessible description for the embed or code frame. */
  ariaLabel?: string;
  /** True when the embed runs a code frame (`frame(...)` + `project/scene.js`). */
  scene?: true;
  /** The page's HTML, as written between the tags. */
  html: string;
}

/** `<hr>`: a line. */
export interface RuleNode extends NodeBase {
  kind: 'rule';
}

/** Every element a slide can hold. */
export type SlideNode =
  | TextNode
  | ListNode
  | TextBoxNode
  | BoxNode
  | ImageNode
  | TableNode
  | SvgNode
  | ShapeNode
  | IconNode
  | ConnectorNode
  | ChartNode
  | EmbedNode
  | RuleNode;

export type NodeKind = SlideNode['kind'];

/* -------------------------------------------------------------------------- */
/* Slide                                                                       */
/* -------------------------------------------------------------------------- */

/** One `<section>`: a slide. */
export interface Slide {
  /** The section's `id`, equal to the file name. */
  id: string;
  /** `data-section`: an outline section starts here (its description). */
  section?: string;
  /** `data-transition`. */
  transition?: Transition;
  /** `data-transition-style`: rich slide transition (12 styles, direction, duration). */
  transitionStyle?: TransitionDetails;
  /** `data-advance`: automatic slide advance delay in seconds while presenting. */
  advance?: SlideAdvance;
  /** `data-loop`: loop presentation back to slide 1 when reaching the end. */
  loop?: true;
  /** `data-not-shown`: slide-level inert preserved markup. */
  notShown?: string;
  /** `hidden`: skipped when presenting and exporting. */
  hidden: boolean;
  /** `lang`: the slide's language, canonical. */
  lang?: string;
  /** `dir="rtl"`: lines, markers, rows and table columns start at the right. */
  dir?: 'rtl';
  /** The section's own style: background, text defaults and the flow root's layout. */
  style: StyleMap;
  /** Children in source order (flow and pinned interleaved). */
  children: SlideNode[];
  /** `<aside>` speaker notes (plain text or lightweight bold/italic/list markdown). */
  notes: string;
  /**
   * `data-flat`: in a source deck, a slide saved with inline styles that no
   * longer follows `project/deck.css` (a slide a person added, or an edit
   * that could not be written into the slide's own markup).
   */
  flat?: boolean;
  /**
   * In a slide read from a source deck: the motion it plays when presenting
   * (animations, transitions and fragments of `project/deck.css`). Read
   * only; never written to a file.
   */
  motion?: SlideMotion;
}

/**
 * Motion of a source slide, by element origin (see {@link NodeBase.origin};
 * 0 is the section). Values are as the sheet wrote them, variables
 * substituted.
 */
export interface SlideMotion {
  /** `animation*` and `transition*` declarations. */
  elements: Record<number, Record<string, string>>;
  /** `@starting-style` declarations: where a transition starts from as the slide appears. */
  starting: Record<number, Record<string, string>>;
  /** In-flow `class="fragment"` elements, in document order, with their `data-fragment-index`. */
  fragments: Array<{ origin: number; index?: number }>;
}

/* -------------------------------------------------------------------------- */
/* Small predicates                                                            */
/* -------------------------------------------------------------------------- */

/** True for a `position:absolute` element (or a pinned connector / embed). */
export function isPinned(node: SlideNode): boolean {
  if (node.kind === 'connector') return node.points !== undefined;
  return node.style.position === 'absolute';
}

/** True for a `position:relative` box: the host of pinned children. */
export function isHost(node: SlideNode): node is BoxNode {
  return node.kind === 'box' && node.style.position === 'relative';
}

/** True for a node that holds text the editor edits in place. */
export function isTextual(node: SlideNode): node is TextNode | ListNode | TextBoxNode {
  return node.kind === 'text' || node.kind === 'list' || node.kind === 'textbox';
}

export function acceptsLabel(node: SlideNode): node is ShapeNode {
  return node.kind === 'shape' && node.shape !== 'line';
}

/** The empty paragraph is an editing surface only. An untouched shape stays empty. */
export function shapeText(node: ShapeNode): TextBlock {
  return node.label ?? { kind: 'text', tag: 'p', style: { 'text-align': 'center' }, runs: [] };
}

export function labelContent(node: ShapeNode, label: TextBlock): ShapeNode {
  if (nodeText(label).trim()) return { ...node, label };
  if (!node.label) return node;
  const blank = { ...node };
  delete blank.label;
  return blank;
}

/** The text controls see the label, the layout controls always see its owner. */
export function textSubject(node: SlideNode): SlideNode {
  return node.kind === 'shape' && node.label ? node.label : node;
}

export function editTextSubject(node: SlideNode, edit: (subject: SlideNode) => SlideNode): SlideNode {
  if (node.kind !== 'shape') return edit(node);
  if (!node.label) return node;
  const next = edit(node.label);
  return next === node.label || (next.kind !== 'text' && next.kind !== 'list') ? node : labelContent(node, next);
}

export function labelProperty(key: string): boolean {
  return /^(?:font-|text-|letter-spacing$|line-height$|color$|background-clip$|-webkit-text-fill-color$|white-space$|word-|list-style|padding-inline-start$|gap$|direction$)/.test(key);
}

/** True when a box paints something (otherwise it is an invisible layout box). */
export function boxPaints(style: StyleMap): boolean {
  return Boolean(
    (style.background && style.background !== 'transparent') ||
      style.border ||
      style['border-top'] ||
      style['border-right'] ||
      style['border-bottom'] ||
      style['border-left'] ||
      style['box-shadow'] ||
      style['backdrop-filter'],
  );
}

/** True for an empty, unpainted flexible box: a spacer. */
export function isSpacer(node: SlideNode): boolean {
  return (
    node.kind === 'box' &&
    node.children.length === 0 &&
    !boxPaints(node.style) &&
    (node.style.flex !== undefined || node.style['flex-grow'] !== undefined)
  );
}

/** The plain text of runs. */
export function runsText(runs: readonly Run[]): string {
  let text = '';
  for (const run of runs) text += run.text;
  return text;
}

/** The plain text of any node (blocks and items joined by line breaks). */
export function nodeText(node: SlideNode): string {
  switch (node.kind) {
    case 'shape':
      return node.label ? nodeText(node.label) : '';
    case 'text':
      return runsText(node.runs);
    case 'list':
      return node.items.map((item) => runsText(item.runs)).join('\n');
    case 'textbox':
      return node.blocks.map((block) => nodeText(block)).join('\n');
    case 'box':
      return node.children.map(nodeText).filter(Boolean).join('\n');
    case 'table':
      return node.rows.map((row) => row.cells.map((cell) => runsText(cell.runs)).join('\t')).join('\n');
    case 'image':
    case 'svg':
      return node.alt ?? '';
    case 'chart': {
      const parts: string[] = [];
      if (node.chart.title) parts.push(node.chart.title);
      if (node.chart.xTitle) parts.push(node.chart.xTitle);
      if (node.chart.yTitle) parts.push(node.chart.yTitle);
      if (node.chart.y2Title) parts.push(node.chart.y2Title);
      for (const s of node.chart.series) if (s.name) parts.push(s.name);
      return parts.join('\n');
    }
    default:
      return '';
  }
}

/** Creates a fresh empty slide. */
export function emptySlide(id: string): Slide {
  return { id, hidden: false, style: {}, children: [], notes: '' };
}
