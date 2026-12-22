/**
 * Paints a whole board onto a 2D canvas, element by element, the way the
 * board draws it (no DOM capture, so embeds never run and nothing outside
 * the board document leaks in).
 *
 * The picture is a title bar over the board's paper and grid; sections
 * first, then every element in drawing order (each rotated about its box),
 * then section titles on top. Notes keep their tilt and shadow, shapes
 * their outlines, arrows their heads and labels, pictures their frame and
 * tape; embeds and link cards become plain cards with their titles; the
 * shared timer is not drawn.
 */

import { uiText } from '../i18n/locale.ts';
import {
  ARROW_LABEL_HALO_WIDTHS,
  BOARD_THEME_COLORS,
  CONTAINER_TITLE_GAP,
  CONTAINER_TITLE_PADDING_X,
  DARK_CONTRAST_TEXT,
  DARK_THEME_INK,
  DEFAULT_IMAGE_CROP,
  DEFAULT_TEXT_STYLE,
  FACE_STICKER_ART,
  IMAGE_FRAME_PADDING,
  linkCardSize,
  PAGE_CARD_SIZE,
  PAGE_CARD_TOP_LEVEL,
  DELETED_PAGE_NAME,
  boardPageAnchorId,
  type PageId,
  type LinkElement,
  type PictureMark,
  MAX_ELEMENT_SIZE,
  NOTE_AUTHOR_STYLE,
  NOTE_MIN_WIDTH,
  NOTE_SHADOWS,
  SECTION_LINE_WIDTH,
  STICKER_EMOJI,
  TABLE_CELL_PADDING,
  TEXT_LINE_HEIGHT,
  TEXT_SIZE_STYLES,
  TEXT_PROFILES,
  textStyleForSize,
  arrowEndNeighbor,
  arrowHeadPathData,
  arrowRingCenter,
  arrowStrokeLook,
  fittedArrowDash,
  weightedArrowLine,
  arrowEndBoxes,
  arrowFlowDashOffset,
  arrowFlowsBackward,
  arrowHeads,
  arrowTextKnockouts,
  noteFillColor,
  boardInkColor,
  chipColorOn,
  containerTitleBandHeight,
  containerTitleFontPx,
  containerTitleScaleForZoom,
  contrastTextColorOn,
  cylinderCapPathData,
  defaultChipColor,
  elementLayoutBox,
  elementTurn,
  handDrawnShapeOutline,
  hasRoomForContainerTitle,
  htmlDocumentTitle,
  iconStickerOf,
  stickerDrawingKey,
  stickerDrawingOf,
  imageCropNormalizedViewport,
  isEmojiStickerArt,
  isSvgBase64DataUrl,
  layoutBoxResolver,
  linkCardFace,
  measureLabelWords,
  measuredArrowGeometry,
  noteAuthorBottomPadding,
  normalizeArrowLabel,
  placeArrowLabel,
  polygonCornerRadius,
  rotatePointAround,
  roundedPolygonPathData,
  sectionFillColor,
  sectionInkColor,
  sectionLineColor,
  shapeEdgeOverlay,
  shapeFillColor,
  shapeOutlineColor,
  shapePathData,
  shapeStrokePaint,
  shapeTextInsets,
  shapeTextLineCount,
  showsTextPlaceholder,
  singleLineTitleText,
  brushStrokeDrawing,
  strokeDrawing,
  strokePointsToPath,
  arrowLineBounds,
  elementBounds,
  tableCellPaints,
  tableCellTextAlign,
  tableColumnIds,
  tableRowIds,
  noteUnderlays,
  textBackdrops,
  textWithListPrefixes,
  themedInkColor,
  withMeasuredNoteHeights,
  type ArrowElement,
  type ArrowGeometry,
  type BoardElement,
  type Box,
  type ColorScheme,
  type ContainerElement,
  type ElementMeasures,
  type ElementsById,
  type HtmlElement,
  type ImageElement,
  type SketchWord,
  type NoteElement,
  type ShapeElement,
  type StickerElement,
  type StrokeBrush,
  type StrokeElement,
  type TableElement,
  type NoteUnderlays,
  type TextBackdrop,
  type TextElement,
} from '@openartifactsai/whiteboard-core';
import { avatarColor, avatarInk, initialsOf } from '../lib/avatar.ts';
import { gridPitchAtZoom } from '../lib/camera.ts';
import { iconStickerColor } from '../ui/StickerGlyph.tsx';
import { emojiArtKey } from '../lib/noto-emoji.ts';
import { paintPictureMarks, stickerPicture } from '../lib/sticker-picture.ts';
import { sketchWordInk } from '../lib/screen-sketch.ts';
import { embedPageBox, EMBED_PAGE_INSET } from '../lib/embed-shots.ts';
import type { ExportFrame } from './frame.ts';
import { wetStrokePictures, type WetStrokePictures } from './wet-strokes.ts';
import { layBrushLayers, paintEditedDrawing, paintsDrawingEdits, type DrawPicture } from './drawing-edits.ts';
import { drawingSize, layerCoverKey, layerUnderKey } from '../lib/drawing-paint.ts';
import { LINE_EDGE, overlapsAnyBox, styledDrawingBoxes } from '../lib/line-edges.ts';
import { drawnImagePenFor } from './drawn-svg.ts';
import {
  EXPORT_CARD_COLORS,
  FACE_STICKER_RING_COLOR,
  SHAPE_EDGE_WIDTH,
  TABLE_LINE_COLORS,
  TABLE_RADIUS,
  arrowPathData,
  elementInkColor,
  faceStickerRingWidth,
  labelInkColor,
  paperTextColor,
  rectPathData,
  stickerOutlineShadows,
  tableCellShape,
  tableHeadColors,
  tableHeadWeight,
  tableTintDividers,
  textAlignOf,
  textInkColor,
  type TableCellDividers,
} from './look.ts';
import { clipToRect, drawRasterTextLines, layoutRasterTextLines, rasterTableRowHeight, traceRoundedRect, type RasterLine, type TextLook } from './raster-text.ts';
import { canvasFontFor, truncateToWidth } from './text-layout.ts';

