import { Avatar } from '../kit/avatar.tsx';
import { Icon } from '../kit/icon.tsx';
import type { ReactNode } from 'react';
import * as React from 'react';
import { watchChipWordsRoom } from '../view/accessible-grid-rows.ts';
import type { Mark } from '@openartifactsai/sheets-core';
import type { WholeCellFormat } from '../model/cell-format.ts';
import type { FontToMeasure } from '../state/controller.ts';
import type { CellDensity } from './cell-metrics-values.ts';
import type { TextInsets, TextOverflow } from './cell-metrics.ts';
import type { ChipPerson } from './cards-place.ts';
import type { DrawnCell, OptionChip } from './grid-drawing.tsx';
import type { PaneRect } from './geometry.ts';
import type { DrawnBox } from './view-boxes.ts';
import type { TableOutline } from '../tables/table-outlines.ts';
import { fontPointsToPixels, firstLineHeight, firstLineLeading, nextLineHeight } from './cell-metrics-values.ts';
import { githubLinkFace } from '../links/cell-links-view.tsx';
import { urlForDisplay } from '../links/url-display.ts';
import { personChipsFittingLines, hasRoomForPersonChipLines } from '../chips/person-chip-lines.ts';
import { PERSON_AVATAR_LOOK } from '../chips/person-avatar-look.ts';
import { IS_APPLE_WEBKIT_DESKTOP, IS_FIREFOX_CSS, IS_APPLE_SYSTEM_FONT } from '../editor/text-looks.ts';
import { wrappingOfWrapText } from './text-overflow.ts';
import { personChipLinesInRowHeight, personChipsWidth, PERSON_CHIP_GAP, PERSON_CHIP_END_PADDING, dropdownChipExtraWidth, type ChipsOf } from './chip-metrics.ts';
import { morePeopleCountText } from '../i18n/chip-labels.ts';
import { MENU_CARETS } from '../ui/menu-trigger.tsx';
import { chipBeyondLine, cellMarkSpacing, CELL_TEXT_PADDING_X } from './cell-metrics.ts';
import { DEFAULT_CELL_FORMAT } from '../model/cell-format.ts';
import { IS_IOS_BROWSER, IS_MAC_SAFARI } from './cell-drawing-values.ts';
import { IS_APPLE_PLATFORM } from '../ui/dom-events.ts';
import { toSheetPixels } from '../view/device-pixels.ts';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { useInvisibleGridText } from './cell-drawing-values.ts';
/** A color as it shows on a light page and on a dark one. */
export interface PaintPair {
  onLight: string;
  onDark: string;
}
/** The fill and text colors of a chip or a cell, or null where the page's own show. */
export interface ChipPaints {
  fill: PaintPair | null;
  text: PaintPair | null;
}
/** A style that also sets CSS custom properties. */
export type StyleWithVariables = React.CSSProperties & { [variable: `--${string}`]: string | number | undefined };
/** The font of a cell's format. */
export type CellFont = WholeCellFormat['font'];
/** Measures how wide a text is drawn in a font, in pixels. */
export type MeasureTextWidth = (text: string, font: FontToMeasure) => number;
/** The style a cell's font is drawn in. */
export interface CellFontStyle {
  fontFamily: string | undefined;
  fontSize: number;
  lineHeight: string;
  fontWeight: 700 | undefined;
  fontStyle: 'italic' | undefined;
  textDecorationLine: string | undefined;
  textDecorationStyle: 'double' | undefined;
}
/** The name of a tint a cell's text can be drawn in. */
export type TextTintName = keyof typeof TEXT_TINT_COLORS;
/** Which blank cells are given words for a screen reader: none, all, or those where a press does something. */
export type BlankCellWords = 'none' | 'all' | 'allAndText' | 'allByName' | 'whereAPressActs' | 'whereAPressActsByCss';
/** Of a drawn cell, what tells where its text fades. */
export type CellTextToFade = Pick<
  DrawnCell,
  | 'textWidth'
  | 'textCutByViewAt'
  | 'textLeft'
  | 'left'
  | 'width'
  | 'hasLineAtRight'
  | 'indentToCenter'
  | 'takenAtRight'
  | 'linkDrawnAs'
  | 'alignment'
  | 'isCutAtEndOnly'
