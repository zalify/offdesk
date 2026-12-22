/**
 * The selection bar ("Selection actions"): a floating bar of commands for
 * the selected items, placed above the selection (below it when there is
 * no room above) from core geometry and the camera. It hides while a drag,
 * a marquee or a crop is under way, and when any selected kind has no bar
 * (per `selectionChromeFor`). A viewer who cannot edit gets it only for a
 * video (to play it).
 *
 * One note, shape or text (selected, or being typed into), or a table cell
 * being typed into, gets the text bar, groups split by dividers:
 *
 *   [kind], size, bold, italic, lines, colors, border | list, alignment, link, lock |
 *   open link, comment, (delete), (More actions)
 *
 * (kind for shapes and texts only, text color for texts only, cell color
 * and heat maps for a table cell; while typing there is no lock, and the
 * format buttons of `FormatBar.tsx` act on the typed selection rather than
 * the whole text; no comment button while typing). Anything else gets:
 *
 *   [video] | [kind or arrow shape], size, marks, colors, stroke, arrow ends |
 *   image controls, alignment, align items, lock | open link, comment, (delete), (More actions)
 *
 * each control only when every selected item takes it (arrows aside).
 * Delete is on the bar for touch only; layer order, group, tidy up,
 * delete, copy and the rest are in the context menu (a right-click, ⇧F10 or
 * the menu key), which a touch screen also opens from More actions.
 * Locked items in a mixed selection are left out (they cannot change);
 * an all-locked selection keeps its controls, which then refuse.
 *
 * Every edit runs through the commands in `services/actions.ts`, so the
 * bar, the keyboard and the context menu refuse and announce alike.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceBetween, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceBetween, Accessibility, ArrowUpRight, Check, CircleDot, Crop, Ellipsis, LocateFixed, Minus, MoveLeft, MoveRight, Shapes, Trash2, Type, Unlink } from 'lucide-react';
import { forwardRef, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { FoldDivider, FoldGroup, FoldToolbar } from '@openartifactsai/editor-kit/react';
import {
  ARROW_STROKE,
  FILL_TONE_STORED,
  FILL_TONES,
  MAX_ARROW_WEIGHT,
  MAX_PEN_WIDTH,
  blockColorHex,
  DEFAULT_TEXT_STYLE,
  SHAPE_KIND_LABELS,
  TEXT_SIZE_PIXEL_RANGE,
  TEXT_SIZES,
  TEXT_SIZE_STYLES,
  alignmentUnits,
  arrowBoundsBox,
  ARROW_LINE_STYLES,
  arrowHeads,
  arrowLineStyle,
  arrowRoute,
  ARROW_ROUTES,
  fillTone,
  noteFillColor,
  normalizeBoardTextSize,
  textStyleForSize,
  brushInkColor,
  capitalizeFirstLetter,
  elementBoundsWithTitle,
  imageAltText,
  isSvgBase64DataUrl,
  isElementLocked,
  MAX_ALT_CHARS,
  selectionChromeFor,
  shapeFillForColor,
  showsTextPlaceholder,
  tableCellFill,
  tableFillPaint,
  themedInkColor,
  toneInkFor,
  unionBounds,
  withoutLockedIds,
  withoutLockedIdsUnlessAll,
  type ArrowHeadKind,
  type ArrowLineStyle,
  type ArrowRoute,
  type BoardElement,
  type BoardTextSize,
  type Box,
  type ColorScheme,
  type DrawingStyle,
  type ElementId,
  type DistributeAxis,
  type ElementMeasures,
  type ElementsById,
  type FillColor,
  type ImageElement,
  type InkColor,
  type TableAxis,
  type TableElement,
  type TextBackdrop,
  type TextElement,
  type TextAlign,
  tableCellTextAlign,
  tableColumnIds,
} from '@openartifactsai/whiteboard-core';
import { ScrubNumberField } from '@openartifactsai/ui';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { surfaceRef } from '../canvas/BoardSurface.tsx';
import { linkDisplayUrl } from '../elements/links.ts';
import { copyElementLink, openLink } from '../services/link-card.ts';
import { COPY_LINK_LABELS } from '../lib/link-place.ts';
import { PICTURE_LINK_KEY_EVENT } from '../services/keyboard.ts';
import { isRichTextItem, markAcrossState, markSomewhere, type RichTextItem, type TextMark } from '../elements/mark-across.ts';
import { tableCellItems, toggleSelectedItemsMark, toggleTableMark } from '../services/text-marks.ts';
import { boardToScreen } from '../lib/camera.ts';
import { tableHeadColors, textInkColor } from '../export/look.ts';
import { useElementView } from '../elements/view-state.ts';
import { TABLE_HEAT_LABELS, heatColorFor, heatRampGradient, heatRefusal, takesRowHeat } from '../lib/table-heat.ts';
import { ALIGN_SHORTCUT_LETTERS, SHAPE_MENU_KINDS, isApplePlatform, shownShapeKind, type AlignEdge } from '../lib/tools.ts';
import { blockKindOf, isKindChangeable, type BlockKind } from '../selection/kind-change.ts';
import { useContextMenu } from '../selection/menu-store.ts';
import { useInteraction } from '../selection/store.ts';
import { useComments } from '../collab/comments.ts';
import { canCommentHere, commentOnItem } from '../services/commenting.ts';
import {
  alignSelectionTo,
  distributeSelectionAlong,
  boardElements,
  canEditBoard,
  deletePickedLinesOrSelection,
  ensureEditable,
  patchElements,
  selectedIds,
  setArrowLineStyle,
  setArrowHead,
  setArrowRoute,
  arrowShapeLabel,
  ARROW_ROUTE_LABELS,
  setBlockKind,
  setFillColor,
  setImageAlt,
  imageLinkOf,
  NOT_A_LINK_MESSAGE,
  setImageLink,
  setShapeBorder,
  setShapeFill,
  setTableHeader,
  setTextAlign,
  setTextSize,
  setLineThickness,
  LINE_THICKNESS_LABEL,
  toggleLockSelection,
} from '../services/actions.ts';
import { CaretFace, SelectionCaret, SelectionIcon } from './SelectionIcon.tsx';
import { ArrowRouteIcon } from './ArrowRouteIcon.tsx';
import { ColorPopover, TextColorChip, hexOf, useInkSwatches } from './ColorPopover.tsx';
import { currentInkSwatch, highlighterSwatches, inkCode, namedInkSwatches } from '../lib/color-rows.ts';
import { CustomSizeRow, useInlineCustomSize } from './CustomTextSize.tsx';
import { ALIGN_ACTION_LABELS, ALT_TEXT_MESSAGES, LINK_EDIT_MESSAGES, DISTRIBUTE_ACTION_LABELS, LOCKED_MESSAGE, TEXT_ALIGN_LABELS, announce, colorUpdatedMessage, refuse } from '../services/announce.ts';
import { pickTableHeatColor, setTableCellFill, setTableColumnAligns, setTableLineHeat, tintPickedTableLines, toggleTableLineHeat } from '../services/table-edits.ts';
import { useBoard } from '../state/board.ts';
import { useAltTextField } from '../state/alt-text.ts';
import { useCamera } from '../state/camera.ts';
import { useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useTableLines, type PickedTableLines } from '../state/table-lines.ts';
import { TABLE_WIDE_ATTRIBUTE, pickedLinesTint, tableBarRoom } from '../lib/table-lines.ts';
import { cropAvailable, cropPreview, MISSING_CROP_IMAGE } from '../selection/crop-guard.ts';
import { openCropFields } from '../services/size-fields.ts';
import { useTableHeat } from '../state/table-heat.ts';
import { useColorScheme } from '../state/theme.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromePopover, Tip, TipGroup, ToolButton, isPlainArrowUpOrDown, moveInGrid, type ChromeButtonProps, type ChromeSide, type Swatch } from './chrome.tsx';
import { layeredDrawing, usePickedLayer } from '../services/drawing-layers.ts';
import { LayerToolbar, LayersMenuButton } from './LayerBar.tsx';
import { screenScene, usePickedScreenPart } from '../services/screen-parts.ts';
import { ScreenLayersMenuButton, ScreenPartToolbar } from './ScreenPartBar.tsx';
import { StyleMenuButton } from './StyleMenu.tsx';
import { isUnreadableDrawing } from '../export/drawn-svg.ts';
import { sharedDrawingStyle, styleMenuDrawings } from '../lib/style-menu.ts';
import { FormatBar, LINK_FIELD_MESSAGES } from './FormatBar.tsx';
import { hintKeyNames } from '../lib/item-hints.ts';
import { textSizeName, textStyleChip, textStyleChipText, type TextStyleChip } from '../lib/text-style-chip.ts';
import { useAnyCoarsePointer, useCoarsePointer } from './hooks.ts';
import { LineWeightIcon, ShapeKindIcon } from './icons.tsx';
import { LineMarksControl } from './LineMarks.tsx';
import { linkAction, selectionLinks } from './selection-links.ts';
import { ConvertSelection, useSelectionBrief } from './ConvertSelection.tsx';
import { ArtifactCardControls } from './ArtifactCardControls.tsx';
import { VideoControls } from './VideoControls.tsx';
import { replaceImageFile } from '../services/files.ts';
import { REPLACE_MEDIA_MESSAGES, VIDEO_FILE_ACCEPT } from '../lib/media.ts';
import { DrawOnDrawingButton } from './PaintTray.tsx';

/* ------------------------------------------------------------------------ */
/* Placement                                                                */
/* ------------------------------------------------------------------------ */

/**
 * Height and gap in screen pixels. The gap clears the 12px offset of the
 * side dot and its radius. Tables also need room for their handles.
 */
export const SELECTION_BAR_METRICS = {
  fine: { height: 36, air: 20, tableAir: 24 },
  coarse: { height: 44, air: 32, tableAir: 32 },
} as const;

/** Room kept between the bar and the viewport edges, screen pixels. */
const EDGE_PX = 8;

/** Where the bar goes: its center x and top y in surface pixels, and whether it sits below the selection. */
export interface SelectionBarPlacement {
  x: number;
  y: number;
  below: boolean;
}

/** `value` held inside `[min, max]` (the middle when the range is empty). */
function clampBetween(value: number, min: number, max: number): number {
  if (max < min) return (min + max) / 2;
  return Math.min(Math.max(value, min), max);
}

/**
 * Places the bar for a selection whose box on screen is `selection`
 * (surface pixels): centered above it, or below it when the top is too
 * close to the viewport edge; kept inside the viewport, but never so far
 * that it leaves the selection's side (it follows the selection off screen).
 * `room` is screen pixels the selection's own controls take above and
 * below its box (a table's handles and add button), left to them.
 */
export function placeSelectionBar(
  around: Box,
  bar: { width: number; height: number },
  view: { width: number; height: number },
  air: number,
  room: { above: number; below: number } = { above: 0, below: 0 },
): SelectionBarPlacement {
  const selection: Box = { ...around, y: around.y - room.above, h: around.h + room.above + room.below };
  const half = bar.width / 2;
  const left = selection.x;
  const right = selection.x + selection.w;
  let x = clampBetween(left + selection.w / 2, EDGE_PX + half, view.width - EDGE_PX - half);
  x = clampBetween(x, left - half, right + half);
  const aboveTop = selection.y - bar.height - air;
  const belowTop = selection.y + selection.h + air;
  const below = Math.round(aboveTop) < EDGE_PX;
  let y = clampBetween(below ? belowTop : aboveTop, EDGE_PX, view.height - bar.height - EDGE_PX);
  y = clampBetween(y, aboveTop, belowTop);
  return { x, y, below };
}