/** What a board picture is painted from. */
export interface PaintOptions {
  elements: readonly BoardElement[];
  /** The board title, shown in the title bar. */
  title: string;
  measures?: ElementMeasures;
  frame: ExportFrame;
  /** The color scheme the picture is drawn in. */
  scheme: ColorScheme;
  /** Loaded pictures by source. */
  images: ReadonlyMap<string, HTMLImageElement>;
  /** The source each image element draws, by element id (falls back to its `src`). */
  imageSources: ReadonlyMap<string, string>;
  /** Sticker art: rendered icons by lucide icon name, Noto emoji by `emojiArtKey`. */
  icons: ReadonlyMap<string, HTMLImageElement>;
  /** Draw note authors and face sticker colors and initials. */
  showAuthors: boolean;
  /** The display name of a person id (face sticker initials). */
  faceName(personId: string): string | undefined;
  /** What a card of one of the board's pages shows: its name, the pages above it and its picture (`undefined`: deleted). */
  pageCard?(page: PageId): PageCardFace | undefined;
  /** Web embeds' pages as they looked, by element id (see `lib/embed-shots.ts`); the others draw as a card with their title. */
  embedShots?: ReadonlyMap<string, CanvasImageSource>;
  /**
   * How far flowing arrows' dashes have travelled, 0 to 1 of one dash
   * period (`ARROW_FLOW`). Default 0: the dashes sit where a still dashed
   * line has them.
   */
  flowPhase?: number;
  /** A picture of some items rather than of the board: no title bar or grid, and the paper behind them only when `paper`. */
  itemsOnly?: { paper: boolean };
  /** Wet paint of brush strokes shared by several pictures (the frames of an animation); else each picture paints its own. */
  wetStrokes?: WetStrokePictures;
}

/** What a card of one of the board's pages shows. */
export interface PageCardFace {
  title: string;
  subtitle: string;
  picture: readonly PictureMark[];
}

/** The 2D context the painter draws with. */
type Ctx = CanvasRenderingContext2D;

/** Emoji font stack for emoji stickers. */
const EMOJI_FONT_STACK = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", ui-sans-serif, system-ui, sans-serif';
/** Fill of the tape strips holding pictures. */
const TAPE_COLOR = 'rgba(250,243,221,.8)';
/** Share of a sticker's side its icon art covers. */
const ICON_ART_SHARE = 0.88;
/** Share of a sticker's side its Noto emoji art covers (the board's `0.78` em). */
const EMOJI_ART_SHARE = 0.78;

/**
 * Paints the board grid over `area` (board units) for a picture at `scale`:
 * lines at the board's pitch for 100 % zoom (or the zoomed-out pitch when
 * the picture is smaller), every other line faded like on screen, snapped
 * to whole pixels.
 */
export function paintBoardGrid(ctx: Ctx, area: Box, scale: number, scheme: ColorScheme): void {
  const gridZoom = Math.min(1, scale);
  const { pitch, going } = gridPitchAtZoom(gridZoom);
  const spacing = pitch / gridZoom;
  const lineWidth = Math.round(scale / gridZoom) / scale;
  const snapLine = (at: number, origin: number): number => origin + Math.max(0, Math.round((at - lineWidth / 2 - origin) * scale)) / scale;
  ctx.save();
  ctx.fillStyle = BOARD_THEME_COLORS[scheme].grid;
  for (const vertical of [false, true]) {
    const [from, to] = vertical ? [area.x, area.x + area.w] : [area.y, area.y + area.h];
    for (let index = Math.ceil(from / spacing); index * spacing < to; index++) {
      ctx.globalAlpha = index % 2 === 0 ? 1 : going;
      if (vertical) ctx.fillRect(snapLine(index * spacing, area.x), area.y, lineWidth, area.h);
      else ctx.fillRect(area.x, snapLine(index * spacing, area.y), area.w, lineWidth);
    }
  }
  ctx.restore();
}

/** A laid-out table cell. */
interface RasterTableCell {
  shape: ShapeElement;
  head: boolean;
  /** The background of a tinted cell. */
  tint?: string;
  dividers?: TableCellDividers;
  look: TextLook;
  lines: RasterLine[];
}

/** Lays out every cell of a table, and each row's height. */
export function layoutRasterTableCells(ctx: Ctx, table: TableElement, scheme: ColorScheme): { laid: RasterTableCell[][]; heights: number[] } {
  const headColors = tableHeadColors(table, scheme);
  const paints = tableCellPaints(table, scheme);
  const dividers = tableTintDividers(table, paints);
  const laid = tableRowIds(table).map((rowId) =>
    tableColumnIds(table).map((columnId): RasterTableCell => {
      const shape = tableCellShape(table, rowId, columnId);
      const head = shape.hollow !== true;
      const paint = paints[rowId]?.[columnId];
      const style = textStyleForSize(shape.size ?? 'body');
      const look: TextLook = {
        px: style.px,
        weight: head ? tableHeadWeight(table) : style.weight,
        bold: style.bold,
        ink: head ? headColors.ink : (paint?.ink ?? paperTextColor(shape, scheme)),
        chip: head ? headColors.chip : paint !== undefined ? chipColorOn(paint.fill) : defaultChipColor(scheme),
      };
      const cellDividers = dividers[rowId]?.[columnId];
      return {
        shape,
        head,
        ...(paint !== undefined ? { tint: paint.fill } : {}),
        ...(cellDividers !== undefined ? { dividers: cellDividers } : {}),
        look,
        lines: layoutRasterTextLines(ctx, shape.text, look, shape.w - 2 * TABLE_CELL_PADDING.padX, textAlignOf(shape)),
      };
    }),
  );
  const heights = laid.map((row) => rasterTableRowHeight(row.map((cell) => cell.lines.length), row[0]?.look.px ?? 16));
  return { laid, heights };
}

/** Everything the per-element painters share. */
interface PaintScope {
  ctx: Ctx;
  options: PaintOptions;
  byId: ElementsById;
  backdrops: ReadonlyMap<string, TextBackdrop>;
  underlays: NoteUnderlays;
  dark: boolean;
  palette: (typeof BOARD_THEME_COLORS)[ColorScheme];
  wet: WetStrokePictures;
  /** Bounds of the styled drawings lines get a paper edge over. */
  edgeBoxes: readonly Box[];
}