>;
interface TextWidthProviderProps {
  within: React.RefObject<Element | null>;
  children: ReactNode;
}
interface CellChipProps {
  optionPaints: ChipPaints | null;
  hasBox?: boolean;
  fillsCell?: boolean;
  isBlank?: boolean;
  /** What the cell's chips are of, when it holds a row of them. */
  shows?: ChipsOf;
  inCell?: 'last';
  startsCell?: boolean;
  isBold?: boolean;
  before?: ReactNode;
  after?: ReactNode;
  /** The words are too wide for the chip and fade where they are cut. */
  fadesWhereCut?: boolean;
  textProps?: React.HTMLAttributes<HTMLSpanElement>;
  children?: ReactNode;
}
interface LinkAddressOrGithubChipProps {
  url: string;
  isTypedWithWww: boolean;
  font: CellFont;
  /** How wide the cell's line is, for the chip's words to fade when they do not fit. */
  widthOfLine: number;
}
/** A chip of a person or of a dropdown's option: its name, its paints, and what goes before the name (a person's avatar). */
export interface ChipItem {
  name: string;
  optionPaints: ChipPaints | null;
  face: ReactNode;
}
/** A chip after the first one, keyed by its person or option. */
export interface KeyedChipItem extends ChipItem {
  key: string;
}
interface CellChipFittedProps extends Omit<CellChipProps, 'fillsCell' | 'isBold' | 'fadesWhereCut'> {
  text: string;
  font: CellFont;
  widthOfLine: number;
}
interface PersonAvatarProps {
  name: string;
  avatarUrl: string | null;
}
interface PeopleChipsProps {
  chipsOf: ChipsOf;
  first: ChipItem;
  firstName: ReactNode;
  textDecorationLine: string | undefined;
  takenAtRight: number;
  others: readonly KeyedChipItem[];
  cellWidth: number;
  lineCount: number;
  font: CellFont;
  opensList: boolean;
}
/** Of a drawn cell, what tells how many lines its people's chips may take. */
export type CellOfPersonChipLines = Pick<DrawnCell, 'format' | 'width' | 'height' | 'mergedFromRowNumber' | 'takenAtRight' | 'isHeadingOfTable'>;
interface LinesBesideTextProps {
  from: 'left' | 'right';
  outsideTextBox: number;
  lines: number[];
}
interface TextThatRunsOnProps {
  cell: Pick<DrawnCell, 'textWidth' | 'alignment' | 'indentToCenter' | 'linesInTextBox'>;
  left: number;
  hasTextPaint: boolean;
  letsPointerThroughWords?: boolean;
  isHiddenFromScreenReaders?: boolean;
  style: StyleWithVariables;
  children: ReactNode;
}
interface WordsForScreenReaderProps {
  words: string;
  isOnTop?: boolean;
  /** Where the words start inside the cell, when part of it is covered by frozen lines. */
  from?: Pick<PaneRect, 'left' | 'top'> | null;
  describedBy?: string;
  /** The part of the cell the words keep to, clear of what floats over the grid. */
  within?: PaneRect;
}
/** Which corners of a lit box are rounded to match the table under them. */
export interface RoundedCorners {
  topLeft: boolean;
  topRight: boolean;
  bottomRight: boolean;
  bottomLeft: boolean;
}
/** The paths that light a group of cells: the wash over them and the outline around them. */
export interface SpotlightPaths {
  wash: string;
  outline: string;
}
/** The lit cells that show in one pane of the grid. */
export interface SpotlightsInPane extends SpotlightPaths {
  showsIn: PaneRect;
}
/** A table's outline lit along with the cells, clipped to where the table shows. */
export interface TableSpotlight {
  tableKey: string;
  box: PaneRect;
}
interface CellEdges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export function preloadMonoFont(element: Element) {
  let ownerDocument = element.ownerDocument;
  let monoFont = ownerDocument.defaultView?.getComputedStyle(element).getPropertyValue(MONO_FONT_VAR);
  if (monoFont !== undefined && monoFont !== '') ownerDocument.fonts.load(`1em ${monoFont}`).catch(() => {});
}
export function createTextWidthMeasurer(ownerDocument: Document): MeasureTextWidth | null {
  let canvasContext = ownerDocument.createElement('canvas').getContext('2d');
  let bodyStyle = ownerDocument.defaultView?.getComputedStyle(ownerDocument.body);
  if (canvasContext === null || bodyStyle === undefined) return null;
  let fontFamily = bodyStyle.fontFamily;
  let displayFontFamily = bodyStyle.getPropertyValue(DISPLAY_FONT_VAR);
  let widths = new Map<string, number>();
  return (text, font) => {
    let family = usesDisplayFont(font.size) ? displayFontFamily : fontFamily;
    let fontShorthand = `${font.italic ? 'italic ' : ''}${font.bold ? '700 ' : ''}${String(fontPointsToPixels(font.size))}px ${family}`;
    let cacheKey = `${fontShorthand}
${text}`;
    let cached = widths.get(cacheKey);
    if (cached !== undefined) return cached;
    canvasContext.font = fontShorthand;
    let width = toSheetPixels(canvasContext.measureText(text).width);
    if (widths.size >= TEXT_WIDTH_CACHE_LIMIT) widths.clear();
    widths.set(cacheKey, width);
    return width;
  };
}
export function TextWidthProvider({ within, children }: TextWidthProviderProps) {
  let [measureText, setMeasureText] = React.useState<MeasureTextWidth>(() => estimateCellTextWidth);
  React.useEffect(() => {
    let ownerDocument = within.current?.ownerDocument;
    let view = ownerDocument?.defaultView ?? null;
    if (ownerDocument === undefined || view === null) return;
    let updateMeasurer = () => setMeasureText(() => createTextWidthMeasurer(ownerDocument) ?? estimateCellTextWidth);
    updateMeasurer();
    ownerDocument.fonts.addEventListener('loadingdone', updateMeasurer);
    let fontObserver = new view.MutationObserver(updateMeasurer);
    fontObserver.observe(ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ['data-font'],
    });
    return () => {
      ownerDocument.fonts.removeEventListener('loadingdone', updateMeasurer);
      fontObserver.disconnect();
    };
  }, [within]);
  return <TextWidthContext value={measureText}>{children}</TextWidthContext>;
}
export function cellFontStyle({ bold, italic, underline, strikethrough, size }: CellFont): CellFontStyle {
  let decorations = [underline !== 'none' && 'underline', strikethrough && 'line-through'].filter(
    (decoration) => decoration !== false,
  );
  return {
    fontFamily: displayFontFamilyFor(size),
    fontSize: fontPointsToPixels(size),
    lineHeight: `${firstLineHeight(size)}px`,
    fontWeight: bold ? 700 : undefined,
    fontStyle: italic ? 'italic' : undefined,
    textDecorationLine: decorations.length === 0 ? undefined : decorations.join(' '),
    textDecorationStyle: underline === 'double' ? 'double' : undefined,
  };
}
export function textMarksStyle(marks: readonly Mark[]): Pick<CellFontStyle, 'fontWeight' | 'fontStyle' | 'textDecorationLine'> {
  let decorations = [marks.includes('underline') && 'underline', marks.includes('strikethrough') && 'line-through'].filter(
    (decoration) => decoration !== false,
  );
  return {
    fontWeight: marks.includes('bold') ? 700 : undefined,
    fontStyle: marks.includes('italic') ? 'italic' : undefined,
    textDecorationLine: decorations.length === 0 ? undefined : decorations.join(' '),
  };
}
export function wrappedTextLineStyle(size: number) {
  let marginBlock = firstLineLeading(size);
  return marginBlock === 0
    ? undefined
    : {
        lineHeight: `${nextLineHeight(size)}px`,
        marginBlock: toSheetPixels(marginBlock),
      };
}
export function CellChip({
  optionPaints,
  hasBox = true,
  fillsCell = false,
  isBlank = false,
  shows,
  inCell,
  startsCell = false,
  isBold = false,
  before,
  after,
  fadesWhereCut = false,
  textProps,
  children,
}: CellChipProps) {
  return <span className={optionPaints !== null && !isBold ? 'sheet-chip font-medium' : 'sheet-chip'} data-has-box={hasBox || undefined} data-fills-cell={fillsCell || undefined} data-is-blank={isBlank || undefined} data-shows={shows} data-in-cell={inCell} data-starts-cell={startsCell || undefined} data-ends-in-mark={((inCell === 'last' || startsCell) && ChipMark(after) !== null) || undefined} data-is-option={optionPaints !== null || undefined} {...(optionPaints === null ? {} : paintDataAttributes(optionPaints))} style={optionPaints === null
        ? undefined
        : {
            ...fillPaintStyle(optionPaints.fill),
            ...textPaintStyle(optionPaints.text),
          }}>{ChipMark(before)}{children !== false &&
        (<span className="sheet-chip-text" data-fades={fadesWhereCut || undefined} ref={fadesWhereCut ? watchChipWordsRoom : undefined} {...textProps}>{fadesWhereCut
            ? <span className="sheet-text-that-fades">{children}</span>
            : children}</span>)}{ChipMark(after)}</span>;
}
export function LinkAddressOrGithubChip(props: LinkAddressOrGithubChipProps) {
  let { url, isTypedWithWww, font, widthOfLine } = props;
  let isTooWide = useIsTextTooWideForChip();
  let githubFace = githubLinkFace(url);
  let roomForWords = widthOfLine - CELL_TEXT_PADDING_X - personChipsWidth('people', 1, false, font.size);
  return githubFace === null
    ? <span className="sheet-link-words sheet-link-address">{urlForDisplay(url, isTypedWithWww)}</span>
    : <CellChip optionPaints={null} inCell="last" startsCell before={<Icon name={githubFace.icon} size="xs" alt={githubFace.iconInWords} />} fadesWhereCut={isTooWide(githubFace.words, font, roomForWords)}>{githubFace.words}</CellChip>;
}
/** The chips of a cell's people or of its dropdown's options: as many as fit on its lines, then a count of the rest. */
export function PeopleChips({
  chipsOf,
  first,
  firstName,
  textDecorationLine,
  others,
  cellWidth,
  takenAtRight,
  lineCount,
  font,
  opensList,
}: PeopleChipsProps) {
  let textWidth = useTextWidth();
  let isTooWide = useIsTextTooWideForChip();
  let boldFont = {
    ...font,
    bold: true,
  };
  let fontOfNames = chipsOf === 'people' ? font : boldFont;
  let widthOfCount = (count: number) => textWidth(morePeopleCountText(count), boldFont);
  let shownCount =
    others.length === 0
      ? 1
      : personChipsFittingLines({
          chipsOf,
          cellWidth,
          nameWidths: [first, ...others].map(({ name }) => textWidth(name, fontOfNames)),
          widthOfCount,
          fontSizeInPoints: font.size,
          opensList,
          lineCount,
        });
  let foldedCount = others.length + 1 - shownCount;
  let chipWidthBesideName = (withCaret: boolean) => personChipsWidth(chipsOf, 1, withCaret, font.size);
  let roomInCell = cellWidth - takenAtRight - CELL_TEXT_PADDING_X;
  let widthOfCountChip = foldedCount > 0 ? PERSON_CHIP_GAP + 2 * PERSON_CHIP_END_PADDING + widthOfCount(foldedCount) : 0;
  let widthOfOthers = others
    .slice(0, shownCount - 1)
    .map(({ name }) => PERSON_CHIP_GAP + chipWidthBesideName(false) + textWidth(name, boldFont))
    .reduce((total, width) => total + width, widthOfCountChip);
  let roomForName = (withCaret: boolean) => roomInCell - chipWidthBesideName(withCaret) - widthOfCountChip;
  let roomForFirstName = lineCount === 1 ? roomInCell - chipWidthBesideName(opensList) - widthOfOthers : roomForName(opensList);
  return <><CellChip optionPaints={first.optionPaints} shows={chipsOf} isBold={font.bold} {...lastChipProps(others.length === 0)} startsCell before={first.face} after={opensList && MENU_CARETS.chipInCell} fadesWhereCut={isTooWide(first.name, font, roomForFirstName)}>{firstName}</CellChip>{others.slice(0, shownCount - 1).map(({ key, name, optionPaints, face }, index) =>
        (<CellChip key={key} optionPaints={optionPaints} shows={chipsOf} isBold={font.bold} {...lastChipProps(foldedCount === 0 && index === shownCount - 2)} before={face} fadesWhereCut={isTooWide(name, font, roomForName(false))}>{textDecorationLine === undefined
                ? name
                : (<span style={{
                      textDecorationLine,
                    }}>{name}</span>)}</CellChip>),
      )}{foldedCount > 0 &&
        <CellChip optionPaints={NO_OPTION_PAINTS} inCell="last" isBold={font.bold}>{morePeopleCountText(foldedCount)}</CellChip>}</>;
}
export function personChipLinesOfCell(cell: CellOfPersonChipLines, padding: Pick<TextInsets, 'over' | 'under'>): number {
  return wrappingOfWrapText(cell.format.alignment.wrap) !== 'clip' &&
    hasRoomForPersonChipLines(cell.width, cell.format.font.size) &&
    cell.mergedFromRowNumber === null &&
    cell.takenAtRight === 0 &&
    !cell.isHeadingOfTable
    ? personChipLinesInRowHeight(cell.height, cell.format.font.size, padding)
    : 1;
}
export function LinesBesideText(props: LinesBesideTextProps) {
  let { from, outsideTextBox, lines } = props;
  return <span className="sheet-lines-beside-text" style={{
      [from === 'left' ? 'marginLeft' : 'marginRight']: outsideTextBox === 0 ? undefined : -outsideTextBox,
    }}>{lines.map(
      (line) =>
        (<span key={line} style={{
              [from]: line,
            }} />),
    )}</span>;
}
export function textFadeStyle(cell: CellTextToFade, textBox: TextInsets): StyleWithVariables {
  let { textWidth, textCutByViewAt } = cell;
  let drawnWidth = cell.textLeft !== cell.left || textWidth !== cell.width || cell.hasLineAtRight ? textWidth - 1 : textWidth;
  let centerShift = (textBox.left + textWidth - textBox.right + cell.indentToCenter) / 2;
  let widthBeforeTaken = textWidth - (cell.takenAtRight > 0 ? 1 + cell.takenAtRight : textBox.right);
  let [cutFrom, cutTo] = fadesFromRightButton(cell)
    ? [`calc(100% - ${widthBeforeTaken - textBox.left}px - ${INK_PAST_WORDS})`, '100%']
    : cell.takenAtRight > 0 || cell.linkDrawnAs !== null
      ? ['0px', `calc(${widthBeforeTaken - textBox.left}px + ${INK_PAST_WORDS})`]
      : cell.alignment === 'left' || cell.isCutAtEndOnly
        ? ['0px', `calc(${drawnWidth - textBox.left}px + ${INK_PAST_WORDS})`]
        : cell.alignment === 'right'
          ? [`calc(100% - ${textWidth - textBox.right}px - ${INK_PAST_WORDS})`, '100%']
          : [`calc(50% - ${centerShift}px)`, `calc(50% + ${drawnWidth - centerShift}px)`];
  if (textCutByViewAt === null)
    return {
      '--sheet-text-cut-from': cutFrom,
      '--sheet-text-cut-to': cutTo,
    };
  let cutByView =
    cell.alignment === 'center' && cell.linkDrawnAs === null
      ? `calc(50% + ${textCutByViewAt - centerShift}px)`
      : `calc(${textCutByViewAt - textBox.left}px + ${INK_PAST_WORDS})`;
  return {
    '--sheet-text-cut-from': cutFrom,
    '--sheet-text-cut-to': `min(${cutTo}, ${cutByView})`,
  };
}
export function TextThatRunsOn(props: TextThatRunsOnProps) {
  let { textWidth, alignment, indentToCenter, linesInTextBox } = props.cell;
  let lastPixel = textWidth - 1;
  let isLineAtLeft = (line: number) =>
    alignment === 'right' || (alignment === 'center' && line < (lastPixel + indentToCenter) / 2);
  let outsideAtLeft = Math.max(0, -indentToCenter);
  let outsideAtRight = Math.max(0, indentToCenter);
  return <div className="sheet-text-that-runs-on" aria-hidden={props.isHiddenFromScreenReaders || undefined} data-has-text-paint={props.hasTextPaint || undefined} data-lets-pointer-through-words={props.letsPointerThroughWords || undefined} style={{
      left: props.left,
      width: textWidth,
      ...props.style,
    }}>{alignment !== 'left' &&
        <LinesBesideText from="left" outsideTextBox={outsideAtLeft} lines={linesInTextBox.filter(isLineAtLeft).map((line) => line + outsideAtLeft)} />}{props.children}{alignment !== 'right' &&
        (<LinesBesideText from="right" outsideTextBox={outsideAtRight} lines={linesInTextBox
            .filter((line) => !isLineAtLeft(line))
            .map((line) => lastPixel + outsideAtRight - (line + 1))} />)}</div>;
}
/** Paths that wash over and outline a set of cell boxes as one shape, rounding the corners that lie on a table's. */
export function unionOfCellRectangles(boxes: readonly PaneRect[], cornersOf: (box: PaneRect) => RoundedCorners): SpotlightPaths {
  let edges: CellEdges[] = boxes.map(({ left, top, width, height }) => ({
    left: roundedCellCoordinate(left),
    top: roundedCellCoordinate(top),
    right: roundedCellCoordinate(left + width),
    bottom: roundedCellCoordinate(top + height),
  }));
  let xs = sortedDistinctCoordinates(edges.flatMap(({ left, right }) => [left, right]));
  let ys = sortedDistinctCoordinates(edges.flatMap(({ top, bottom }) => [top, bottom]));
  if (xs.length * ys.length > MAX_SPOTLIGHT_GRID_PLACES) {
    let apart = boxes.map((box) => unionOfCellRectangles([box], cornersOf));
    return {
      wash: apart.map(({ wash }) => wash).join(''),
      outline: apart.map(({ outline }) => outline).join(''),
    };
  }
  let stride = xs.length + 1;
  let places = new Set<number>();
  for (let { left, top, right, bottom } of edges)
    for (let x = xs.indexOf(left); (xs[x] ?? Infinity) < right; x += 1)
      for (let y = ys.indexOf(top); (ys[y] ?? Infinity) < bottom; y += 1) places.add(y * stride + x + 1);
  let [washes, outlines]: [string[], string[]] = [[], []];
  for (let place of places) {
    let [x, y] = [(place % stride) - 1, Math.floor(place / stride)];
    let [left = 0, top = 0, right = 0, bottom = 0] = [xs[x], ys[y], xs[x + 1], ys[y + 1]];
    let open = {
      left: !places.has(place - 1),
      right: !places.has(place + 1),
      top: !places.has(place - stride),
      bottom: !places.has(place + stride),
    };
    let [innerLeft, innerTop] = [open.left && left < 1 ? left + 1 : left, open.top && top < 1 ? top + 1 : top];
    let [innerRight, innerBottom] = [open.right ? right - 1 : right, open.bottom ? bottom - 1 : bottom];
    let corners = cornersOf({ left, top, width: right - left, height: bottom - top });
    let radiusAt = (corner: keyof RoundedCorners, isOpen: boolean) => (isOpen && corners[corner] ? 2 : 0);
    let topLeft = radiusAt('topLeft', open.top && open.left);
    let topRight = radiusAt('topRight', open.top && open.right);
    let bottomRight = radiusAt('bottomRight', open.bottom && open.right);
    let bottomLeft = radiusAt('bottomLeft', open.bottom && open.left);
    let sides: [boolean, string, string, string][] = [
      [open.top, `M${innerLeft + topLeft} ${innerTop}`, `H${innerRight - topRight}`, roundedCornerArc(topRight, innerRight, innerTop + topRight)],
      [open.right, `M${innerRight} ${innerTop + topRight}`, `V${innerBottom - bottomRight}`, roundedCornerArc(bottomRight, innerRight - bottomRight, innerBottom)],
      [open.bottom, `M${innerRight - bottomRight} ${innerBottom}`, `H${innerLeft + bottomLeft}`, roundedCornerArc(bottomLeft, innerLeft, innerBottom - bottomLeft)],
      [open.left, `M${innerLeft} ${innerBottom - bottomLeft}`, `V${innerTop + topLeft}`, roundedCornerArc(topLeft, innerLeft + topLeft, innerTop)],
    ];
    washes.push(`${sides[0][1]}${sides.map(([, , line, arc]) => line + arc).join('')}Z`);
    outlines.push(...sides.flatMap(([isOpen, move, line, arc]) => (isOpen ? [move + line + arc] : [])));
    if (open.bottom && places.has(place - 1) && places.has(place + stride - 1))
      outlines.push(`M${left} ${innerBottom}H${left - 1}V${bottom}`);
  }
  return { wash: washes.join(''), outline: outlines.join('') };
}
/** Lit boxes grouped by the pane they show in, each group drawn as one shape. */
export function groupSpotlightsByViewport(
  boxes: readonly DrawnBox[],
  cornersOf: (box: PaneRect) => RoundedCorners,
): SpotlightsInPane[] {
  let byPane = new Map<string, DrawnBox[]>();
  for (let box of boxes) {
    let { left, top, width, height } = box.showsIn;
    let paneKey = [left, top, width, height].join(' ');
    byPane.set(paneKey, [...(byPane.get(paneKey) ?? []), box]);
  }
  return Array.from(byPane.values(), (inPane) => {
    let { left = 0, top = 0, width = 0, height = 0 } = inPane[0]?.showsIn ?? {};
    return {
      showsIn: { left: left - 1, top: top - 1, width: width + 1, height: height + 1 },
      ...unionOfCellRectangles(inPane, cornersOf),
    };
  });
}