/** The selection's box on the board: every item's rotated bounds, a section's title band and an arrow's route. */
function selectionBounds(selected: readonly BoardElement[], byId: ElementsById, measures: ElementMeasures, zoom: number): Box | undefined {
  const boxes = selected.flatMap((element) => {
    const box = element.type === 'arrow' ? arrowBoundsBox(element, byId, measures) : elementBoundsWithTitle(element, measures, 'editor', zoom);
    return box ? [box] : [];
  });
  return unionBounds(boxes);
}


/* ------------------------------------------------------------------------ */
/* What the selection offers                                                */
/* ------------------------------------------------------------------------ */

/** A checkerboard: no paint (behind a picture that may be see-through). */
const NONE_PAINT: CSSProperties = {
  backgroundImage: 'conic-gradient(#d4d4d8 25%, #fff 0 50%, #d4d4d8 0 75%, #fff 0)',
  backgroundSize: '8px 8px',
};

/** The one value every entry shares, else `undefined`. */
function sameValue<T>(values: readonly T[]): T | undefined {
  const first = values[0];
  return values.every((value) => value === first) ? first : undefined;
}

/** The text size an item stores (a table shows its default); `undefined` when unset. */
function storedTextSize(element: BoardElement): BoardTextSize | undefined {
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'text':
      return element.size;
    case 'table':
      return element.size ?? 'body';
    default:
      return undefined;
  }
}

/** The text alignment an element shows (its default when unset). */
function textAlignOf(element: BoardElement): TextAlign | undefined {
  switch (element.type) {
    case 'shape':
      return element.textAlign ?? 'center';
    case 'note':
    case 'text':
    case 'table':
      return element.textAlign ?? 'left';
    default:
      return undefined;
  }
}

/** The fill color of a fillable item. */
function fillColorOf(element: BoardElement): string | undefined {
  return element.type === 'note' || element.type === 'container' || element.type === 'shape' || element.type === 'table' ? element.color : undefined;
}

/** The line color shared by drawings, arrows and outlined shapes (shapes without an outline do not count). */
function commonLineColor(elements: readonly BoardElement[]): string | undefined {
  let common: string | undefined;
  for (const element of elements) {
    const color = element.type === 'shape' ? element.stroke : element.type === 'stroke' || element.type === 'arrow' ? element.color : undefined;
    if (color === undefined) continue;
    if (common === undefined) common = color;
    else if (common !== color) return undefined;
  }
  return common;
}

/** How thick a line draws, px: an arrow's weight, a drawing's pen (to a tenth); nothing for other items. */
function lineThicknessOf(element: BoardElement): number | undefined {
  if (element.type === 'stroke') return Math.round(element.width * 10) / 10;
  return element.type === 'arrow' ? (element.weight ?? ARROW_STROKE.width) : undefined;
}

/** What a line control works on: shape borders (arrows too), arrow lines, or drawing ink. */
type StrokeKind = 'border' | 'line' | 'ink';

/** A line style in the line popovers: a missing border, or an arrow's line style. */
type LineStyle = 'none' | ArrowLineStyle;

/** A line control: its kind, the line style shared (`none`, `solid`, `dashed`, `flowing`), the color, the items it colors and their own colors. */
interface StrokeModel {
  kind: StrokeKind;
  style: LineStyle | undefined;
  color: string | undefined;
  targets: readonly ElementId[];
  /** Each item's line color (`undefined`: a shape without a border). */
  colors: readonly (string | undefined)[];
  /** Which of those items are highlighter strokes. */
  sheer: readonly boolean[];
}

/** A line thickness control: the thickness shared (`undefined`: mixed), the first one, the most it takes and the items it works on. */
interface ThicknessModel {
  value: number | undefined;
  first: number;
  max: number;
  targets: readonly ElementId[];
}

/** What the bar shows for a selection. */
interface BarModel {
  editable: boolean;
  /** Every item it works on is locked. */
  allLocked: boolean;
  /** The one note, shape or text selected: the text bar works on all of its text. */
  textItem: RichTextItem | undefined;
  kind: { current: BlockKind | undefined } | undefined;
  /** Text size and alignment (shown together). */
  text: {
    size: BoardTextSize | undefined;
    /** The font size every item shows, px (`undefined`: mixed). */
    px: number | undefined;
    chip: TextStyleChip;
    align: TextAlign | undefined;
  } | undefined;
  /** The free texts and tables (their ink) the text color works on, the color they share, and whether other kinds are selected too. */
  textColor: { current: string | undefined; texts: readonly TextElement[]; tables: readonly TableElement[]; amongOthers: boolean } | undefined;
  fill:
    | {
        label: string;
        /** The color every item shows (none when mixed, hollow or without header). */
        current: string | undefined;
        /** How the swatches are painted. */
        look: FillLook;
        none: { kind: 'shape' | 'table'; on: boolean } | undefined;
        /** The items the fill works on, and their fills as drawn (`null`: hollow or without header). */
        targets: readonly ElementId[];
        drawn: (scheme: ColorScheme) => readonly (string | null)[];
      }
    | undefined;
  stroke: StrokeModel | undefined;
  /** Line thickness of drawings and arrows: a control of its own for drawings (arrows alongside), in the Line popover for arrows alone. */
  thickness: ThicknessModel | undefined;
  arrowEnds: { start: ArrowHeadKind | undefined; end: ArrowHeadKind | undefined } | undefined;
  /** How the arrows run (arrows alone, not all locked). */
  arrowRoute: { current: ArrowRoute | undefined } | undefined;
  /** The one selected picture or video (to crop and link). */
  image: ImageElement | undefined;
  /** The agent's drawings the Style menu restyles, with their shared style. */
  drawings: { list: ImageElement[]; style: DrawingStyle | undefined } | undefined;
  /** The one selected video (for anyone, locked or not). */
  video: ElementId | undefined;
  /** The web links the selection offers (one opens from the bar). */
  links: readonly string[];
  alignable: boolean;
  /** Three or more units: they can also be spread evenly. */
  distributable: boolean;
}

/** Works out the bar for the selected items. */
function barModel(all: readonly BoardElement[], elements: readonly BoardElement[], measures: ElementMeasures): BarModel {
  const editable = canEditBoard();
  // Locked items in a mixed selection are left out; an all-locked selection keeps them.
  const kept = withoutLockedIdsUnlessAll(elements, new Set(all.map((element) => element.id)));
  const selected = all.filter((element) => kept.has(element.id));
  const allLocked = selected.length > 0 && selected.every(isElementLocked);
  const nonArrows = selected.some((element) => element.type !== 'arrow') ? selected.filter((element) => element.type !== 'arrow') : selected;
  /** Every item (arrows aside) is one of `items`, or a text when texts may come along. */
  const styleableBy = (items: readonly BoardElement[], textsToo: boolean): boolean =>
    items.length > 0 && nonArrows.every((element) => (textsToo && element.type === 'text') || items.includes(element));

  const fillable = selected.filter((element) => element.type === 'note' || element.type === 'shape' || element.type === 'container' || element.type === 'table');
  // Among other fillable items, tables without a header row and sections take no fill.
  const headed = fillable.some((element) => element.type !== 'table') ? fillable.filter((element) => element.type !== 'table' || element.head) : fillable;
  const filled = headed.some((element) => element.type !== 'container') ? headed.filter((element) => element.type !== 'container') : headed;
  // Drawings and arrows take a line color only when nothing fillable is selected.
  const strokable = selected.filter((element) => element.type === 'shape' || ((element.type === 'stroke' || element.type === 'arrow') && fillable.length === 0));
  const shapes = selected.filter((element) => element.type === 'shape');
  const arrows = selected.filter((element) => element.type === 'arrow');
  const tables = selected.filter((element) => element.type === 'table');
  const texts = selected.filter((element): element is TextElement => element.type === 'text');
  const kindable = selected.filter(isKindChangeable);
  const drawings = styleMenuDrawings(selected, elements, isUnreadableDrawing);
  const richTargets = selected.filter((element) => isRichTextItem(element) || element.type === 'table');
  const only = selected.length === 1 ? selected[0] : undefined;
  const alignUnits = all.length > 1 ? alignmentUnits(elements, new Set(all.map((element) => element.id)), measures).length : 0;

  const textShown = richTargets.length > 0;
  const sizes = richTargets.map(storedTextSize);
  const size = sameValue(sizes);
  const px = sameValue(sizes.map((value) => (value === undefined ? DEFAULT_TEXT_STYLE.px : textStyleForSize(value).px)));
  const chip = textStyleChip(sizes, px);

  const filledShapes = filled.filter((element) => element.type === 'shape');
  const filledTables = filled.filter((element) => element.type === 'table');
  const hollow = filledShapes.some((shape) => shape.type === 'shape' && shape.hollow === true);
  const allHollow = filledShapes.length > 0 && filledShapes.length === filled.length && filledShapes.every((shape) => shape.type === 'shape' && shape.hollow === true);
  const onlyTables = filledTables.length > 0 && filledTables.length === filled.length;
  const sharedFill = sameValue(filled.map(fillColorOf));
  const fillShown = sharedFill !== undefined && !hollow && filledTables.every((table) => table.type === 'table' && table.head);
  const fillLook: FillLook = onlyTables ? 'table' : filledShapes.length + filledTables.length === filled.length ? 'shape' : 'note';
  const textInks = [...texts.map((text) => text.color), ...tables.map((table) => (table.type === 'table' ? (table.ink ?? 'ink') : 'ink'))];
  const lineWidths = strokable.map(lineThicknessOf).filter((width): width is number => width !== undefined);
  const lineWidth = sameValue(lineWidths);

  const lineArrows = strokable.filter((element) => element.type === 'arrow');
  const strokeKind: StrokeKind =
    shapes.length > 0 && shapes.length + lineArrows.length === strokable.length ? 'border' : lineArrows.length > 0 && lineArrows.length === strokable.length ? 'line' : 'ink';
  const strokeless = shapes.filter((shape) => shape.type === 'shape' && shape.stroke === undefined).length;
  const lineStyle = sameValue(lineArrows.map((arrow) => (arrow.type === 'arrow' ? arrowLineStyle(arrow) : 'solid')));
  const strokeStyle: StrokeModel['style'] =
    strokeKind === 'border'
      ? strokeless === shapes.length
        ? 'none'
        : strokeless === 0
          ? 'solid'
          : undefined
      : lineStyle;

  return {
    editable,
    allLocked,
    textItem: only !== undefined && isRichTextItem(only) ? only : undefined,
    // Shapes and texts change kind while nothing with text of its own (a note, a table) is selected.
    kind: kindable.length > 0 && selected.every((element) => isKindChangeable(element) || (!isRichTextItem(element) && element.type !== 'table')) ? { current: sameValue(kindable.map((element) => shownBlockKind(blockKindOf(element)))) } : undefined,
    text: textShown ? { size, px, chip, align: sameValue(richTargets.map(textAlignOf)) } : undefined,
    textColor:
      texts.length + tables.length > 0
        ? {
            current: sameValue(textInks),
            texts,
            tables: tables.filter((table): table is TableElement => table.type === 'table'),
            amongOthers: arrows.length > 0 || fillable.length + strokable.length > 0,
          }
        : undefined,
    fill:
      filled.length > 0
        ? {
            label: onlyTables ? uiText('Header fill') : uiText('Fill color'),
            current: fillShown ? sharedFill : undefined,
            look: fillLook,
            none:
              filledShapes.length > 0 && filledShapes.length === filled.length
                ? { kind: 'shape', on: allHollow }
                : onlyTables
                  ? { kind: 'table', on: filledTables.every((table) => table.type === 'table' && !table.head) }
                  : undefined,
            targets: filled.map((element) => element.id),
            drawn: (scheme) =>
              filled.map((element) =>
                element.type === 'shape'
                  ? element.hollow === true
                    ? null
                    : shapeFillForColor(element.color)
                  : element.type === 'table'
                    ? element.head
                      ? tableHeadColors(element, scheme).fill
                      : null
                    : element.type === 'note' || element.type === 'container'
                      ? noteFillColor(element.color)
                      : null,
              ),
          }
        : undefined,
    stroke:
      strokable.length > 0
        ? {
            kind: strokeKind,
            style: strokeStyle,
            color: strokeKind === 'border' ? commonLineColor(shapes) : commonLineColor(strokable),
            targets: strokable.map((element) => element.id),
            colors: (strokeKind === 'border' ? shapes : strokable).map((element) => commonLineColor([element])),
            sheer: (strokeKind === 'border' ? shapes : strokable).map((element) => element.type === 'stroke' && element.brush === 'highlighter'),
          }
        : undefined,
    thickness:
      strokeKind !== 'border' &&
      strokable.length > 0 &&
      strokable.every((element) => element.type === 'arrow' || (element.type === 'stroke' && element.brush !== 'marker' && element.brush !== 'watercolor')) &&
      lineWidths.length > 0
        ? {
            value: lineWidth,
            first: lineWidths[0]!,
            max: lineArrows.length > 0 ? MAX_ARROW_WEIGHT : MAX_PEN_WIDTH,
            targets: strokable.map((element) => element.id),
          }
        : undefined,
    arrowEnds:
      arrows.length > 0 && arrows.length === selected.length
        ? {
            start: sameValue(arrows.map((arrow) => (arrow.type === 'arrow' ? arrowHeads(arrow)[0] : 'none'))),
            end: sameValue(arrows.map((arrow) => (arrow.type === 'arrow' ? arrowHeads(arrow)[1] : 'none'))),
          }
        : undefined,
    arrowRoute:
      !allLocked && arrows.length > 0 && arrows.length === selected.length
        ? { current: sameValue(arrows.map((arrow) => (arrow.type === 'arrow' ? arrowRoute(arrow) : 'elbow'))) }
        : undefined,
    image: editable && only?.type === 'image' ? only : undefined,
    drawings: editable && !allLocked && styleableBy(drawings, true) ? { list: drawings, style: sharedDrawingStyle(drawings) } : undefined,
    video: all.length === 1 && all[0]?.type === 'image' && all[0].video !== undefined ? all[0].id : undefined,
    links: selectionLinks(selected),
    alignable: alignUnits > 1,
    distributable: alignUnits > 2,
  };
}