/** Paints an arrow: its line (knocked out under text it crosses), heads and label. */
function paintArrow(scope: PaintScope, el: ArrowElement): void {
  const { ctx, options, byId, palette } = scope;
  const placedLine = measuredArrowGeometry(el, byId, options.measures);
  if (!placedLine) return;
  const heads = arrowHeads(el);
  const look = arrowStrokeLook(el.weight);
  const { line, ends } = weightedArrowLine(placedLine, heads, look);
  ctx.save();
  ctx.strokeStyle = themedInkColor(el.color, options.scheme);
  ctx.lineWidth = look.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (el.dash) ctx.setLineDash([...fittedArrowDash(line, heads, look)]);
  if (el.dash && el.flow) ctx.lineDashOffset = arrowFlowDashOffset(options.flowPhase ?? 0, arrowFlowsBackward(el));
  const bounds = arrowLineBounds(placedLine);
  const edged = overlapsAnyBox({ x: bounds.x0, y: bounds.y0, w: bounds.x1 - bounds.x0, h: bounds.y1 - bounds.y0 }, scope.edgeBoxes);
  const dash = ctx.getLineDash();
  const strokeArrow = (): void => {
    ctx.save();
    for (const knockout of arrowTextKnockouts(el, placedLine, byId, options.measures)) ctx.clip(new Path2D(rectPathData(options.frame.board) + rectPathData(knockout)), 'evenodd');
    ctx.stroke(new Path2D(arrowPathData(line, heads)));
    ctx.restore();
    ctx.setLineDash([]);
    (['from', 'to'] as const).forEach((end, index) => {
      const kind = heads[index];
      const endLook = ends[index]!;
      const tip = end === 'from' ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
      const from = arrowEndNeighbor(line, end);
      if (kind === 'arrow') ctx.stroke(new Path2D(arrowHeadPathData(tip, from, endLook, el.dash)));
      if (kind === 'circle') {
        const dot = arrowRingCenter(tip, from, endLook.ring);
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, endLook.ring, 0, 2 * Math.PI);
        ctx.fillStyle = palette.paper;
        ctx.fill();
        ctx.stroke();
      }
    });
    ctx.setLineDash(dash);
  };
  if (edged) {
    ctx.save();
    ctx.strokeStyle = palette.paper;
    ctx.lineWidth = look.width + 2 * LINE_EDGE;
    strokeArrow();
    ctx.restore();
  }
  strokeArrow();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
  paintArrowLabel(scope, el, placedLine, heads);
  ctx.restore();
}

/** Paints an arrow's label: on a pill when it sits on the line, else with a halo on dark boards. */
function paintArrowLabel(scope: PaintScope, el: ArrowElement, line: ArrowGeometry, heads: ReturnType<typeof arrowHeads>): void {
  const { ctx, options, byId, palette, dark } = scope;
  const label = normalizeArrowLabel(el.label ?? '');
  if (label === '') return;
  ctx.font = canvasFontFor(14);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const placed = placeArrowLabel(
    line,
    heads,
    measureLabelWords(label, (word) => ctx.measureText(word).width),
    arrowEndBoxes(el, byId, layoutBoxResolver(options.measures)),
  );
  const cx = placed.x + placed.w / 2;
  const lineHeight = placed.h / placed.lines.length;
  const top = placed.y + lineHeight / 2;
  if (placed.onLine) {
    ctx.fillStyle = palette.labelPill;
    ctx.fillRect(cx - placed.w / 2 - 6, top - 10, placed.w + 12, 20);
  } else if (dark) {
    ctx.strokeStyle = palette.labelPill;
    for (const width of ARROW_LABEL_HALO_WIDTHS) {
      ctx.lineWidth = width;
      placed.lines.forEach((text, index) => ctx.strokeText(text, cx, top + index * lineHeight));
    }
  }
  ctx.fillStyle = labelInkColor(el, options.scheme);
  placed.lines.forEach((text, index) => ctx.fillText(text, cx, top + index * lineHeight));
  ctx.textAlign = 'left';
}

/** Paints a sticky note: tilted paper with its shadow, author line and text. */
function paintNote(scope: PaintScope, el: NoteElement, turn: number): void {
  const { ctx, options } = scope;
  const showAuthor = el.author !== undefined && options.showAuthors;
  const bottomPad = showAuthor ? noteAuthorBottomPadding : 12;
  const w = Math.max(el.w, NOTE_MIN_WIDTH);
  const look: TextLook = { ...(el.size !== undefined ? textStyleForSize(el.size) : DEFAULT_TEXT_STYLE), ink: paperTextColor(el, options.scheme), chip: chipColorOn(el.color) };
  const lineHeight = look.px * TEXT_LINE_HEIGHT;
  const lines = layoutRasterTextLines(ctx, el.text, look, w - 32, textAlignOf(el), Math.ceil(MAX_ELEMENT_SIZE / lineHeight));
  const h = Math.max(el.h, 16 + lines.length * lineHeight + bottomPad, options.measures?.get(el.id)?.h ?? 0);
  ctx.save();
  ctx.translate(el.x + w / 2, el.y + h / 2);
  ctx.rotate((el.tilt * Math.PI) / 180);
  const angle = ((el.tilt + turn) * Math.PI) / 180;
  ctx.translate(-w / 2, -h / 2);
  ctx.fillStyle = noteFillColor(el.color);
  for (const shadow of NOTE_SHADOWS[options.scheme]) {
    ctx.shadowColor = shadow.ink;
    ctx.shadowBlur = shadow.blur * options.frame.scale;
    ctx.shadowOffsetX = (shadow.x * Math.cos(angle) - shadow.y * Math.sin(angle)) * options.frame.scale;
    ctx.shadowOffsetY = (shadow.x * Math.sin(angle) + shadow.y * Math.cos(angle)) * options.frame.scale;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.shadowColor = 'transparent';
  const under = scope.underlays.get(el.id);
  if (under !== undefined) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    for (const each of under) {
      ctx.save();
      ctx.transform(...each.at);
      ctx.fillStyle = each.fill;
      ctx.fill(new Path2D(each.d));
      ctx.restore();
    }
    ctx.restore();
  }
  if (showAuthor && el.author !== undefined) {
    ctx.save();
    ctx.fillStyle = contrastTextColorOn(el.color);
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.45;
    ctx.font = canvasFontFor(NOTE_AUTHOR_STYLE.px);
    ctx.fillText(
      truncateToWidth(el.author, w - 32, (text) => ctx.measureText(text).width),
      16,
      h - NOTE_AUTHOR_STYLE.up - (NOTE_AUTHOR_STYLE.px * NOTE_AUTHOR_STYLE.line) / 2,
    );
    ctx.restore();
  }
  drawRasterTextLines(ctx, lines, look, 16, 16, lineHeight, { side: textAlignOf(el), w: w - 32, unpicked: el.textAlign === undefined });
  ctx.restore();
}