/** Tells whether words set bold in a chip are too wide for the room given. */
export function useIsTextTooWideForChip(): (text: string, font: CellFont, room: number) => boolean {
  let textWidth = useTextWidth();
  return (text, font, room) =>
    textWidth(text, {
      ...font,
      bold: true,
    }) *
      CHIP_TEXT_WIDTH_ALLOWANCE >
    room;
}

/** A chip that fills its cell, its words fading where an option's name is too wide for the cell. */
export function CellChipFitted({ text, font, widthOfLine, ...chipProps }: CellChipFittedProps) {
  let isTooWide = useIsTextTooWideForChip(),
    isOption = chipProps.optionPaints !== null,
    extraWidth = dropdownChipExtraWidth(isOption, ChipMark(chipProps.after) !== null);
  return <CellChip {...chipProps} fillsCell isBold={font.bold} fadesWhereCut={isOption && isTooWide(text, font, widthOfLine - CELL_TEXT_PADDING_X - extraWidth)} />;
}
export const FALLBACK_CHAR_WIDTH_EM = 0.55;
export const estimateCellTextWidth = (text: string, font: FontToMeasure): number =>
  text.length * FALLBACK_CHAR_WIDTH_EM * fontPointsToPixels(font.size);
export const DISPLAY_FONT_VAR = '--ui-font-sans-display';
export const DISPLAY_FONT_MIN_PX = 16;
export const usesDisplayFont = (size: number): boolean => fontPointsToPixels(size) > DISPLAY_FONT_MIN_PX;
export const MONO_FONT_VAR = '--ui-font-mono';
export const MONO_FONT_FAMILY = `var(${MONO_FONT_VAR})`;
export const displayFontFamilyFor = (size: number): string | undefined => (usesDisplayFont(size) ? `var(${DISPLAY_FONT_VAR})` : undefined);
export const TEXT_WIDTH_CACHE_LIMIT = 2000;
export const TextWidthContext = React.createContext<MeasureTextWidth>(estimateCellTextWidth);
export const useTextWidth = () => React.useContext(TextWidthContext);
export const MAX_SPOTLIGHT_GRID_PLACES = 10000;
export const roundedCellCoordinate = (coordinate: number): number => Math.round(coordinate * 64) / 64;
export const sortedDistinctCoordinates = (coordinates: readonly number[]): number[] =>
  Array.from(new Set(coordinates)).toSorted((first, second) => first - second);