/* ------------------------------------------------------------------------ */
/* Line colors                                                              */
/* ------------------------------------------------------------------------ */

/**
 * Colors the lines of the unlocked selection: shape borders, arrows and
 * drawings (`ink` leaves shapes without a border alone; `strokeless`
 * outlines only those, in ink).
 */
function paintLines(color: InkColor, kind: StrokeKind, strokeless = false, among?: readonly ElementId[]): boolean {
  if (!ensureEditable()) return false;
  const ids = withoutLockedIds(boardElements(), among === undefined ? selectedIds() : new Set(among));
  if (ids.size === 0) return refuse(LOCKED_MESSAGE);
  const changed = patchElements(
    ids,
    (element) => {
      switch (element.type) {
        case 'shape':
          if (strokeless ? element.stroke !== undefined : kind === 'ink' && element.stroke === undefined) return element;
          return element.stroke === color ? element : { ...element, stroke: color };
        case 'arrow':
        case 'stroke':
          return strokeless || element.color === color ? element : { ...element, color };
        default:
          return element;
      }
    },
    { label: kind === 'border' ? uiText('Border') : uiText('Ink color') },
  );
  if (changed) announce(strokeless ? uiText('Border solid') : colorUpdatedMessage(kind === 'border' ? 'outline' : kind));
  return changed;
}

/**
 * Colors the text of the unlocked free texts and tables selected (a table's
 * ink; the plain ink clears it); arrows alongside keep their color.
 */
function paintTextColor(color: InkColor): boolean {
  if (!ensureEditable()) return false;
  const ids = withoutLockedIds(boardElements(), selectedIds());
  if (ids.size === 0) return refuse(LOCKED_MESSAGE);
  const changed = patchElements(
    ids,
    (element) => {
      if (element.type === 'text') return element.color !== color ? { ...element, color } : element;
      if (element.type !== 'table') return element;
      if (color === 'ink') {
        if (element.ink === undefined) return element;
        const { ink: _ink, ...rest } = element;
        return rest;
      }
      return element.ink !== color ? { ...element, ink: color } : element;
    },
    { label: uiText('Text color') },
  );
  if (changed) announce(colorUpdatedMessage('text'));
  return changed;
}

/* ------------------------------------------------------------------------ */
/* Labels and icons                                                         */
/* ------------------------------------------------------------------------ */

/** A shortcut as this platform writes it. */
function shortcutLabel(key: string, options: { mod?: boolean; shift?: boolean; alt?: boolean } = {}): string {
  if (isApplePlatform()) return (options.alt ? '⌥' : '') + (options.shift ? '⇧' : '') + (options.mod ? '⌘' : '') + key;
  return (options.mod ? 'Ctrl+' : '') + (options.alt ? 'Alt+' : '') + (options.shift ? 'Shift+' : '') + key;
}

/** Narrower than this, the bar leaves bold and italic for several items to the keys. */
const SEVERAL_MARKS_MIN_WIDTH = 520;

/**
 * Bold and italic for what is selected when it is not typed in: several
 * items' texts, or a table's cells; several items also get underline and
 * strikethrough. A table half marked shows them half pressed; with lines
 * picked, they read and mark those lines' cells. Nothing to mark: no buttons.
 */
function severalMarkButtons(selected: readonly BoardElement[], side: ChromeSide, picked: PickedTableLines | null): ReactNode[] {
  const [only] = selected;
  const table = selected.length === 1 && only?.type === 'table' ? only : undefined;
  if (table === undefined && selected.length < 2) return [];
  const pickedHere = picked !== null && picked.id === table?.id ? picked : undefined;
  const items: RichTextItem[] =
    table !== undefined
      ? tableCellItems(table).filter((cell) => pickedHere === undefined || pickedHere.keys.includes(pickedHere.axis === 'rows' ? cell.row : cell.col))
      : selected.filter(isRichTextItem);
  const under = table === undefined ? markAcrossState(items, 'underline') : undefined;
  const line = (mark: 'underline' | 'strike', pressed: boolean) => ({ pressed, onClick: () => void toggleSelectedItemsMark(mark) });
  const lines =
    under === undefined
      ? []
      : [<LineMarksControl key="several-lines" side={side} keys="both" name="several-lines" underline={line('underline', under)} strike={line('strike', markAcrossState(items, 'strike') === true)} />];
  const marks = (['bold', 'italic'] as const satisfies readonly TextMark[]).flatMap((mark) => {
    const state = markAcrossState(items, mark);
    if (state === undefined) return [];
    const mixed = table !== undefined && state === false && markSomewhere(items, mark);
    const name = mark === 'bold' ? uiText('Bold') : uiText('Italic');
    return [
      <ToolButton
        key={`several-${mark}`}
        label={name}
        tipSide={side}
        shortcut={shortcutLabel(mark === 'bold' ? 'B' : 'I', { mod: true })}
        icon={<SelectionIcon name={mark} />}
        pressed={state}
        {...(mixed ? { 'aria-pressed': 'mixed' as const } : {})}
        onClick={() => (table !== undefined ? toggleTableMark(table.id, mark) : toggleSelectedItemsMark(mark))}
      />,
    ];
  });
  return [...marks, ...lines];
}

/** A block kind's name. */
function blockKindLabel(kind: BlockKind): string {
  return kind === 'text' ? uiText('Text') : uiText(SHAPE_KIND_LABELS[kind]);
}

/** The kind a block shows as (a rounded rectangle as a rectangle). */
function shownBlockKind(kind: BlockKind): BlockKind {
  return kind === 'text' ? kind : shownShapeKind(kind);
}

/** Every kind a shape or text can turn into, in menu order. */
const BLOCK_KINDS: readonly BlockKind[] = [...SHAPE_MENU_KINDS, 'text'];

/** Columns of the kind grid. */
const KIND_COLUMNS = 5;

/** Arrow end styles as named in the menu. */
const ARROW_HEAD_LABELS: Readonly<Record<ArrowHeadKind, string>> = {
  none: uiText('None'),
  arrow: uiText('Arrowhead'),
  circle: uiText('Circle'),
};

/** Line styles as named in the line popovers. */
const LINE_STYLE_LABELS: Readonly<Record<LineStyle, string>> = { none: uiText('None'), solid: uiText('Solid'), dashed: uiText('Dashed'), flowing: uiText('Flowing') };

/** Alignment edges, in the align popover's two rows. */
const ALIGN_EDGE_ROWS: readonly (readonly { edge: AlignEdge; icon: ReactNode }[])[] = [
  [
    { edge: 'left', icon: <AlignStartVertical aria-hidden="true" /> },
    { edge: 'hcenter', icon: <AlignCenterVertical aria-hidden="true" /> },
    { edge: 'right', icon: <AlignEndVertical aria-hidden="true" /> },
  ],
  [
    { edge: 'top', icon: <AlignStartHorizontal aria-hidden="true" /> },
    { edge: 'vcenter', icon: <AlignCenterHorizontal aria-hidden="true" /> },
    { edge: 'bottom', icon: <AlignEndHorizontal aria-hidden="true" /> },
  ],
];

/** The distribute buttons, after the align rows. */
const DISTRIBUTE_AXES: readonly { axis: DistributeAxis; icon: ReactNode }[] = [
  { axis: 'x', icon: <AlignHorizontalSpaceBetween aria-hidden="true" /> },
  { axis: 'y', icon: <AlignVerticalSpaceBetween aria-hidden="true" /> },
];

/** Text alignment icons. */
const TEXT_ALIGN_ICONS: Readonly<Record<TextAlign, ReactNode>> = {
  left: <SelectionIcon name="left" />,
  center: <SelectionIcon name="center" />,
  right: <SelectionIcon name="right" />,
};

/** A solid, dashed, flowing or missing line, drawn like a lucide icon. */
function LineStyleIcon({ style }: { style: LineStyle }) {
  if (style === 'none') return <Minus aria-hidden="true" className="opacity-40" />;
  if (style === 'flowing') {
    // Dashes running into a chevron: dashes on the move.
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 12h13" strokeDasharray="3 4" />
        <path d="m16 8 4 4-4 4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
      <path d="M4 12h16" strokeDasharray={style === 'dashed' ? '3 4' : undefined} />
    </svg>
  );
}