/** Paints a shape's body: fill, cylinder cap, and hand-drawn stroke or soft edge. */
function paintShapeBody(scope: PaintScope, el: ShapeElement, fill: string): void {
  const { ctx, options } = scope;
  ctx.save();
  ctx.translate(el.x, el.y);
  const stroke = shapeStrokePaint(el, options.scheme);
  const unstroked = stroke === 'none';
  const cap = unstroked && el.hollow !== true ? cylinderCapPathData(el.kind, el.w, el.h) : undefined;
  const outline = new Path2D(shapePathData(el.kind, el.w, el.h));
  ctx.fillStyle = fill;
  if (el.hollow !== true) ctx.fill(outline);
  if (cap !== undefined) {
    ctx.fillStyle = shapeOutlineColor(el);
    ctx.fill(new Path2D(cap));
  }
  if (!unstroked) {
    ctx.fillStyle = stroke;
    ctx.fill(new Path2D(handDrawnShapeOutline(el.kind, el.w, el.h, el.id)));
  } else if (el.hollow !== true) {
    ctx.strokeStyle = fill;
    ctx.lineWidth = polygonCornerRadius(el.kind);
    if (polygonCornerRadius(el.kind) > 0) ctx.stroke(outline);
    const rounded = new Path2D(roundedPolygonPathData(el.kind, el.w, el.h, true));
    ctx.clip(rounded);
    ctx.strokeStyle = shapeEdgeOverlay(fill);
    ctx.lineWidth = 2 * SHAPE_EDGE_WIDTH;
    ctx.stroke(rounded);
  }
  ctx.restore();
}

/** Paints a shape: fill, cylinder cap, hand-drawn stroke or soft edge, and centered text. */
function paintShape(scope: PaintScope, el: ShapeElement): void {
  const { ctx, options } = scope;
  const fill = shapeFillColor(el);
  paintShapeBody(scope, el, fill);
  if (!el.text) return;
  const insets = shapeTextInsets(el.kind, el.w, el.h);
  const box = {
    x: el.x + el.w * insets.left,
    y: el.y + el.h * insets.top,
    w: el.w * (1 - (insets.left + insets.right)),
    h: el.h * (1 - (insets.top + insets.bottom)),
  };
  const look: TextLook = {
    ...(el.size !== undefined ? textStyleForSize(el.size) : DEFAULT_TEXT_STYLE),
    ink: paperTextColor(el, options.scheme),
    chip: el.hollow === true ? defaultChipColor(options.scheme) : chipColorOn(fill),
  };
  const lineHeight = look.px * TEXT_LINE_HEIGHT;
  const lines = layoutRasterTextLines(ctx, el.text, look, box.w, textAlignOf(el), shapeTextLineCount(el), true);
  ctx.save();
  clipToRect(ctx, box.x, box.y, box.w, box.h);
  drawRasterTextLines(ctx, lines, look, box.x, box.y + Math.max(0, (box.h - lines.length * lineHeight) / 2), lineHeight, { side: textAlignOf(el), w: box.w });
  ctx.restore();
}

/** Paints free text in the ink that reads on whatever is behind it (a placeholder shows only on screen). */
function paintText(scope: PaintScope, el: TextElement): void {
  const { ctx, options, backdrops } = scope;
  if (showsTextPlaceholder(el)) return;
  const backdrop = backdrops.get(el.id);
  const look: TextLook = {
    ...textStyleForSize(el.size),
    ink: textInkColor(el, backdrop, options.scheme),
    chip: backdrop !== undefined ? chipColorOn(backdrop.color) : defaultChipColor(options.scheme),
  };
  const lines = layoutRasterTextLines(ctx, el.text, look, el.wrap ?? Infinity, textAlignOf(el));
  ctx.save();
  drawRasterTextLines(ctx, lines, look, el.x, el.y, look.px * TEXT_LINE_HEIGHT, {
    side: textAlignOf(el),
    w: el.wrap ?? Math.max(0, ...lines.map((line) => line.w)),
    unpicked: el.textAlign === undefined,
  });
  ctx.restore();
}

/**
 * Draws sticker art with its die-cut rim: the art is stamped far off the
 * picture with shadows that land around its real place, once per rim stamp,
 * then drawn itself. `draw(dx)` draws the art moved `dx` to the left.
 */
function stampStickerArt(scope: PaintScope, el: StickerElement, turn: number, draw: (dx: number) => void): void {
  const { ctx, options, dark } = scope;
  const side = Math.min(el.w, el.h);
  const off = options.frame.board.w + options.frame.board.h + el.w;
  for (const [dx, dy, color] of stickerOutlineShadows(!dark).reverse()) {
    const shift = rotatePointAround({ x: dx * side + off, y: dy * side }, { x: 0, y: 0 }, turn);
    ctx.shadowColor = color;
    ctx.shadowOffsetX = shift.x * options.frame.scale;
    ctx.shadowOffsetY = shift.y * options.frame.scale;
    draw(off);
  }
  ctx.shadowColor = 'transparent';
  draw(0);
}