export const roundedCornerArc = (radius: number, x: number, y: number): string =>
  radius === 0 ? '' : `A${radius} ${radius} 0 0 1 ${x} ${y}`;
/** The outlines of the tables that some lit box touches, clipped where the table is cut by frozen lines. */
export const clippedTableSpotlights = (litBoxes: readonly PaneRect[], outlines: readonly TableOutline[]): TableSpotlight[] =>
  outlines.flatMap(({ tableKey, cutAtLeft, cutAtTop, left, top, width, height }) => {
    let [shownLeft, shownTop] = [left + Math.max(0, cutAtLeft), top + Math.max(0, cutAtTop)];
    let [right, bottom] = [left + width, top + height];
    let isTouched = litBoxes.some(
      (lit) => lit.left < right && shownLeft < lit.left + lit.width && lit.top < bottom && shownTop < lit.top + lit.height,
    );
    if (!isTouched) return [];
    let [overLeft, overTop] = [cutAtLeft < 0 ? 1 : 0, cutAtTop < 0 ? 1 : 0];
    return [
      {
        tableKey,
        box: {
          left: shownLeft - overLeft,
          top: shownTop - overTop,
          width: right - shownLeft + overLeft,
          height: bottom - shownTop + overTop,
        },
      },
    ];
  });