/** The icon of an arrow end style (`start` mirrors the arrowhead). */
function ArrowHeadIcon({ kind, end }: { kind: ArrowHeadKind | undefined; end: 'start' | 'end' }) {
  if (kind === 'arrow') return end === 'start' ? <MoveLeft aria-hidden="true" /> : <MoveRight aria-hidden="true" />;
  if (kind === 'circle') return <CircleDot aria-hidden="true" />;
  if (kind === 'none') return <Minus aria-hidden="true" />;
  return <Ellipsis aria-hidden="true" />;
}

/** The icon of a block kind. */
function BlockKindIcon({ kind }: { kind: BlockKind }) {
  if (kind === 'rect') return <SelectionIcon name="rect" />;
  return kind === 'text' ? <Type aria-hidden="true" /> : <ShapeKindIcon kind={kind} />;
}

/** One backdrop the texts all share (the first one's, when they sit on the same kind), else none. */
function sharedTextBackdrop(backdrops: readonly (TextBackdrop | undefined)[]): TextBackdrop | undefined {
  const [first] = backdrops;
  const alike = (backdrop: TextBackdrop | undefined): boolean =>
    backdrop === first || (backdrop !== undefined && first !== undefined && backdrop.paper === first.paper && (backdrop.paper || backdrop.color === first.color));
  return backdrops.every(alike) ? first : undefined;
}

/** How a selection draws its fills: as notes, as shapes, or as table headers. */
type FillLook = 'note' | 'shape' | 'table';

/** A fill as a selection of that look draws it. */
function drawnFill(look: FillLook, stored: FillColor, scheme: ColorScheme): string {
  return look === 'table' ? tableHeadColors({ color: stored }, scheme).fill : look === 'shape' ? shapeFillForColor(stored) : noteFillColor(stored);
}

/** The fill swatches: the palette, each painted by `drawn`; a swatch's name is what picking it stores. */
function fillSwatches(drawn: (stored: FillColor) => string): Swatch[] {
  return FILL_TONES.map((tone) => ({ name: FILL_TONE_STORED[tone], value: drawn(FILL_TONE_STORED[tone]), label: capitalizeFirstLetter(tone) }));
}

/** The swatch a stored fill picks out: the palette color it is, else itself. */
function fillSwatchName(stored: string | undefined): string | undefined {
  if (stored === undefined) return undefined;
  const tone = fillTone(stored);
  return tone !== undefined ? FILL_TONE_STORED[tone] : stored;
}

/* ------------------------------------------------------------------------ */
/* Controls                                                                 */
/* ------------------------------------------------------------------------ */

/** Props every popup control takes: the side its popup opens on (away from the selection). */
interface SideProps {
  side: ChromeSide;
}

/** A color picked on a Custom page as a fill that draws as picked: a palette color's code is nudged off it (it would draw as the palette color). */
function ownFill(hex: string, drawn: (stored: string) => string): string {
  if (drawn(hex).toLowerCase() === hex) return hex;
  const last = Number.parseInt(hex.slice(-1), 16);
  return hex.slice(0, -1) + (last ^ 1).toString(16);
}

/** The kind picker: every shape outline and Text. */
function KindPicker({ current, side }: SideProps & { current: BlockKind | undefined }) {
  const [open, setOpen] = useState(false);
  const label = current === undefined ? uiText('Mixed') : blockKindLabel(current);
  return (
    <ChromePopover
      open={open}
      onOpenChange={setOpen}
      side={side}
      label={uiText("Kind")}
      className="p-1.5"
      trigger={
        <ToolButton
          label={uiFormat`Kind: ${label}`}
          tipSide={side}
          className="wb-caret-button"
          icon={<CaretFace>{current === undefined ? <Shapes aria-hidden="true" /> : <BlockKindIcon kind={current} />}</CaretFace>}
        />
      }
    >
      <div role="group" aria-label={uiText("Kind")} className="grid grid-cols-5 gap-0.5" onKeyDown={(event) => moveInGrid(event, KIND_COLUMNS)}>
        {BLOCK_KINDS.map((kind) => (
          <ToolButton
            key={kind}
            size="lg"
            label={blockKindLabel(kind)}
            tipSide={side}
            icon={<BlockKindIcon kind={kind} />}
            pressed={current === kind}
            onClick={() => {
              setOpen(false);
              if (kind !== current) setBlockKind(kind, blockKindLabel(kind));
            }}
          />
        ))}
      </div>
    </ChromePopover>
  );
}

const SIZE_ITEM = 'button[data-size-item]';
/** The text size panel's planned height: a 28px row per size, the divider, Custom and the padding. */
const TEXT_SIZE_PANEL_HEIGHT = TEXT_SIZES.length * 28 + 9 + 36 + 12;

/** Moves focus between the named sizes of the text size panel with the arrow keys, Home and End. */
function moveBetweenSizes(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(SIZE_ITEM)];
  const at = items.indexOf(event.target as HTMLButtonElement);
  if (at < 0) return;
  const next =
    event.key === 'ArrowDown'
      ? items[(at + 1) % items.length]
      : event.key === 'ArrowUp'
        ? items[(at - 1 + items.length) % items.length]
        : event.key === 'Home'
          ? items[0]
          : event.key === 'End'
            ? items.at(-1)
            : event.key.length === 1 && !event.shiftKey
              ? items.find((item) => item.textContent?.toLowerCase().startsWith(event.key.toLowerCase()))
              : undefined;
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

/** The text style button: the size's name and its pixels, with the control's name as its tooltip. */
const TextSizeButton = forwardRef<HTMLButtonElement, ChromeButtonProps & { tipSide: ChromeSide; chip: TextStyleChip }>(function TextSizeButton({ tipSide, chip, ...rest }, ref) {
  return (
    <Tip label={uiText("Text style")} side={tipSide}>
      <ChromeButton ref={ref} size="xl" className="gap-1 ps-2 pe-1.5" {...rest}>
        <span className="flex items-baseline gap-1.5">
          <span className="max-w-24 truncate">{chip.name}</span>
          {chip.size === undefined ? null : <span className="tabular-nums opacity-65 max-[336px]:hidden">{chip.size}</span>}
        </span>
        <SelectionCaret />
      </ChromeButton>
    </Tip>
  );
});

/**
 * The text size panel: its button shows the style (`Large 28`, `Sans 31`
 * for a pixel size); each named size is set in its own size with its
 * pixels beside it, and Custom takes a pixel size.
 */
function TextSizeMenu({ current, px, chip, side }: SideProps & { current: BoardTextSize | undefined; px: number | undefined; chip: TextStyleChip }) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const inline = useInlineCustomSize();
  const commit = (size: BoardTextSize | undefined) => {
    if (size !== undefined && size !== current) setTextSize(size);
  };
  return (
    <ChromePopover
      open={open}
      onOpenChange={setOpen}
      side={side}
      align="center"
      label={uiText("Text size")}
      className="min-w-40 p-1.5"
      planHeight={TEXT_SIZE_PANEL_HEIGHT}
      initialFocus={(openedBy) =>
        openedBy !== 'keyboard' && openedBy !== ''
          ? false
          : panelRef.current?.querySelector<HTMLElement>(`${SIZE_ITEM}[aria-pressed="true"]`) ??
        panelRef.current?.querySelector<HTMLElement>(typeof current === 'number' ? 'input, [data-custom-size]' : SIZE_ITEM) ??
        null
      }
      trigger={
        <TextSizeButton
          tipSide={side}
          chip={chip}
          aria-label={uiFormat`Text style: ${textStyleChipText(chip)}`}
          aria-haspopup="dialog"
          onKeyDown={(event) => {
            if (!open && isPlainArrowUpOrDown(event)) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        />
      }
    >
      <div ref={panelRef}>
        <div role="group" aria-label={uiText("Text size")} onKeyDown={moveBetweenSizes}>
          {TEXT_SIZES.map((size) => {
            const { px: sizePx, weight } = TEXT_SIZE_STYLES[size];
            const label = textSizeName(size);
            const on = current === size;
            return (
              <button
                key={size}
                type="button"
                data-size-item=""
                aria-pressed={on}
                className="flex h-7 w-full cursor-default select-none items-center gap-2 rounded-[8px] px-2.5 text-left outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover"
                onClick={() => {
                  commit(size);
                  setOpen(false);
                }}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">{on ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : null}</span>
                <span style={{ fontSize: Math.min(16, 12 * (sizePx / 14) ** 0.15), fontWeight: weight }}>{label}</span>
                <span className="ms-auto ps-3 text-chrome-muted tabular-nums">{sizePx.toLocaleString()}</span>
              </button>
            );
          })}
          {inline ? null : (
            <>
              <div role="separator" className="mx-2.5 my-1 h-px bg-chrome-line" />
              <CustomSizeRow
                shown={typeof current === 'number' ? current : undefined}
                itemAttribute="data-size-item"
                choice={{
                  px,
                  ...TEXT_SIZE_PIXEL_RANGE,
                  onPick: (size) => {
                    commit(normalizeBoardTextSize(size));
                    setOpen(false);
                  },
                }}
              />
            </>
          )}
        </div>
        {inline ? (
          <>
            <div role="separator" className="mx-2.5 my-1 h-px bg-chrome-line" />
            <label
              className="flex items-center justify-between gap-3 pt-0.5 pb-1 ps-2.5 pe-1"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !isComposingKey(event.nativeEvent)) setOpen(false);
              }}
            >
              {uiText("Custom")}
              <ScrubNumberField
                aria-label={uiText("Custom text size")}
                unit="px"
                value={px ?? null}
                mixed={px === undefined}
                min={TEXT_SIZE_PIXEL_RANGE.min}
                max={TEXT_SIZE_PIXEL_RANGE.max}
                className="w-24"
                onCommit={(value) => commit(normalizeBoardTextSize(value))}
              />
            </label>
          </>
        ) : null}
      </div>
    </ChromePopover>
  );
}

/**
 * The columns of a lone table the alignment menu works on: the one typed
 * in, or the ones picked with the column handles (`cols` empty: the whole
 * table), and the alignment they share.
 */
function useAlignedColumns(): { table: ElementId; cols: readonly string[]; current: TextAlign | undefined } | undefined {
  const editing = useSelection((state) => state.editing);
  const lone = useSelection((state) => (state.ids.length === 1 ? state.ids[0] : undefined));
  const table = useBoard((state) => (lone === undefined ? undefined : state.byId.get(lone)));
  const picked = useTableLines((state) => state.picked);
  if (table?.type !== 'table') return undefined;
  const cols = editing?.kind === 'cell' && editing.id === table.id ? [editing.col] : picked?.id === table.id && picked.axis === 'cols' ? picked.keys : [];
  const shown = new Set((cols.length > 0 ? cols : tableColumnIds(table)).map((col) => tableCellTextAlign(table, col) ?? 'left'));
  return { table: table.id, cols, current: shown.size === 1 ? [...shown][0] : undefined };
}