/** Paints a sticker: a face (avatar disc and initials), a lucide icon, an emoji or its own picture. */
function paintSticker(scope: PaintScope, el: StickerElement, turn: number): void {
  const { ctx, options } = scope;
  const side = Math.min(el.w, el.h);
  const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
  const drawing = stickerDrawingOf(el);
  if (drawing !== undefined) {
    const { marks } = stickerPicture(drawing, stickerDrawingKey(drawing));
    const size = side * EMOJI_ART_SHARE;
    ctx.save();
    stampStickerArt(scope, el, turn, (dx) => paintPictureMarks(ctx, marks, cx - size / 2 - dx, cy - size / 2, size));
    ctx.restore();
    return;
  }
  if (el.art === FACE_STICKER_ART && el.authorId !== undefined) {
    const radius = side / 2;
    ctx.save();
    const rings: Array<[string, number]> = [
      ['#ffffff', 0],
      [options.showAuthors ? avatarColor(el.authorId) : FACE_STICKER_RING_COLOR, faceStickerRingWidth(2 * radius)],
    ];
    for (const [color, inset] of rings) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, radius - inset, 0, 2 * Math.PI);
      ctx.fill();
    }
    const name = options.faceName(el.authorId)?.trim();
    if (options.showAuthors && name) {
      ctx.font = canvasFontFor(radius * 0.72, 500);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = avatarInk(avatarColor(el.authorId));
      ctx.fillText(initialsOf(name), cx, cy + radius * 0.05);
    }
    ctx.restore();
    return;
  }
  const icon = iconStickerOf(el.art);
  if (icon) {
    const art = options.icons.get(icon.icon);
    const size = side * ICON_ART_SHARE;
    ctx.save();
    if (art) stampStickerArt(scope, el, turn, (dx) => ctx.drawImage(art, cx - size / 2 - dx, cy - size / 2, size, size));
    else {
      // The icon could not be rendered: a disc in its marker color on a white rim.
      for (const [color, radius] of [
        ['#ffffff', side / 2],
        [iconStickerColor(icon.icon), size / 2],
      ] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }
  const glyph = (el.art !== undefined && isEmojiStickerArt(el.art) ? STICKER_EMOJI[el.art] : undefined) ?? el.glyph;
  const noto = options.icons.get(emojiArtKey(glyph));
  if (noto) {
    const size = side * EMOJI_ART_SHARE;
    ctx.save();
    stampStickerArt(scope, el, turn, (dx) => ctx.drawImage(noto, cx - size / 2 - dx, cy - size / 2, size, size));
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.font = `${Math.round(side * 0.78)}px ${EMOJI_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = DARK_CONTRAST_TEXT;
  stampStickerArt(scope, el, turn, (dx) => ctx.fillText(glyph, cx - dx, cy + side * 0.04));
  ctx.restore();
}

/** Paints a plain card (embeds, link cards). */
function paintCard(scope: PaintScope, box: Box, radius: number): void {
  const { ctx, dark } = scope;
  [ctx.fillStyle, ctx.strokeStyle] = EXPORT_CARD_COLORS[dark ? 'dark' : 'light'];
  ctx.lineWidth = 1.5;
  traceRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = dark ? DARK_THEME_INK : DARK_CONTRAST_TEXT;
}

/** Paints a web embed as it looks on the board: its tab with the page's title, the card below, and inside it the page as it looked, or nothing when no picture of it was taken. */
function paintEmbed(scope: PaintScope, el: HtmlElement, shot: CanvasImageSource | undefined): void {
  const { ctx, dark } = scope;
  const page = embedPageBox(el);
  const card = { x: el.x, y: page.y - EMBED_PAGE_INSET.edge, w: el.w, h: page.h + 2 * EMBED_PAGE_INSET.edge };
  const title = htmlDocumentTitle(el.html) ?? uiText('Embed');
  ctx.save();
  ctx.font = canvasFontFor(12, 500);
  const tabWidth = Math.max(0, Math.min(el.w - 16, ctx.measureText(title).width + 20));
  paintCard(scope, { x: el.x + 8, y: el.y, w: tabWidth, h: EMBED_PAGE_INSET.tab + 8 }, 8);
  ctx.fillStyle = dark ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.465)';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, el.x + 18, el.y + EMBED_PAGE_INSET.tab / 2 + 2, Math.max(0, tabWidth - 20));
  paintCard(scope, card, 8);
  if (shot !== undefined) {
    traceRoundedRect(ctx, page.x, page.y, page.w, page.h, 7);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shot, page.x, page.y, page.w, page.h);
  }
  ctx.restore();
}

/** Paints a card of one of the board's pages: its picture over its name and the pages above it. */
function paintPageCard(scope: PaintScope, el: LinkElement, page: PageId): void {
  const { ctx } = scope;
  const face = scope.options.pageCard?.(page);
  const { w, h, picture } = PAGE_CARD_SIZE;
  ctx.save();
  if (face === undefined) ctx.globalAlpha = 0.6;
  paintCard(scope, { x: el.x, y: el.y, w, h }, 12);
  const ink = ctx.fillStyle;
  ctx.save();
  traceRoundedRect(ctx, el.x, el.y, w, h, 12);
  ctx.clip();
  for (const mark of face?.picture ?? []) {
    if ('points' in mark) {
      ctx.beginPath();
      mark.points.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(el.x + x, el.y + y) : ctx.lineTo(el.x + x, el.y + y)));
      ctx.strokeStyle = mark.line;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      continue;
    }
    traceRoundedRect(ctx, el.x + mark.x, el.y + mark.y, mark.w, mark.h, mark.round);
    ctx.fillStyle = mark.fill;
    ctx.fill();
    if (mark.line !== undefined) {
      ctx.strokeStyle = mark.line;
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.textBaseline = 'middle';
  const measure = (text: string): number => ctx.measureText(text).width;
  ctx.font = canvasFontFor(14, 600);
  ctx.fillText(truncateToWidth(face?.title ?? el.title ?? DELETED_PAGE_NAME, w - 32, measure), el.x + 16, el.y + picture + 20);
  ctx.font = canvasFontFor(11.5, 400);
  ctx.globalAlpha *= 0.6;
  ctx.fillText(truncateToWidth(face?.subtitle ?? PAGE_CARD_TOP_LEVEL, w - 32, measure), el.x + 16, el.y + picture + 40);
  ctx.restore();
}

/** Paints a table: paper, header fill, tinted cells, cells and grid lines (in the paper color between tinted cells), rows snapped to whole pixels. */
function paintTable(scope: PaintScope, el: TableElement): void {
  const { ctx, options, palette } = scope;
  const box = elementLayoutBox(el, options.measures);
  if (!box) return;
  const lineColor = TABLE_LINE_COLORS[options.scheme];
  const head = tableHeadColors(el, options.scheme);
  const { laid, heights } = layoutRasterTableCells(ctx, el, options.scheme);
  const columns = tableColumnIds(el);
  const { board, scale } = options.frame;
  const snapY = (y: number): number => board.y + Math.round((y - board.y) * scale) / scale;
  const height = snapY(box.y + heights.reduce((sum, rowHeight) => sum + rowHeight, 0)) - box.y;
  ctx.save();
  traceRoundedRect(ctx, box.x, box.y, box.w, height, TABLE_RADIUS);
  ctx.fillStyle = palette.paper;
  ctx.fill();
  ctx.save();
  ctx.clip();
  let y = box.y;
  laid.forEach((row, rowIndex) => {
    let x = box.x;
    const rowBottom = snapY(y + (heights[rowIndex] ?? 0));
    row.forEach((cell, colIndex) => {
      const background = cell.head ? head.fill : cell.tint;
      if (background !== undefined) {
        ctx.fillStyle = background;
        ctx.fillRect(x, y, cell.shape.w, rowBottom - y);
      }
      if (cell.dividers?.right) {
        ctx.fillStyle = palette.paper;
        ctx.fillRect(x + cell.shape.w - 1, y, 1, rowBottom - y);
      }
      drawRasterTextLines(ctx, cell.lines, cell.look, x + TABLE_CELL_PADDING.padX, y + TABLE_CELL_PADDING.padY, cell.look.px * TABLE_CELL_PADDING.line, {
        side: textAlignOf(cell.shape),
        w: cell.shape.w - 2 * TABLE_CELL_PADDING.padX,
        unpicked: tableCellTextAlign(el, columns[colIndex] ?? '') === undefined,
      });
      x += cell.shape.w;
    });
    y += heights[rowIndex] ?? 0;
    if (rowIndex < laid.length - 1) {
      ctx.fillStyle = lineColor;
      ctx.fillRect(box.x + 1, rowBottom - 1, box.w - 2, 1);
      ctx.fillStyle = palette.paper;
      let cellX = box.x;
      for (const cell of row) {
        if (cell.dividers?.bottom) ctx.fillRect(cellX, rowBottom - 1, cell.shape.w, 1);
        cellX += cell.shape.w;
      }
    }
  });
  ctx.restore();
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1;
  traceRoundedRect(ctx, box.x + 0.5, box.y + 0.5, box.w - 1, height - 1, TABLE_RADIUS - 0.5);
  ctx.stroke();
  ctx.restore();
}

/** Lines of `text` no wider than `width` (a word longer than that keeps its own line). */
function sketchWordLines(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (word === '') continue;
    const longer = line === '' ? word : `${line} ${word}`;
    if (line !== '' && measure(longer) > width + 0.5) {
      lines.push(line);
      line = word;
    } else {
      line = longer;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/** Leaves out of the canvas the boxes over a word (moved parts lie there). */
function clipSketchWord(ctx: Ctx, word: SketchWord): void {
  if (word.under === undefined || word.under.length === 0) return;
  const reach = 1e5;
  ctx.beginPath();
  ctx.rect(-reach, -reach, 2 * reach, 2 * reach);
  for (const [left, top, right, bottom] of word.under) ctx.rect(left, top, right - left, bottom - top);
  ctx.clip('evenodd');
}

/** Writes a screen sketch's words over its drawing (at the sketch's place on the board), as the board does. */
export function drawSketchWords(ctx: Ctx, el: ImageElement, scheme: ColorScheme): void {
  if (el.sketchAt === undefined || el.sketchWords === undefined) return;
  ctx.save();
  ctx.translate(el.x, el.y);
  ctx.scale(el.w / el.sketchAt.w, el.h / el.sketchAt.h);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const word of el.sketchWords) {
    const style = TEXT_SIZE_STYLES[word.size];
    const lineHeight = style.px * TEXT_LINE_HEIGHT;
    ctx.save();
    clipSketchWord(ctx, word);
    ctx.font = canvasFontFor(style.px, style.weight);
    const ink = sketchWordInk(word, el.style, scheme);
    const measure = (text: string): number => ctx.measureText(text).width;
    const lines = word.wrap === undefined ? [word.text] : sketchWordLines(word.text, word.wrap, measure);
    const placed = lines.map((line, index) => ({
      line,
      x: word.center === true && word.wrap !== undefined ? word.x + (word.wrap - measure(line)) / 2 : word.x,
      y: word.y + (index + 0.5) * lineHeight,
    }));
    if (ink.halo !== undefined) {
      ctx.strokeStyle = ink.halo;
      ctx.lineJoin = 'round';
      ctx.lineWidth = style.px * 0.2;
      for (const { line, x, y } of placed) ctx.strokeText(line, x, y);
    }
    ctx.fillStyle = ink.color ?? BOARD_THEME_COLORS[scheme].ink;
    for (const { line, x, y } of placed) ctx.fillText(line, x, y);
    ctx.restore();
  }
  ctx.restore();
}

interface DrawingPaint extends Pick<PaintOptions, 'images' | 'imageSources'> {
  scale: number;
  wet: WetStrokePictures;
  chalk?: boolean;
}

/** Paints the drawing in its own box, leaving position and rotation to the caller. */
export function drawDrawing(ctx: Ctx, el: ImageElement, img: HTMLImageElement, options: DrawingPaint): boolean {
  const draw = croppedDrawing(el, img);
  if (!paintsDrawingEdits(el)) {
    draw(ctx);
    return true;
  }
  const size = drawingSize(el.src);
  const edited = size && paintEditedDrawing(el, size, options.scale, options.chalk === true, options.wet, draw, {
    under: (layer) => loadedPicture(options, el, layerUnderKey(el.id, layer)),
    cover: (layer) => loadedPicture(options, el, layerCoverKey(el.id, layer)),
  });
  if (!edited) {
    // Never substitute the uncut original for a drawing with parts erased.
    if (Object.values(el.brushed ?? {}).some((stroke) => stroke.tool === 'away' && !stroke.spares)) return false;
    draw(ctx);
    return true;
  }
  ctx.drawImage(edited, 0, 0, el.w, el.h);
  edited.width = 0;
  return true;
}

/** Paints a picture (white frame, crop, tape) or a drawing (as is, cropped). */
function paintImage(scope: PaintScope, el: ImageElement, turn: number): void {
  const { ctx, options } = scope;
  const img = options.images.get(options.imageSources.get(el.id) ?? el.src);
  const natural = img ? { w: img.naturalWidth, h: img.naturalHeight } : undefined;
  if (isSvgBase64DataUrl(el.src)) {
    if (!img) return;
    ctx.save();
    ctx.translate(el.x, el.y);
    const shown = drawDrawing(ctx, el, img, {
      images: options.images,
      imageSources: options.imageSources,
      scale: options.frame.scale,
      wet: scope.wet,
      chalk: paintsDrawingEdits(el) && drawnImagePenFor(el, options.elements, options.scheme) === 'chalk',
    });
    ctx.restore();
    if (shown) drawSketchWords(ctx, el, options.scheme);
    return;
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.2)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = -4 * Math.sin((turn * Math.PI) / 180);
  ctx.shadowOffsetY = 4 * Math.cos((turn * Math.PI) / 180);
  ctx.fillStyle = '#fff';
  ctx.fillRect(el.x, el.y, el.w, el.h);
  ctx.shadowColor = 'transparent';
  if (img && natural && natural.w > 0 && natural.h > 0) {
    const inner = { w: el.w - 2 * IMAGE_FRAME_PADDING, h: el.h - 2 * IMAGE_FRAME_PADDING };
    const view = imageCropNormalizedViewport(inner, natural, el.crop ?? DEFAULT_IMAGE_CROP);
    ctx.drawImage(img, view.x * natural.w, view.y * natural.h, view.w * natural.w, view.h * natural.h, el.x + IMAGE_FRAME_PADDING, el.y + IMAGE_FRAME_PADDING, inner.w, inner.h);
  }
  ctx.fillStyle = TAPE_COLOR;
  for (const [x, angle] of [
    [el.x + 8, -0.66],
    [el.x + el.w - 8, 0.66],
  ] as const) {
    ctx.save();
    ctx.translate(x, el.y);
    ctx.rotate(angle);
    ctx.fillRect(-23, -9, 46, 18);
    ctx.restore();
  }
  ctx.restore();
}

function loadedPicture(options: DrawingPaint, el: ImageElement, key: string): DrawPicture | undefined {
  const source = options.imageSources.get(key);
  const img = source === undefined ? undefined : options.images.get(source);
  return img && img.naturalWidth > 0 ? croppedDrawing(el, img) : undefined;
}

/** The picture and every layer used with it share the same crop. */
function croppedDrawing(el: ImageElement, img: HTMLImageElement): DrawPicture {
  const [w, h] = [img.naturalWidth, img.naturalHeight];
  const cut = el.crop ? imageCropNormalizedViewport(el, { w, h }, el.crop) : undefined;
  return (at) => {
    if (cut) at.drawImage(img, cut.x * w, cut.y * h, cut.w * w, cut.h * h, 0, 0, el.w, el.h);
    else at.drawImage(img, 0, 0, el.w, el.h);
  };
}

/** Paints a brush stroke: in wet paint for the crayon, the marker and the brush (`wet-strokes.ts`), else as its vector layers (see `brush-strokes.ts`). */
function paintBrushStroke(scope: PaintScope, el: StrokeElement, brush: StrokeBrush): void {
  const { ctx } = scope;
  const wet = scope.wet.paint(el, scope.options.scheme, scope.options.frame.scale);
  if (wet !== undefined) {
    ctx.save();
    ctx.translate(el.x, el.y);
    if (!scope.dark) ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(wet.image, wet.left, wet.top, wet.w, wet.h);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(el.x, el.y);
  if (!scope.dark) ctx.globalCompositeOperation = 'multiply';
  layBrushLayers(ctx, brushStrokeDrawing({ points: el.points, width: el.width, color: el.color, brush }, scope.options.scheme));
  ctx.restore();
}

/** Paints one element (already rotated). */
function paintElement(scope: PaintScope, el: BoardElement, turn: number): void {
  const { ctx, options } = scope;
  switch (el.type) {
    case 'container':
    case 'timer':
      return;
    case 'arrow':
      return paintArrow(scope, el);
    case 'note':
      return paintNote(scope, el, turn);
    case 'shape':
      return paintShape(scope, el);
    case 'text':
      return paintText(scope, el);
    case 'stroke': {
      const box = elementBounds(el);
      const edged = box !== undefined && (el.brush === undefined || el.brush === 'pencil') && overlapsAnyBox(box, scope.edgeBoxes);
      const drawing = strokeDrawing(el);
      if (edged) {
        ctx.save();
        ctx.translate(el.x, el.y);
        ctx.strokeStyle = scope.palette.paper;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (el.brush === undefined && drawing.filled) {
          ctx.fillStyle = scope.palette.paper;
          ctx.lineWidth = 2 * LINE_EDGE;
          ctx.fill(new Path2D(drawing.d), 'nonzero');
          ctx.stroke(new Path2D(drawing.d));
        } else {
          ctx.lineWidth = el.width + 2 * LINE_EDGE;
          ctx.stroke(new Path2D(strokePointsToPath(el.points)));
        }
        ctx.restore();
      }
      if (el.brush !== undefined) return paintBrushStroke(scope, el, el.brush);
      ctx.save();
      ctx.translate(el.x, el.y);
      ctx.globalAlpha = scope.dark ? 0.95 : 0.92;
      if (!scope.dark) ctx.globalCompositeOperation = 'multiply';
      if (drawing.filled) {
        ctx.fillStyle = themedInkColor(el.color, options.scheme);
        ctx.fill(new Path2D(drawing.d), 'nonzero');
      } else {
        ctx.strokeStyle = themedInkColor(el.color, options.scheme);
        ctx.lineWidth = el.width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(new Path2D(strokePointsToPath(el.points)));
      }
      ctx.restore();
      return;
    }
    case 'sticker':
      return paintSticker(scope, el, turn);
    case 'html':
      return paintEmbed(scope, el, scope.options.embedShots?.get(el.id));
    case 'link': {
      const page = el.look === 'page' ? boardPageAnchorId(el.href) : undefined;
      if (page !== undefined) return paintPageCard(scope, el, page);
      const { w, h } = linkCardSize(el);
      ctx.save();
      paintCard(scope, { x: el.x, y: el.y, w, h }, 12);
      ctx.textBaseline = 'middle';
      const measure = (text: string): number => ctx.measureText(text).width;
      ctx.font = canvasFontFor(14, 600);
      const face = linkCardFace(el, scope.byId);
      ctx.fillText(truncateToWidth(face.title, w - 32, measure), el.x + 16, el.y + h / 2 - 8);
      ctx.font = canvasFontFor(11.5, 400);
      ctx.globalAlpha = 0.6;
      ctx.fillText(truncateToWidth(face.subtitle, w - 32, measure), el.x + 16, el.y + h / 2 + 10);
      ctx.restore();
      return;
    }
    case 'table':
      return paintTable(scope, el);
    case 'image':
      return paintImage(scope, el, turn);
  }
}

/**
 * Where a section title is drawn, in board units: its scale, how far the
 * bottom of its line sits above the section, and how far its text starts
 * from the section's left edge.
 */
interface SectionTitleSpot {
  scale: number;
  gap: number;
  inset: number;
}

/** Paints a section's title above it at a title scale, on a halo of paper. */
function paintSectionTitle(scope: PaintScope, el: ContainerElement, spot: SectionTitleSpot): void {
  const { ctx, options, palette } = scope;
  const { scale, gap, inset } = spot;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.setLineDash([]);
  ctx.font = canvasFontFor(containerTitleFontPx);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const padX = (CONTAINER_TITLE_PADDING_X / 2) * scale;
  const title = truncateToWidth(singleLineTitleText(textWithListPrefixes(el.text, TEXT_PROFILES.title)), el.w - inset - padX, (text) => ctx.measureText(text).width * scale);
  if (title !== '') {
    ctx.translate(el.x + inset, el.y - gap - ((containerTitleBandHeight - CONTAINER_TITLE_GAP) / 2) * scale);
    ctx.scale(scale, scale);
    ctx.strokeStyle = palette.labelPill;
    ctx.lineWidth = 3 / scale;
    ctx.lineJoin = 'round';
    ctx.strokeText(title, 0, 0);
    ctx.fillStyle = sectionInkColor(el.color, options.scheme);
    ctx.fillText(title, 0, 0);
  }
  ctx.restore();
}

/** Paints section titles above their sections. */
function paintSectionTitles(scope: PaintScope): void {
  for (const el of scope.options.elements) {
    if (el.type !== 'container' || el.text.trim() === '' || !hasRoomForContainerTitle(el, 1)) continue;
    const scale = containerTitleScaleForZoom(1);
    paintSectionTitle(scope, el, { scale, gap: CONTAINER_TITLE_GAP * scale, inset: CONTAINER_TITLE_PADDING_X * scale });
  }
}

/** Paints the board picture onto a new canvas of the frame's size. */
export function drawBoardCanvas(options: PaintOptions): HTMLCanvasElement {
  const { elements, frame, scheme, measures } = options;
  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the board picture.');
  const palette = BOARD_THEME_COLORS[scheme];
  const scope: PaintScope = {
    ctx,
    options,
    byId: new Map(elements.map((element) => [element.id, element])),
    backdrops: textBackdrops(withMeasuredNoteHeights(elements, measures), measures, scheme),
    underlays: noteUnderlays(elements, scheme, measures),
    dark: scheme === 'dark',
    palette,
    wet: options.wetStrokes ?? wetStrokePictures(),
    edgeBoxes: styledDrawingBoxes(elements, scheme),
  };

  const items = options.itemsOnly;
  if (items === undefined || items.paper) {
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, frame.width, frame.height);
  }
  if (items === undefined) {
    // Title bar.
    ctx.fillStyle = boardInkColor(scheme);
    ctx.font = canvasFontFor(24, 600);
    ctx.textBaseline = 'middle';
    ctx.fillText(options.title || uiText('Whiteboard'), 24, frame.titleBar / 2, frame.width - 48);
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, frame.titleBar - 0.5);
    ctx.lineTo(frame.width, frame.titleBar - 0.5);
    ctx.stroke();
  }

  // The board.
  ctx.save();
  ctx.translate(0, frame.titleBar);
  ctx.scale(frame.scale, frame.scale);
  ctx.translate(-frame.board.x, -frame.board.y);
  if (items === undefined) paintBoardGrid(ctx, frame.board, frame.scale, scheme);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const el of elements) {
    if (el.type !== 'container') continue;
    const box = elementLayoutBox(el, measures);
    ctx.save();
    ctx.translate(el.x, el.y);
    const outline = new Path2D(shapePathData('frame', el.w, box?.h ?? el.h));
    ctx.fillStyle = sectionFillColor(el.color, scheme);
    ctx.fill(outline);
    ctx.strokeStyle = sectionLineColor(el.color, scheme);
    ctx.lineWidth = SECTION_LINE_WIDTH;
    ctx.stroke(outline);
    ctx.restore();
  }
  for (const el of elements) {
    const turn = elementTurn(el);
    const box = elementLayoutBox(el, measures);
    const rotated = turn !== 0 && box !== undefined;
    if (rotated) {
      ctx.save();
      ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
      ctx.rotate((turn * Math.PI) / 180);
      ctx.translate(-box.x - box.w / 2, -box.y - box.h / 2);
    }
    paintElement(scope, el, turn);
    if (rotated) ctx.restore();
  }
  paintSectionTitles(scope);
  ctx.restore();
  if (options.wetStrokes === undefined) scope.wet.release();
  return canvas;
}

/** Encodes a canvas as a PNG. Rejects when the browser cannot encode it. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The board picture could not be encoded.'))), 'image/png');
  });
}