export const whiteOwedStyle = ({ atLeft, atRight }: TextOverflow): StyleWithVariables => ({
  ...(atLeft > 0 && {
    '--sheet-white-owed-at-left': `${atLeft}px`,
  }),
  ...(atRight > 0 && {
    '--sheet-white-owed-at-right': `${atRight}px`,
  }),
});
export const textClearanceStyle = ({ over, under, left, right }: TextInsets, densityOfChip: CellDensity | null = null): StyleWithVariables => ({
  '--sheet-clear-over-text': `${over}px`,
  '--sheet-clear-under-text': `${under}px`,
  '--sheet-clear-left-of-text': `${left}px`,
  '--sheet-clear-right-of-text': `${right}px`,
  ...(densityOfChip !== null && {
    '--sheet-chip-beyond-line': `${chipBeyondLine({
      over,
    })}px`,
    '--sheet-after-mark': `${cellMarkSpacing(densityOfChip).after}px`,
    '--sheet-mark-into-words': `${cellMarkSpacing(densityOfChip).intoWords}px`,
  }),
});
export const entryFontStyle = (font: CellFont, isMono: boolean) => ({
  ...cellFontStyle(font),
  ...(isMono && {
    fontFamily: MONO_FONT_FAMILY,
  }),
  lineHeight: `${nextLineHeight(font.size)}px`,
});
export const DEFAULT_CELL_FONT_STYLE = {
  fontSize: fontPointsToPixels(DEFAULT_CELL_FORMAT.font.size),
  lineHeight: `${firstLineHeight(DEFAULT_CELL_FORMAT.font.size)}px`,
};
export const TEXT_TINT_COLORS = {
  black: 'var(--ui-text-primary)',
  blue: 'var(--ui-text-tint-blue)',
  cyan: 'var(--ui-text-tint-aqua)',
  gray: 'var(--ui-text-secondary)',
  green: 'var(--ui-text-tint-green)',
  magenta: 'var(--ui-text-tint-magenta)',
  orange: 'var(--ui-text-tint-orange)',
  red: 'var(--ui-text-tint-red)',
  violet: 'var(--ui-text-tint-violet)',
  white: 'var(--ui-surface-2)',
  yellow: 'var(--ui-text-tint-yellow)',
};
export const referenceTintStyle = (tint: string) => ({
  '--sheet-reference-fill': `var(--sheet-reference-tint-${tint})`,
  '--sheet-reference-badge': `var(--ui-bg-tint-${tint})`,
  '--sheet-reference-text': `var(--ui-text-tint-${tint})`,
});
export const fillPaintStyle = (fill: PaintPair | null): StyleWithVariables =>
  fill === null
    ? {}
    : {
        '--sheet-fill-on-light': fill.onLight,
        '--sheet-fill-on-dark': fill.onDark,
      };