/** The text alignment menu; in a table, it aligns the column typed in or the columns picked. */
function TextAlignMenu({ current: shown, side }: SideProps & { current: TextAlign | undefined }) {
  const columns = useAlignedColumns();
  const current = columns === undefined ? shown : columns.current;
  const name = current === undefined ? uiText('Alignment: mixed') : uiFormat`Alignment: ${TEXT_ALIGN_LABELS[current]}`;
  return (
    <ChromeMenu
      side={side}
      align="center"
      tip={{ label: name, side }}
      trigger={
        <ChromeButton size="xl" aria-label={name} className="wb-caret-button">
          <CaretFace>{TEXT_ALIGN_ICONS[current ?? 'left']}</CaretFace>
        </ChromeButton>
      }
    >
      {(['left', 'center', 'right'] as const).map((align) => (
        <ChromeMenuItem key={align} checked={current === align} icon={TEXT_ALIGN_ICONS[align]} onSelect={() => (columns !== undefined && columns.cols.length > 0 ? setTableColumnAligns(columns.table, columns.cols, align) : setTextAlign(align))}>
          {TEXT_ALIGN_LABELS[align]}
        </ChromeMenuItem>
      ))}
      {columns && columns.cols.length > 0 && (
        <ChromeMenuItem onSelect={() => setTableColumnAligns(columns.table, columns.cols, undefined)}>
          {uiText("Use table alignment")}
        </ChromeMenuItem>
      )}
    </ChromeMenu>
  );
}

/** Text color (free text): a chip with a T on it; each color is shown as the texts would draw it. */
function TextColorButton({ textColor, side }: SideProps & { textColor: NonNullable<BarModel['textColor']> }) {
  const scheme = useColorScheme();
  const { current, texts, tables, amongOthers } = textColor;
  const backdrops = useElementView((state) => state.backdrops);
  const shared = useMemo(() => sharedTextBackdrop([...texts.map((text) => backdrops.get(text.id)), ...tables.map(() => undefined)]), [texts, tables, backdrops]);
  const size = texts[0]?.size ?? tables[0]?.size ?? 'body';
  const drawn = useMemo(() => (ink: string) => textInkColor({ color: ink, size }, shared, scheme), [size, shared, scheme]);
  const swatches = useInkSwatches(current, drawn);
  const painted = [...new Set([...texts.map((text) => drawn(text.color)), ...tables.map((table) => drawn(table.ink ?? 'ink'))])];
  const paint = painted.length === 1 ? painted[0] : undefined;
  return (
    <ColorPopover
      label={uiText("Text color")}
      side={side}
      rows={swatches}
      current={currentInkSwatch(current)}
      paint={paint}
      code={current === undefined ? undefined : inkCode(current)}
      mixed={painted}
      custom={{ start: inkCode('ink'), onPick: (hex) => paintTextColor(hex as InkColor) }}
      glyph={amongOthers ? <TextColorChip paint={paint} /> : undefined}
      onPick={(name) => paintTextColor(toneInkFor(name) as InkColor)}
    />
  );
}

/** Fill color (Header fill for tables), with None for shapes (hollow) and tables (no header row). */
function FillButton({ fill, side }: SideProps & { fill: NonNullable<BarModel['fill']> }) {
  const none = fill.none;
  const scheme = useColorScheme();
  const swatches = useMemo(() => fillSwatches((stored) => drawnFill(fill.look, stored, scheme)), [fill.look, scheme]);
  const drawn = (stored: string): string => drawnFill(fill.look, stored as FillColor, scheme);
  // The picker shows a header's own color, and a note's or shape's as drawn.
  const seen = fill.current === undefined ? undefined : fill.look === 'table' ? blockColorHex(fill.current).toLowerCase() : hexOf(drawn(fill.current));
  return (
    <ColorPopover
      label={fill.label}
      side={side}
      rows={swatches}
      current={fillSwatchName(fill.current)}
      paint={fill.current === undefined ? undefined : drawn(fill.current)}
      code={seen}
      mixed={fill.drawn(scheme)}
      none={none ? { on: none.on, onPick: () => (none.kind === 'shape' ? setShapeFill('none') : setTableHeader(null)) } : undefined}
      custom={{
        start: hexOf(noteFillColor('yellow')) ?? '#fff3b0',
        onPick: (hex) => setFillColor((fill.look === 'table' ? hex : ownFill(hex, drawn)) as FillColor, fill.targets),
      }}
      onPick={(name) => setFillColor(name as FillColor, fill.targets)}
    />
  );
}

/** A heat map toggle of the cell's column or row: a ramp of the color it has or would take, and a check while it is on. */
function HeatToggle({ table, axis, line }: { table: TableElement; axis: TableAxis; line: string }) {
  const scheme = useColorScheme();
  const lastPicked = useTableHeat((state) => state.lastPicked);
  const on = table.heat?.[axis]?.[line] !== undefined;
  const refusal = heatRefusal(table, axis, line);
  return (
    <ChromeButton
      pressed={on}
      className="w-full justify-start gap-2 px-2 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
      {...(refusal !== undefined ? { 'aria-disabled': true, title: refusal } : {})}
      onClick={() => {
        if (refusal === undefined) toggleTableLineHeat(table.id, axis, line);
      }}
    >
      <span aria-hidden="true" className="h-3 w-6 shrink-0 rounded-[3px] ring-1 ring-inset ring-black/10 dark:ring-white/15" style={{ background: heatRampGradient(heatColorFor(table, axis, line, lastPicked), scheme) }} />
      <span className="flex-1 text-left">{TABLE_HEAT_LABELS.toggle(axis)}</span>
      <span aria-hidden="true" className="flex size-4 items-center justify-center">{on ? <Check className="size-4" strokeWidth={2.25} /> : null}</span>
    </ChromeButton>
  );
}

/**
 * Cell color, for the table cell being typed into: its fill (None clears
 * it; the header row takes none), heat map toggles for its column and row
 * (no row heat map on the header row) under the colors; with a heat map
 * over the cell, the colors are the heat map's.
 */
function CellColorButton({ table, row, col, side }: SideProps & { table: TableElement; row: string; col: string }) {
  const scheme = useColorScheme();
  const fill = tableCellFill(table, row, col);
  const rowHeat = takesRowHeat(table, row);
  const heatAxis: TableAxis | undefined = table.heat?.cols?.[col] !== undefined ? 'cols' : rowHeat && table.heat?.rows?.[row] !== undefined ? 'rows' : undefined;
  const heatLine = heatAxis === 'cols' ? col : row;
  const heat = heatAxis === undefined ? undefined : table.heat?.[heatAxis]?.[heatLine];
  const cellSwatches = useMemo(() => fillSwatches((stored) => tableFillPaint(stored, scheme).fill), [scheme]);
  const toggles = (
    <div role="group" aria-label={uiText("Heat map")} className="mt-1 flex flex-col border-t border-chrome-line pt-1">
      <HeatToggle table={table} axis="cols" line={col} />
      {rowHeat ? <HeatToggle table={table} axis="rows" line={row} /> : null}
    </div>
  );
  if (heatAxis !== undefined && heat !== undefined) {
    return (
      <ColorPopover
        label={uiText("Heat map color")}
        side={side}
        rows={cellSwatches}
        current={fillSwatchName(heat)}
        paint={shapeFillForColor(heat)}
        code={blockColorHex(heat).toLowerCase()}
        none={{ on: false, onPick: () => setTableLineHeat(table.id, heatAxis, heatLine, '') }}
        custom={{ start: hexOf(noteFillColor('yellow')) ?? '#fff3b0', onPick: (hex) => pickTableHeatColor(table.id, heatAxis, heatLine, hex as FillColor) }}
        onPick={(name) => pickTableHeatColor(table.id, heatAxis, heatLine, name as FillColor)}
        below={toggles}
      />
    );
  }
  return (
    <ColorPopover
      label={uiText("Fill color")}
      side={side}
      rows={rowHeat ? cellSwatches : []}
      current={fill === '' ? undefined : fillSwatchName(fill)}
      paint={fill === '' ? undefined : tableFillPaint(fill, scheme).fill}
      code={fill === '' ? undefined : blockColorHex(fill).toLowerCase()}
      none={rowHeat ? { on: fill === '', onPick: () => setTableCellFill(table.id, [{ row, col }], '') } : undefined}
      custom={rowHeat ? { start: hexOf(noteFillColor('yellow')) ?? '#fff3b0', onPick: (hex) => setTableCellFill(table.id, [{ row, col }], hex as FillColor) } : undefined}
      onPick={(name) => setTableCellFill(table.id, [{ row, col }], name as FillColor)}
      below={toggles}
    />
  );
}

/** The color of the cells of lines picked with a table's handles; a single picked line with a heat map colors the heat map. */
function PickedLinesFillButton({ table, picked, tint, side }: SideProps & { table: TableElement; picked: PickedTableLines; tint: NonNullable<ReturnType<typeof pickedLinesTint>> }) {
  const scheme = useColorScheme();
  const cellSwatches = useMemo(() => fillSwatches((stored) => tableFillPaint(stored, scheme).fill), [scheme]);
  const { heat, fills } = tint;
  const shared = heat ?? (fills.length === 1 ? fills[0] : undefined);
  const shown = shared === '' ? undefined : shared;
  const code = shown === undefined ? undefined : blockColorHex(shown).toLowerCase();
  const apply = (color: FillColor | ''): void => void tintPickedTableLines(table.id, picked, color);
  return (
    <ColorPopover
      label={heat !== undefined ? uiText('Heat map color') : uiText('Fill color')}
      side={side}
      rows={cellSwatches}
      current={fillSwatchName(shown)}
      paint={shown === undefined ? undefined : heat !== undefined ? shapeFillForColor(shown) : tableFillPaint(shown, scheme).fill}
      code={code}
      mixed={fills.map((fill) => (fill === '' ? null : tableFillPaint(fill, scheme).fill))}
      none={{ on: heat === undefined && fills.every((fill) => fill === ''), onPick: () => apply('') }}
      custom={{
        start: code ?? hexOf(noteFillColor('yellow')) ?? '#fff3b0',
        onPick: (hex) => {
          if (hex.toLowerCase() !== code) apply(hex.toLowerCase() as FillColor);
        },
      }}
      onPick={(name) => apply(name as FillColor)}
    />
  );
}

/**
 * Drawing ink, for a selection of drawings (with whatever else takes a line
 * color). Highlighters alone offer the highlighter tones; highlighters
 * among other lines offer the named inks, which each draws its own way.
 */
function InkButton({ stroke, side }: SideProps & { stroke: StrokeModel }) {
  const scheme = useColorScheme();
  const swatches = useInkSwatches(stroke.color);
  const allSheer = stroke.sheer.length > 0 && stroke.sheer.every(Boolean);
  const someSheer = stroke.sheer.some(Boolean);
  const drawnSheer = (ink: string): string => brushInkColor('highlighter', ink, scheme);
  const mixed = stroke.colors.map((color, index) => (color === undefined ? null : stroke.sheer[index] === true ? drawnSheer(color) : themedInkColor(color, scheme)));
  if (someSheer) {
    const shown = allSheer ? stroke.color : undefined;
    const light = shown === undefined ? undefined : brushInkColor('highlighter', shown, 'light');
    return (
      <ColorPopover
        label={uiText("Ink color")}
        side={side}
        rows={allSheer ? highlighterSwatches(light, drawnSheer) : namedInkSwatches((ink) => themedInkColor(ink, scheme))}
        current={light}
        paint={shown === undefined ? undefined : drawnSheer(shown)}
        code={light}
        mixed={mixed}
        custom={{ start: light ?? inkCode('ink'), onPick: (hex) => paintLines(hex as InkColor, 'ink', false, stroke.targets) }}
        onPick={(name) => paintLines(name as InkColor, 'ink', false, stroke.targets)}
      />
    );
  }
  return (
    <ColorPopover
      label={uiText("Ink color")}
      side={side}
      rows={swatches}
      current={currentInkSwatch(stroke.color)}
      paint={stroke.color === undefined ? undefined : themedInkColor(stroke.color, scheme)}
      code={stroke.color === undefined ? undefined : inkCode(stroke.color)}
      mixed={mixed}
      custom={{ start: inkCode('ink'), onPick: (hex) => paintLines(hex as InkColor, 'ink', false, stroke.targets) }}
      onPick={(name) => paintLines(toneInkFor(name) as InkColor, 'ink', false, stroke.targets)}
    />
  );
}

/** The color of arrows' lines, beside their Line popover. */
function LineColorButton({ stroke, side }: SideProps & { stroke: StrokeModel }) {
  const scheme = useColorScheme();
  const swatches = useInkSwatches(stroke.color);
  return (
    <ColorPopover
      label={uiText("Line color")}
      side={side}
      rows={swatches}
      current={currentInkSwatch(stroke.color)}
      paint={stroke.color === undefined ? undefined : themedInkColor(stroke.color, scheme)}
      code={stroke.color === undefined ? undefined : inkCode(stroke.color)}
      mixed={stroke.colors.map((color) => (color === undefined ? null : themedInkColor(color, scheme)))}
      custom={{ start: inkCode('ink'), onPick: (hex) => paintLines(hex as InkColor, 'line', false, stroke.targets) }}
      onPick={(name) => paintLines(toneInkFor(name) as InkColor, 'line', false, stroke.targets)}
    />
  );
}

/**
 * A line thickness field, px: live while scrubbed (one undo step), and a
 * key step from a thickness between whole ones lands on the whole one.
 */
function ThicknessField({ thickness }: { thickness: ThicknessModel }) {
  const typing = useRef(false);
  const keyedWhileTyping = useRef(false);
  const scrub = useRef<string | undefined>(undefined);
  const from = thickness.value ?? thickness.first;
  const stepped = (next: number): number => {
    if (typing.current || keyedWhileTyping.current || Math.abs(Math.abs(next - from) - 1) > 1e-9) return next;
    return next > from ? Math.floor(next) : Math.ceil(next);
  };
  return (
    <div
      className="w-28"
      onInput={() => {
        typing.current = true;
      }}
      onBlur={() => {
        typing.current = false;
      }}
      onKeyDownCapture={() => {
        keyedWhileTyping.current = typing.current;
      }}
      onPointerDownCapture={() => {
        keyedWhileTyping.current = false;
      }}
    >
      <ScrubNumberField
        aria-label={LINE_THICKNESS_LABEL}
        title={LINE_THICKNESS_LABEL}
        label={<LineWeightIcon />}
        unit="px"
        value={thickness.value ?? null}
        mixed={thickness.value === undefined}
        min={1}
        max={thickness.max}
        step={1}
        precision={1}
        onChange={(value) => {
          scrub.current ??= `line-thickness:${Date.now()}`;
          setLineThickness(value, thickness.targets, scrub.current);
        }}
        onCommit={(value) => {
          const key = scrub.current;
          scrub.current = undefined;
          setLineThickness(key === undefined ? stepped(value) : value, thickness.targets, key);
        }}
      />
    </div>
  );
}

/** Line thickness of drawings (arrows alongside), as a button of its own. */
function ThicknessButton({ thickness, side }: SideProps & { thickness: ThicknessModel }) {
  return (
    <ChromePopover side={side} label={LINE_THICKNESS_LABEL} className="p-2" trigger={<ToolButton label={LINE_THICKNESS_LABEL} tipSide={side} icon={<LineWeightIcon />} />}>
      <ThicknessField thickness={thickness} />
    </ChromePopover>
  );
}

/**
 * Border (shapes): None or Solid, and a Border color row (None removes the
 * border). Line (arrows): the line style and the thickness; their color
 * has a button of its own.
 */
function LineStylePopover({ stroke, thickness, side }: SideProps & { stroke: StrokeModel; thickness: ThicknessModel | undefined }) {
  const scheme = useColorScheme();
  const swatches = useInkSwatches(stroke.color);
  const border = stroke.kind === 'border';
  const name = border ? uiText('Border') : uiText('Line');
  const styles: readonly LineStyle[] = border ? ['none', 'solid'] : ARROW_LINE_STYLES;
  const pickStyle = (style: LineStyle): void => {
    if (!border) setArrowLineStyle(style === 'none' ? 'solid' : style);
    else if (style === 'none') setShapeBorder(null);
    else paintLines('ink', 'border', true, stroke.targets);
  };
  return (
    <ChromePopover side={side} label={name} className="flex flex-col gap-1.5 p-1.5" trigger={<ToolButton label={name} tipSide={side} icon={<SelectionIcon name="border" />} />}>
      <div role="radiogroup" aria-label={border ? uiText('Border style') : uiText('Line style')} className="flex items-center gap-0.5">
        {styles.map((style) => (
          <ChromeButton
            key={style}
            size="lg"
            role="radio"
            aria-checked={stroke.style === style}
            pressed={stroke.style === style}
            className="flex-1 gap-1.5 px-2"
            onClick={() => pickStyle(style)}
          >
            <LineStyleIcon style={style} />
            {LINE_STYLE_LABELS[style]}
          </ChromeButton>
        ))}
      </div>
      {border ? (
        <ColorPopover
          row
          label={uiText("Border color")}
          side={side}
          rows={swatches}
          current={stroke.style === 'none' ? undefined : currentInkSwatch(stroke.color)}
          paint={stroke.color === undefined ? undefined : themedInkColor(stroke.color, scheme)}
          code={stroke.color === undefined ? undefined : inkCode(stroke.color)}
          mixed={stroke.colors.map((color) => (color === undefined ? null : themedInkColor(color, scheme)))}
          none={{ on: stroke.style === 'none', onPick: () => setShapeBorder(null) }}
          custom={{ start: inkCode(stroke.color ?? 'ink'), onPick: (hex) => paintLines(hex as InkColor, 'border', false, stroke.targets) }}
          onPick={(color) => paintLines((color === stroke.color ? color : toneInkFor(color)) as InkColor, 'border', false, stroke.targets)}
        />
      ) : thickness !== undefined ? (
        <ThicknessField thickness={thickness} />
      ) : null}
    </ChromePopover>
  );
}

/** Arrow shape: elbow, straight or curved, as a row of icons. */
function ArrowRoutePicker({ current, side }: SideProps & { current: ArrowRoute | undefined }) {
  const [open, setOpen] = useState(false);
  const label = arrowShapeLabel(current);
  return (
    <ChromePopover
      open={open}
      onOpenChange={setOpen}
      side={side}
      label={uiText("Arrow shape")}
      className="p-1.5"
      trigger={<ToolButton label={label} tipSide={side} className="wb-caret-button" data-testid="wb-route" icon={<CaretFace><ArrowRouteIcon route={current} /></CaretFace>} />}
    >
      <div role="group" aria-label={label} className="flex items-center gap-0.5" onKeyDown={(event) => moveInGrid(event, ARROW_ROUTES.length)}>
        {ARROW_ROUTES.map((route) => (
          <ToolButton
            key={route}
            size="lg"
            label={ARROW_ROUTE_LABELS[route]}
            tipSide={side}
            data-testid={`wb-route-${route}`}
            icon={<ArrowRouteIcon route={route} />}
            pressed={current === route}
            onClick={() => {
              setOpen(false);
              if (route !== current) setArrowRoute(route);
            }}
          />
        ))}
      </div>
    </ChromePopover>
  );
}

/** One arrow end's style. */
function ArrowEndPicker({ end, current, side }: SideProps & { end: 'start' | 'end'; current: ArrowHeadKind | undefined }) {
  const label = `${end === 'start' ? uiText('Arrow start') : uiText('Arrow end')}: ${current === undefined ? 'mixed' : current === 'arrow' ? 'arrowhead' : current}`;
  return (
    <ChromeMenu
      side={side}
      align="center"
      tip={{ label, side }}
      trigger={
        <ChromeButton size="xl" aria-label={label} className="wb-caret-button">
          <CaretFace>
            <ArrowHeadIcon kind={current} end={end} />
          </CaretFace>
        </ChromeButton>
      }
    >
      {(['none', 'arrow', 'circle'] as const).map((kind) => (
        <ChromeMenuItem key={kind} checked={current === kind} icon={<ArrowHeadIcon kind={kind} end={end} />} onSelect={() => setArrowHead(end, kind)}>
          {ARROW_HEAD_LABELS[kind]}
        </ChromeMenuItem>
      ))}
    </ChromeMenu>
  );
}

/** A picture's web link: add, change or remove it. */
function PictureLinkButton({ image, side }: SideProps & { image: ImageElement }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [bad, setBad] = useState(false);
  const hintId = useId();
  const href = image.href;
  useEffect(() => {
    // ⇧⌘U with the picture selected.
    const onKey = (): void => {
      setDraft(href ?? '');
      setBad(false);
      setOpen(true);
      announce(href !== undefined ? LINK_FIELD_MESSAGES.edit() : LINK_FIELD_MESSAGES.field());
    };
    document.addEventListener(PICTURE_LINK_KEY_EVENT, onKey);
    return () => document.removeEventListener(PICTURE_LINK_KEY_EVENT, onKey);
  }, [href]);
  return (
    <ChromePopover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(image.href ?? '');
          setBad(false);
          announce(image.href !== undefined ? LINK_FIELD_MESSAGES.edit() : LINK_FIELD_MESSAGES.field());
        } else if (draft.trim() !== (image.href ?? '').trim()) {
          announce(LINK_EDIT_MESSAGES.discarded);
        }
      }}
      side={side}
      label={uiText("Picture link")}
      className="p-2"
      trigger={
        <ToolButton
          label={uiText("Link")}
          data-fold-keep=""
          tip={image.href === undefined ? uiText('Link the image') : uiFormat`Edit the link to ${linkDisplayUrl(image.href)}`}
          tipSide={side}
          icon={<SelectionIcon name="link" />}
          pressed={image.href !== undefined}
        />
      }
    >
      <form
        className="flex flex-wrap items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          // A typed address that is no link stays in the field, the problem shown under it (said again on a second try).
          if (draft.trim() !== '' && imageLinkOf(draft) === undefined) {
            if (bad) announce(NOT_A_LINK_MESSAGE);
            setBad(true);
            return;
          }
          setImageLink(image.id, draft);
          setOpen(false);
        }}
      >
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setBad(false);
          }}
          onKeyDown={(event) => {
            // Return submits even while Save link is disabled (a disabled default button blocks implicit submission).
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
          ref={(input) => {
            if (input === null || input.dataset.opened !== undefined) return;
            input.dataset.opened = '';
            input.select();
            input.scrollLeft = 0;
          }}
          aria-invalid={bad ? true : undefined}
          aria-describedby={bad ? hintId : undefined}
          placeholder={uiText("Paste a link")}
          aria-label={uiText("Link address")}
          className="h-8 w-60 max-w-[calc(100vw-200px)] rounded-[8px] bg-chrome-field px-2 text-[14px] text-chrome-fg outline-none ring-1 ring-inset ring-chrome-line placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-accent"
        />
        {image.href !== undefined ? (
          <ToolButton
            size="lg"
            label={uiText("Remove link")}
            tip={uiText("Remove the link")}
            tipSide={side}
            icon={<Unlink aria-hidden="true" />}
            onClick={() => {
              setImageLink(image.id, null);
              setOpen(false);
            }}
          />
        ) : null}
        <ToolButton type="submit" size="lg" label={uiText("Save link")} shortcut={hintKeyNames().enter} tipSide={side} disabled={bad || draft.trim() === ''} icon={<Check aria-hidden="true" />} />
        {bad ? (
          <p id={hintId} className="basis-full px-1 text-[12px] text-chrome-muted">
            {NOT_A_LINK_MESSAGE}
          </p>
        ) : null}
      </form>
    </ChromePopover>
  );
}