export const cutByViewStyle = (cutAt: number): StyleWithVariables => ({
  '--sheet-cut-by-view-at': `${cutAt}px`,
});
export const textPaintStyle = (textPaint: PaintPair | null): StyleWithVariables =>
  textPaint === null
    ? {}
    : {
        '--sheet-text-on-light': textPaint.onLight,
        '--sheet-text-on-dark': textPaint.onDark,
      };
export const paintDataAttributes = (paints: ChipPaints) => ({
  'data-has-fill': paints.fill !== null || undefined,
  'data-has-text-paint': paints.text !== null || undefined,
});
export const ChipMark = (mark: ReactNode) =>
  mark === undefined || mark === null || mark === false
    ? null
    : <span className="sheet-chip-mark">{mark}</span>;

export let CHIP_TEXT_WIDTH_ALLOWANCE = 1.1;
export const PersonAvatar = ({ name, avatarUrl }: PersonAvatarProps) =>
  <Avatar {...PERSON_AVATAR_LOOK} name={name} {...(avatarUrl === null
      ? {}
      : {
          src: avatarUrl,
        })} size="xs" aria-hidden />;
export const NO_OPTION_PAINTS: ChipPaints = {
  fill: null,
  text: null,
};
export const EMPTY_CELL_PAINT: ChipPaints = {
  fill: null,
  text: null,
};