/**
 * A picture's alt text. What is typed is kept when the field closes (Enter,
 * a press outside); Escape leaves the alt text as it was.
 */
/** Opens the file picker for one file. */
function pickOneFile(accept: string, chosen: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.addEventListener(
    'change',
    () => {
      const file = input.files?.[0];
      if (file !== undefined) chosen(file);
    },
    { once: true },
  );
  input.click();
}

/** Whether a picture can be replaced by a file (a drawing is drawn, not chosen). */
function CropButton({ image, side, locked, layered }: SideProps & { image: ImageElement; locked: boolean; layered: boolean }) {
  const [ready, setReady] = useState(() => cropAvailable(image.id));
  useLayoutEffect(() => {
    const preview = cropPreview(image.id);
    const check = () => setReady(cropAvailable(image.id));
    check();
    preview?.addEventListener('load', check);
    preview?.addEventListener('error', check);
    return () => {
      preview?.removeEventListener('load', check);
      preview?.removeEventListener('error', check);
    };
  }, [image.id, image.src, image.video]);
  const why = locked ? LOCKED_MESSAGE : !ready ? MISSING_CROP_IMAGE : undefined;
  const tip = layered ? uiText('Crop') : image.video ? uiText('Crop (or double-click the video)') : uiText('Crop (or double-click the image)');
  return (
    <ToolButton
      label={uiText("Crop")}
      tip={why ?? tip}
      tipSide={side}
      icon={<Crop aria-hidden="true" />}
      disabled={why !== undefined}
      onClick={(event) => {
        if (!cropAvailable(image.id)) return refuse(MISSING_CROP_IMAGE);
        useSelection.getState().setCropping(image.id);
        if (event.detail === 0) requestAnimationFrame(() => void openCropFields(image.id));
      }}
    />
  );
}

function isReplaceable(image: ImageElement): boolean {
  return !isSvgBase64DataUrl(image.src);
}

/** Replaces the selected picture or video with a file; the button shows the picture. */
function ReplaceMediaButton({ image, side, why }: SideProps & { image: ImageElement; why: string | undefined }) {
  const video = image.video !== undefined;
  const label = REPLACE_MEDIA_MESSAGES.button(video);
  return (
    <ToolButton
      label={label}
      tip={why ?? label}
      tipSide={side}
      data-wb-replace=""
      icon={<img alt="" aria-hidden="true" src={image.src} draggable={false} className="size-5 shrink-0 rounded-[4px] border border-chrome-border object-cover" style={NONE_PAINT} />}
      disabled={why !== undefined}
      onClick={() => pickOneFile(video ? VIDEO_FILE_ACCEPT : 'image/*', (file) => void replaceImageFile(image.id, file))}
    />
  );
}

function AltTextButton({ image, side }: SideProps & { image: ImageElement }) {
  const open = useAltTextField((state) => state.id === image.id);
  // What was typed since the field opened; `null` shows the alt text as it is.
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const current = imageAltText(image);
  const id = image.id;
  useLayoutEffect(() => useAltTextField.getState().show(id), [id]);
  const close = (keep: boolean) => {
    useAltTextField.getState().close();
    if (keep && draft !== null) setImageAlt(id, draft);
    else if (!keep) announce(ALT_TEXT_MESSAGES.kept);
    setDraft(null);
  };
  return (
    <ChromePopover
      open={open}
      onOpenChange={(next, details) => {
        if (next) useAltTextField.getState().open(image.id);
        else close(details.reason !== 'escape-key');
      }}
      side={side}
      label={ALT_TEXT_MESSAGES.name}
      className="p-2"
      holdWhileTyped={false}
      initialFocus={() => {
        field.current?.select();
        return field.current;
      }}
      trigger={
        <ToolButton label={ALT_TEXT_MESSAGES.name} data-fold-keep="" tip={current !== '' ? ALT_TEXT_MESSAGES.edit : ALT_TEXT_MESSAGES.add} tipSide={side} icon={<Accessibility aria-hidden="true" />} />
      }
    >
      <label className="flex w-72 max-w-full flex-col gap-1.5 text-[13px] text-chrome-fg">
        {ALT_TEXT_MESSAGES.name}
        <textarea
          ref={field}
          rows={2}
          maxLength={MAX_ALT_CHARS}
          dir="auto"
          value={draft ?? current}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if (event.key === 'Enter' && !event.repeat) {
              event.preventDefault();
              close(true);
            }
          }}
          placeholder={ALT_TEXT_MESSAGES.hint}
          className="max-h-32 min-h-14 resize-none rounded-[8px] bg-chrome-field px-2 py-1.5 text-[14px] text-chrome-fg outline-none ring-1 ring-inset ring-chrome-line [field-sizing:content] placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-accent"
        />
      </label>
    </ChromePopover>
  );
}

/**
 * Align items (two or more): the six edges, in two rows, then the two
 * spreads for three or more. A refused trigger stays focusable
 * (`aria-disabled`), so closing the popover still hands focus back to it
 * and its tooltip can say why.
 */
function AlignItemsPopover({ side, refused, distributable }: SideProps & { refused: string | undefined; distributable: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <ChromePopover
      open={open}
      onOpenChange={(next) => setOpen(next && refused === undefined)}
      side={side}
      label={uiText("Align items")}
      className="p-1.5"
      trigger={
        <ToolButton
          label={uiText("Align items")}
          tip={refused === undefined ? uiText('Align items') : uiFormat`Align items. ${refused}`}
          tipSide={side}
          icon={
            <CaretFace>
              <AlignStartVertical aria-hidden="true" />
            </CaretFace>
          }
          aria-disabled={refused !== undefined || undefined}
          className="aria-disabled:opacity-40 wb-caret-button"
        />
      }
    >
      <div role="group" aria-label={uiText("Align items")} className="flex items-center gap-3">
        {ALIGN_EDGE_ROWS.map((row) => (
          <span key={row[0]!.edge} className="flex items-center gap-1">
            {row.map(({ edge, icon }) => (
              <ToolButton
                key={edge}
                size="lg"
                label={ALIGN_ACTION_LABELS[edge].name}
                tipSide={side}
                shortcut={shortcutLabel(ALIGN_SHORTCUT_LETTERS[edge], { alt: true })}
                icon={icon}
                onClick={() => {
                  setOpen(false);
                  alignSelectionTo(edge);
                }}
              />
            ))}
          </span>
        ))}
        {distributable ? (
          <span className="flex items-center gap-1">
            {DISTRIBUTE_AXES.map(({ axis, icon }) => (
              <ToolButton
                key={axis}
                size="lg"
                label={DISTRIBUTE_ACTION_LABELS[axis].name}
                tipSide={side}
                icon={icon}
                data-distribute={axis}
                onClick={() => {
                  setOpen(false);
                  distributeSelectionAlong(axis);
                }}
              />
            ))}
          </span>
        ) : null}
      </div>
    </ChromePopover>
  );
}

/* ------------------------------------------------------------------------ */
/* The bar                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * Joins non-empty groups of controls with dividers. The last group, when it
 * has controls, is the bar's tail (open link, Delete, More actions): when the
 * bar is too wide for the view, the other controls fold into "More tools"
 * and it stays.
 */
function withDividers(groups: readonly (readonly ReactNode[])[]): ReactNode[] {
  const kept = groups.map((group) => group.filter((control) => control !== null && control !== false && control !== undefined));
  const hasTail = (kept[kept.length - 1]?.length ?? 0) > 0;
  const shown = kept.filter((group) => group.length > 0);
  return shown.flatMap((group, index) => {
    // Keyed by the group's first control, so a group that comes or goes does not remount the others.
    const first = group[0];
    const name = isValidElement(first) && first.key !== null ? first.key : String(index);
    const tail = hasTail && index === shown.length - 1 && index > 0;
    return [
      ...(index > 0 ? [<FoldDivider key={`divider-${name}`} className="mx-0! h-3.5!" />] : []),
      <FoldGroup key={`group-${name}`} tail={tail} className="gap-0.5 pointer-coarse:gap-2">
        {group}
      </FoldGroup>,
    ];
  });
}

/** The floating bar of commands for the selection (see the module comment). Mount it once, beside the surface. */
export function SelectionBar(): ReactNode {
  const ids = useSelection((state) => state.ids);
  const editing = useSelection((state) => state.editing);
  const cropping = useSelection((state) => state.cropping);
  const marquee = useSelection((state) => state.marquee);
  const transform = useInteraction((state) => state.transform);
  const tool = useTool((state) => effectiveTool(state));
  const byId = useBoard((state) => state.byId);
  const elements = useBoard((state) => state.board.content.elements);
  const measures = useMeasures((state) => state.measures);
  const camera = useCamera((state) => state.camera);
  const viewWidth = useCamera((state) => state.width);
  const viewHeight = useCamera((state) => state.height);
  const menuOpen = useContextMenu((state) => state.open && state.fromBar);
  const coarse = useCoarsePointer();
  const touchMenu = useAnyCoarsePointer();
  const brief = useSelectionBrief(!coarse && editing === null);
  const pickedLayer = usePickedLayer();
  const pickedPart = usePickedScreenPart();
  const pinned = useBoard((state) => state.board.content.pinnedStyle);
  const pinnedStyle = pinned === false ? undefined : pinned;
  const picked = useTableLines((state) => state.picked);
  const commenting = useComments((state) => state.available) && canCommentHere();

  const selected = useMemo(() => ids.flatMap((id) => byId.get(id) ?? []), [ids, byId]);
  const idle = selected.length > 0 && cropping === null && marquee === null && transform === null;
  // Typing into a text that showed only its placeholder starts without the bar.
  const bare = useMemo(() => {
    if (editing?.kind !== 'element' || editing.formatted === true) return false;
    const element = useBoard.getState().byId.get(editing.id);
    return element !== undefined && showsTextPlaceholder(element);
  }, [editing]);
  // While text is typed in place, the bar becomes the typing bar (format controls).
  const typing =
    idle &&
    !bare &&
    editing !== null &&
    editing.kind !== 'arrow-label' &&
    selected.length === 1 &&
    selected[0]!.id === editing.id &&
    selectionChromeFor(selected[0]!.type, 'typing', { tool }).bar;
  const wanted = typing || (idle && editing === null && selected.every((element) => selectionChromeFor(element.type, 'selected', { tool }).bar));
  const model = useMemo(() => (wanted ? barModel(selected, elements, measures) : undefined), [wanted, selected, elements, measures]);
  // A viewer who cannot edit gets the bar only to play a video.
  const visible = model !== undefined && (model.editable || model.video !== undefined);
  const bounds = useMemo(
    () => (visible ? selectionBounds(selected, byId, measures, camera.zoom) : undefined),
    [visible, selected, byId, measures, camera.zoom],
  );

  const metrics = coarse ? SELECTION_BAR_METRICS.coarse : SELECTION_BAR_METRICS.fine;
  const barRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: metrics.height,
  });
  const shown = visible && bounds !== undefined;
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!shown || !bar) return;
    const measure = (): void => {
      const width = bar.offsetWidth;
      const height = bar.offsetHeight;
      setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [shown]);

  if (!shown || model === undefined || bounds === undefined) return null;

  const topLeft = boardToScreen(camera, { x: bounds.x, y: bounds.y });
  const onScreen: Box = { x: topLeft.x, y: topLeft.y, w: bounds.w * camera.zoom, h: bounds.h * camera.zoom };
  const [lone] = selected;
  const loneTable = selected.length === 1 && lone?.type === 'table' ? lone : undefined;
  const placement = placeSelectionBar(
    onScreen,
    size,
    { width: viewWidth, height: viewHeight },
    loneTable ? metrics.tableAir : metrics.air,
    loneTable ? tableBarRoom(coarse) : undefined,
  );
  const surface = surfaceRef.current?.getBoundingClientRect();
  const style: CSSProperties = {
    left: (surface?.left ?? 0) + placement.x,
    top: (surface?.top ?? 0) + placement.y,
    transform: 'translateX(-50%)',
    ...(size.width === 0 ? { visibility: 'hidden' } : {}),
  };
  const side: ChromeSide = placement.below ? 'bottom' : 'top';
  const cell = typing && editing?.kind === 'cell';
  /** Leaves the text being typed (it is kept) before a command that works on the item. */
  const leaveTyping = (): void => {
    if (typing) useSelection.getState().edit(null);
  };

  const videoControl = model.video !== undefined ? <VideoControls key="video" id={model.video} side={side} /> : null;
  const kindControl = model.kind && !cell ? <KindPicker key="kind" current={model.kind.current} side={side} /> : null;
  const routeControl = model.arrowRoute ? <ArrowRoutePicker key="route" current={model.arrowRoute.current} side={side} /> : null;
  const sizeControl = model.text ? <TextSizeMenu key="size" current={model.text.size} px={model.text.px} chip={model.text.chip} side={side} /> : null;
  const textColorControl = model.textColor ? <TextColorButton key="text-color" textColor={model.textColor} side={side} /> : null;
  const alignControl = model.text ? <TextAlignMenu key="align" current={model.text.align} side={side} /> : null;
  const fillControl = model.fill ? <FillButton key="fill" fill={model.fill} side={side} /> : null;
  const cellTable = cell && editing?.kind === 'cell' && selected[0]?.type === 'table' ? selected[0] : undefined;
  const cellColorControl =
    cellTable !== undefined && editing?.kind === 'cell' ? <CellColorButton key="cell-color" table={cellTable} row={editing.row} col={editing.col} side={side} /> : null;
  // Lines picked with the table's handles: the bar colors their cells, and its whole-table controls let them go.
  const tablePick = loneTable !== undefined && !cell && picked?.id === loneTable.id ? picked : undefined;
  const linesTint = loneTable !== undefined && tablePick !== undefined ? pickedLinesTint(loneTable, tablePick) : undefined;
  const linesFillControl =
    loneTable !== undefined && tablePick !== undefined && linesTint !== undefined ? <PickedLinesFillButton key="fill" table={loneTable} picked={tablePick} tint={linesTint} side={side} /> : null;
  const wide = (control: ReactNode, on: boolean): ReactNode =>
    loneTable === undefined || !isValidElement(control) ? (
      control
    ) : (
      <span key={control.key} className="contents" {...{ [TABLE_WIDE_ATTRIBUTE]: on ? '' : undefined }}>
        {control}
      </span>
    );
  const strokeControl = model.stroke ? (
    model.stroke.kind === 'ink' ? (
      <InkButton key="stroke" stroke={model.stroke} side={side} />
    ) : (
      <LineStylePopover key="stroke" stroke={model.stroke} thickness={model.stroke.kind === 'line' ? model.thickness : undefined} side={side} />
    )
  ) : null;
  const lineColorControl = model.stroke?.kind === 'line' ? <LineColorButton key="line-color" stroke={model.stroke} side={side} /> : null;
  const thicknessControl = model.stroke?.kind === 'ink' && model.thickness !== undefined ? <ThicknessButton key="thickness" thickness={model.thickness} side={side} /> : null;
  const lockControl = typing ? null : (
    <ToolButton
      key="lock"
      label={uiText("Lock")}
      tip={model.allLocked ? uiText('Unlock') : uiText('Lock')}
      tipSide={side}
      shortcut={shortcutLabel('L', { mod: true, shift: true })}
      pressed={model.allLocked}
      icon={<SelectionIcon name="lock" />}
      onClick={() => toggleLockSelection()}
    />
  );
  const [onlySelected] = selected;
  const sectionLinkControl =
    selected.length === 1 && onlySelected?.type === 'container' ? (
      <ToolButton
        key="section-link"
        label={COPY_LINK_LABELS.section}
        data-testid="wb-copy-link"
        tipSide={side}
        shortcut={shortcutLabel('L', { mod: true, alt: true })}
        icon={<SelectionIcon name="link" />}
        onClick={() => void copyElementLink(onlySelected.id)}
      />
    ) : null;
  const [link] = model.links;
  // Only a touch screen gets More actions; elsewhere the same menu opens with a right-click, ⇧F10 or the menu key.
  const moreButton = touchMenu ? (
    <ToolButton
      key="more"
      label={uiText("More actions")}
      tipSide={side}
      data-fold-more=""
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      icon={<Ellipsis aria-hidden="true" />}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        leaveTyping();
        useContextMenu.getState().show({ at: { x: rect.left, y: rect.bottom + 6 }, kind: 'items', keyboard: event.detail === 0, fromBar: true });
      }}
    />
  ) : null;
  // Not while typing: the comment would be on the item, away from the words.
  const commentButton =
    commenting && !typing ? (
      <ToolButton
        key="comment"
        label={uiText("Comment")}
        tip={uiText("Comment on this element")}
        tipSide={side}
        data-testid="wb-bar-comment"
        icon={<SelectionIcon name="comment" />}
        onClick={() => {
          const [first] = selected;
          if (first !== undefined) commentOnItem(first, selected.length > 1 ? new Set(selected.map((element) => element.id)) : undefined);
        }}
      />
    ) : null;
  const actions = [
    model.links.length === 1 && link !== undefined ? (
      <ToolButton
        key="open-link"
        label={linkAction(link).label}
        tip={`${linkAction(link).label}: ${linkAction(link).description}`}
        tipSide={side}
        icon={linkAction(link).inBoard ? <LocateFixed aria-hidden="true" /> : <ArrowUpRight aria-hidden="true" />}
        onClick={() => {
          leaveTyping();
          openLink(link);
        }}
      />
    ) : null,
    commentButton,
    coarse && !model.allLocked ? (
      <ToolButton
        key="delete"
        label={uiText("Delete")}
        tipSide={side}
        icon={<Trash2 aria-hidden="true" />}
        onClick={() => {
          leaveTyping();
          deletePickedLinesOrSelection();
        }}
      />
    ) : null,
    moreButton,
  ];

  let content: ReactNode;
  if (!model.editable) {
    content = videoControl;
  } else if (pickedLayer !== undefined) {
    content = withDividers([[<LayerToolbar key="layer" picked={pickedLayer} side={side} />, coarse ? null : <DrawOnDrawingButton key="draw" image={pickedLayer.drawing.element} layer={pickedLayer.layer.id} side={side} />], [commentButton, moreButton]]);
  } else if (pickedPart !== undefined) {
    content = withDividers([[<ScreenPartToolbar key="part" picked={pickedPart} side={side} />], [moreButton]]);
  } else if (typing || model.textItem !== undefined) {
    // The text bar: the format controls work on the typed selection, or on all of the item's text.
    content = (
      <FormatBar side={side} cell={cell} {...(typing ? {} : { whole: model.textItem })}>
        {({ marks, list, link }) =>
          withDividers([
            [kindControl, sizeControl, ...marks, textColorControl, fillControl, cellColorControl, lineColorControl, strokeControl, thicknessControl],
            [list, alignControl, link, lockControl],
            actions,
          ])
        }
      </FormatBar>
    );
  } else {
    const layered = model.image ? layeredDrawing(model.image) : undefined;
    const screen = model.image ? screenScene(model.image) : undefined;
    const styleControl = model.drawings ? <StyleMenuButton key="style" drawings={model.drawings.list} value={model.drawings.style} pinned={pinnedStyle} side={side} /> : null;
    const imageControls = model.image
      ? [
          coarse ? null : <DrawOnDrawingButton key="draw" image={model.image} side={side} />,
          layered !== undefined ? <LayersMenuButton key="layers" drawing={layered} side={side} why={model.allLocked ? LOCKED_MESSAGE : undefined} /> : null,
          screen !== undefined ? <ScreenLayersMenuButton key="screen-layers" scene={screen} side={side} why={model.allLocked ? LOCKED_MESSAGE : undefined} /> : null,
          model.image.sketch === undefined ? (
            <CropButton key="crop" image={model.image} side={side} locked={model.allLocked} layered={layered !== undefined} />
          ) : null,
          isReplaceable(model.image) ? <ReplaceMediaButton key="replace" image={model.image} side={side} why={model.allLocked ? LOCKED_MESSAGE : undefined} /> : null,
          model.image.video === undefined && model.image.sketch === undefined ? <PictureLinkButton key="picture-link" image={model.image} side={side} /> : null,
          model.allLocked ? null : <AltTextButton key="alt-text" image={model.image} side={side} />,
        ]
      : [];
    const markButtons = viewWidth >= SEVERAL_MARKS_MIN_WIDTH && !model.allLocked ? severalMarkButtons(selected, side, picked) : [];
    content = withDividers([
      [videoControl],
      [
        kindControl,
        routeControl,
        wide(sizeControl, tablePick !== undefined),
        ...markButtons,
        wide(textColorControl, tablePick !== undefined),
        linesFillControl ?? fillControl,
        lineColorControl,
        model.arrowEnds ? <ArrowEndPicker key="start" end="start" current={model.arrowEnds.start} side={side} /> : null,
        strokeControl,
        thicknessControl,
        model.arrowEnds ? <ArrowEndPicker key="end" end="end" current={model.arrowEnds.end} side={side} /> : null,
        styleControl,
      ],
      [
        ...imageControls,
        wide(alignControl, tablePick?.axis === 'rows'),
        model.alignable ? <AlignItemsPopover key="align-items" side={side} refused={model.allLocked ? LOCKED_MESSAGE : undefined} distributable={model.distributable} /> : null,
        sectionLinkControl,
        brief ? <ConvertSelection key="turn-into" brief={brief} side={side} /> : null,
        selected.length === 1 && onlySelected?.type === 'link' ? <ArtifactCardControls key={onlySelected.id + onlySelected.href} link={onlySelected} side={side} /> : null,
        lockControl,
      ],
      actions,
    ]);
  }

  return (
    <TipGroup>
      <FoldToolbar moreLabel={uiText("More tools")}
        ref={barRef}
        aria-label={uiText("Selection actions")}
        data-wb-chrome=""
        data-wb-bar="selection"
        data-wb-region="selection"
        {...(typing ? { 'data-wb-format-bar': '' } : {})}
        className="wb-selection-bar fixed z-[30]"
        rowClassName="pointer-coarse:gap-2 pointer-coarse:p-1.5"
        style={style}
        fold
        foldKey={ids.join()}
        placed={placement.below ? 'below' : 'above'}
        limit={viewWidth - 16}
      >
        {content}
      </FoldToolbar>
    </TipGroup>
  );
}