export const personChipItem = ({ userId, ...person }: ChipPerson): KeyedChipItem => ({
  key: userId,
  name: person.name,
  optionPaints: null,
  face: <PersonAvatar {...person} />,
});

export const optionChipItem = ({ optionId, label, pill }: OptionChip): KeyedChipItem => ({
  key: optionId,
  name: label,
  optionPaints: pill,
  face: null,
});
export const peopleListKeepsToColumn = (lineCount: number, peopleCount: number, linesInRoom: number): boolean =>
  lineCount > 1 && peopleCount <= lineCount && peopleCount < linesInRoom;
export const lastChipProps = (isLast: boolean): { inCell?: 'last' } =>
  isLast
    ? {
        inCell: 'last',
      }
    : {};
export const JUSTIFY_BY_ALIGNMENT = {
  left: 'flex-start',
  center: 'center',
  right: 'flex-end',
};
export const ALIGN_ITEMS_BY_VERTICAL = {
  top: undefined,
  center: 'center',
  bottom: 'flex-end',
};
export const INK_PAST_WORDS = 'var(--sheet-ink-past-words)';
export const fadesFromRightButton = (cell: Pick<DrawnCell, 'takenAtRight' | 'alignment' | 'isCutAtEndOnly' | 'linkDrawnAs'>): boolean =>
  cell.takenAtRight > 0 && cell.alignment === 'right' && !cell.isCutAtEndOnly && cell.linkDrawnAs === null;
export const ariaIndex = (index: number): number => index + 1;
export const ariaRowIndexText = (rowNumber: number | string) => ({
  'aria-rowindextext': String(rowNumber),
});
export const ariaColIndexText = (columnText: string) => ({
  'aria-colindextext': columnText,
});
export const AnnounceActiveCellContext = React.createContext(false);
export const ACTIVE_CELL_ADDRESS_ID = 'address-of-active-cell';

export const BlankCellWordsContext = React.createContext<BlankCellWords>('none');
/** Whether the person likely has a keyboard, so a fix waiting in a cell can be kept or discarded with keys. */
export const KeyboardLikelyContext = React.createContext(true);
export const BLANK_CELL_WORDS_BY_PLATFORM: BlankCellWords = IS_IOS_BROWSER
  ? 'all'
  : IS_ANDROID_SHEET_BROWSER
    ? 'allByName'
    : IS_APPLE_SYSTEM_FONT
      ? 'whereAPressActs'
      : useInvisibleGridText
        ? 'whereAPressActsByCss'
        : 'none';
export const WordsForScreenReader = ({ words, isOnTop = false, from = null, describedBy, within }: WordsForScreenReaderProps) =>
  <span role="text" aria-label={words} aria-describedby={describedBy} className={within === undefined ? 'absolute inset-0' : 'absolute'} style={within === undefined && from === null && !isOnTop
        ? undefined
        : {
            ...from,
            ...within,
            ...((isOnTop || from !== null) && {
              zIndex: 1,
            }),
          }} />;

/** Whether a cell is named for screen readers by a stop of its own, as where part of it is covered or kept clear of what floats. */
export const isCoveredCellNamed = (
  { coveredAtLeft, coveredAtTop, stopWithin }: Pick<DrawnCell, 'coveredAtLeft' | 'coveredAtTop' | 'stopWithin'>,
  blankCellWords: BlankCellWords,
): boolean => blankCellWords === 'allByName' && (coveredAtLeft > 0 || coveredAtTop > 0 || stopWithin !== undefined);
export const FIX_PILL_ID = 'pill-of-fix';
export { IS_IOS_BROWSER, IS_MAC_SAFARI } from './cell-drawing-values.ts';
export { useInvisibleGridText } from './cell-drawing-values.ts';
