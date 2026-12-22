import * as React from 'react';
import {
  FOOT_ROOM_OF_SIDE_CARD_PROPERTY,
  HAS_GIVEN_UP_WORDS_ATTRIBUTE,
  SIDE_CARD_ROOM_CHANGED_EVENT,
} from './more-menu.tsx';
import * as ReactDOM from 'react-dom';
import { CONTEXT_BAR_PART_ATTRIBUTE } from '../toolbar-tooltip-values.ts';
import type { SharedBarTool } from './context-tools.ts';
/** A tool on a line of the toolbar; `section` holds the context tools. */
export type ToolOfBarLine =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'align'
  | 'textColor'
  | 'fillColor'
  | 'borders'
  | 'conditionalFormatting'
  | 'chart'
  | 'numberFormat'
  | 'section'
  | 'more'
  /** The line between the tools and the comment button, folded away first when the bar has no room for it. */
  | 'lineBeforeComment'
  /** The words beside the button to ask the agent, dropped first when the bar has no room for them. */
  | 'wordsOfAskAgent';
/** A tool drawn in the toolbar: one of its lines, or a tool of the bar shared with the sheet (the context tools among them). */
export type ToolInBar = ToolOfBarLine | SharedBarTool;
/** What is beside a side of a tool: another tool, a line between tools, or the end of the bar. */
export type BesideTool = 'tool' | 'line' | 'end';
export interface NeighboursOfTool {
  before: BesideTool;
  after: BesideTool;
}
/** The space the toolbar puts around and between its tools, in pixels. */
export interface BarSpacing {
  padding: number;
  gap: number;
  /** The room a line between groups of tools takes. */
  acrossLine: number;
}
/** How much of the toolbar is shown: all of it, all but the context tools, without some tools, or without most. */
export type BarForm = 'bar_whole' | 'bar_most' | 'bar_small' | 'bar_fewer';
export type BarEndKind = 'bar_end_icon' | 'bar_end_ask_and_comment' | 'bar_end_ask_agent';
export interface BarToolProps {
  tool: ToolInBar;
  /** Whether the tool is shown; a tool not drawn stays in the bar, hidden. */
  isDrawn?: boolean;
  /** Draws the children even when the tool has no button in the bar, as a menu it opens may still be open. */
  isDrawnWithNoButton?: boolean;
  children?: React.ReactNode;
}
export interface FoldedToolsOptions {
  scroller: React.RefObject<HTMLElement | null>;
  /** Whether a menu of the bar is open, which keeps the tool it belongs to in the bar. */
  isBusy: boolean;
  isSwipedRow: boolean;
  isPolishOn: boolean;
  /** Whether the words beside the button to ask the agent may be dropped to make room. */
  mayDropAskAgentWords: boolean;
  /** The tools left out of a bar shared with the cells, which stand in for measuring; `null` when the bar is its own. */
  leftOut: ToolOfBarLine[] | null;
}
/** The tools in the toolbar, and what is beside each. */
export interface BarToolsInView {
  besides: Map<ToolInBar, NeighboursOfTool>;
  ofBar: ToolInBar[];
}
export interface BarToolsProviderProps extends BarToolsInView {
  isHidden: boolean;
  children?: React.ReactNode;
}
export function toolNeighbours(lines: ToolInBar[][], afterLast: BesideTool): Map<ToolInBar, NeighboursOfTool> {
  let filledLines = lines.filter(({ length }) => length > 0);
  return new Map(
    filledLines.flatMap(
      (line, lineIndex) =>
        line.map((tool, index): [ToolInBar, NeighboursOfTool] => {
          const before = index > 0 ? 'tool' : lineIndex > 0 ? 'line' : 'end';
          let isLastLine = lineIndex === filledLines.length - 1;
          const after = index < line.length - 1 ? 'tool' : isLastLine ? afterLast : 'line';
          return [
            tool,
            {
              before,
              after,
            },
          ];
        }),
    ),
  );
}
export function barWidthWithout(
  widths: Map<ToolOfBarLine, number>,
  folded: Set<ToolOfBarLine>,
  { padding, gap, acrossLine }: BarSpacing,
): number {
  let lineWidths = TOOLBAR_LINES.map(
    (line) => line.flatMap((tool) => (folded.has(tool) ? [] : (widths.get(tool) ?? []))),
  ).filter((widthsOfLine) => widthsOfLine.length > 0);
  return (
    2 * padding +
    sumOfWidths(lineWidths.map((widthsOfLine) => sumOfWidths(widthsOfLine) + gap * (widthsOfLine.length - 1))) +
    acrossLine * Math.max(lineWidths.length - 1, 0) +
    (folded.has('wordsOfAskAgent') ? 0 : (widths.get('wordsOfAskAgent') ?? 0))
  );
}
export function toolsToFoldForWidth(
  widths: Map<ToolOfBarLine, number>,
  spacing: BarSpacing,
  room: number,
  foldOrder: ToolOfBarLine[][],
): ToolOfBarLine[] {
  let folded = new Set<ToolOfBarLine>();
  for (let step of foldOrder) {
    if (barWidthWithout(widths, folded, spacing) <= room) break;
    for (let tool of step) if (widths.has(tool)) folded.add(tool);
  }
  let lineBeforeComment = widths.get('lineBeforeComment');
  return lineBeforeComment !== undefined && barWidthWithout(widths, folded, spacing) + lineBeforeComment > room
    ? ['lineBeforeComment', ...folded]
    : [...folded];
}
export function toolsToFoldKeepingFolded(
  folded: ToolOfBarLine[],
  widths: Map<ToolOfBarLine, number>,
  spacing: BarSpacing,
  room: number,
  foldOrder: ToolOfBarLine[][],
): ToolOfBarLine[] {
  let toFold = toolsToFoldForWidth(widths, spacing, room, foldOrder);
  return folded.some((tool) => widths.has(tool) && !toFold.includes(tool))
    ? toolsToFoldForWidth(widths, spacing, room - REFOLD_ROOM_MARGIN, foldOrder)
    : toFold;
}
export function barForm(folded: ToolOfBarLine[], isHidden: boolean, isPolishOn = false): BarForm | null {
  if (isHidden) return null;
  let toolsFolded = folded.filter((tool) => tool !== 'lineBeforeComment' && tool !== 'wordsOfAskAgent');
  if (toolsFolded.length === 0) return 'bar_whole';
  if (toolsFolded.every((tool) => tool === 'section')) return 'bar_most';
  return toolsFolded.some((tool) => isNeverFoldedTool(tool, isPolishOn)) ? 'bar_fewer' : 'bar_small';
}
export function barEndKind(isAskShown: boolean, isCommentShown: boolean): BarEndKind {
  if (!isAskShown) return 'bar_end_icon';
  return isCommentShown ? 'bar_end_ask_and_comment' : 'bar_end_ask_agent';
}
export function BarTool({ tool, isDrawn = true, isDrawnWithNoButton = false, children }: BarToolProps) {
  let { besides, ofBar } = React.use(BarToolsContext);
  if (!ofBar.includes(tool)) return isDrawnWithNoButton ? children : null;
  return <span data-tool={tool} data-before={besides.get(tool)?.before} data-after={besides.get(tool)?.after} hidden={!isDrawn} className="flex flex-none">{children}</span>;
}
export function pixelsOf(text: string): number {
  let number = Number.parseFloat(text);
  return Number.isNaN(number) ? 0 : number;
}
export function roomForBarTools(toolbar: Element, footRow: Element, gap: number): number | null {
  let foot = toolbar.closest<HTMLElement>('.sheet-foot');
  let contextBarHolder = toolbar.closest('.sheet-context-bar')?.parentElement;
  if (foot === null || contextBarHolder === null || contextBarHolder === undefined) return null;
  let { left: footLeft, right: footRight } = getComputedStyle(foot);
  let commentPassWidth = elementWidthOrZero(toolbar.querySelector('[data-comment-pass]'));
  return (
    footRow.clientWidth -
    (pixelsOf(footLeft) + pixelsOf(footRight)) -
    pixelsOf(foot.style.getPropertyValue(FOOT_ROOM_OF_SIDE_CARD_PROPERTY)) -
    (elementWidthOrZero(contextBarHolder) - elementWidthOrZero(toolbar)) -
    (commentPassWidth > 0 ? commentPassWidth + gap : 0)
  );
}
export function measureFoldedTools(
  toolbar: Element,
  widths: Map<ToolOfBarLine, number>,
  keptTools: ToolOfBarLine[],
  folded: ToolOfBarLine[],
  isPolishOn: boolean,
  mayDropAskAgentWords: boolean,
): ToolOfBarLine[] | null {
  let footRow = footRowOf(toolbar);
  let toolsRow = toolbar.querySelector('[data-ui="Toolbar"] > div');
  let lineInBar = toolbar.querySelector('[data-line-in-bar]');
  if (footRow === null || footRow === undefined || toolsRow === null || lineInBar === null) return null;
  for (let tool of TOOLS_OF_BAR) {
    let width = toolbar.querySelector(`[data-tool="${tool}"]`)?.getBoundingClientRect().width;
    if (width !== undefined && width > 0) widths.set(tool, width);
  }
  let gap = pixelsOf(getComputedStyle(toolsRow).columnGap);
  let boldWidth = widths.get('bold');
  if (boldWidth !== undefined) widths.set('section', 4 * boldWidth + 3 * gap);
  let lineStyle = getComputedStyle(lineInBar);
  let toolbarStyle = getComputedStyle(toolbar);
  let acrossLine =
    2 * gap + pixelsOf(lineStyle.marginLeft) + pixelsOf(lineStyle.borderLeftWidth) + pixelsOf(lineStyle.marginRight);
  if (elementWidthOrZero(toolbar.querySelector('[data-comment-pass]')) > 0)
    widths.set('lineBeforeComment', acrossLine - gap);
  else widths.delete('lineBeforeComment');
  let room = roomForBarTools(toolbar, footRow, gap);
  if (room === null) return null;
  let placeOfWords = placeLeftForToolbar(toolbar);
  let wordsWidth = elementWidthOrZero(placeOfWords) - (placeOfWords?.getBoundingClientRect().height ?? 0);
  if (placeOfWords?.hasAttribute(HAS_GIVEN_UP_WORDS_ATTRIBUTE) === false && wordsWidth > 0) widths.set('wordsOfAskAgent', wordsWidth);
  let widthsToFold = new Map(widths);
  if (!mayDropAskAgentWords) widthsToFold.delete('wordsOfAskAgent');
  return toolsToFoldKeepingFolded(
    folded,
    widthsToFold,
    {
      padding: (pixelsOf(toolbarStyle.paddingLeft) + pixelsOf(toolbarStyle.paddingRight)) / 2,
      gap,
      acrossLine,
    },
    room + (mayDropAskAgentWords ? wordsWidth : 0) + 0.5,
    toolFoldOrderKeeping(keptTools, isPolishOn),
  );
}
export function useFoldedTools({
  scroller,
  isBusy,
  isSwipedRow,
  isPolishOn,
  mayDropAskAgentWords,
  leftOut,
}: FoldedToolsOptions): ToolOfBarLine[] {
  let [folded, setFolded] = React.useState(NO_FOLDED_TOOLS);
  let widthsRef = React.useRef(new Map<ToolOfBarLine, number>());
  let lastCaretRef = React.useRef<Element | null>(null);
  let keptToolsRef = React.useRef(NO_FOLDED_TOOLS);
  React.useLayoutEffect(() => {
    const scrollerElement = leftOut === null ? scroller.current : null;
    let view = scrollerElement?.ownerDocument.defaultView;
    let footRow = scrollerElement === null ? null : footRowOf(scrollerElement);
    if (scrollerElement === null || view === null || view === undefined) return;
    if (footRow === null || footRow === undefined) return;
    let toolsKeptFor = (element: Element | null): ToolOfBarLine[] => {
      let elementInBar = scrollerElement.contains(element) ? element : null;
      let ownTool = elementInBar?.closest('[data-tool]')?.getAttribute('data-tool');
      return (elementInBar?.closest('.sheet-section-of-bar') ?? null) !== null
        ? SECTION_TOOL_ONLY
        : TOOLS_OF_BAR.filter((tool) => tool === ownTool);
    };
    let measure = (focused: Element | null = scrollerElement.ownerDocument.activeElement) => {
      if (isBusy) {
        keptToolsRef.current = toolsKeptFor(scrollerElement.querySelector('[aria-expanded="true"]'));
        return;
      }
      let caretElement = scrollerElement.contains(focused) ? focused : lastCaretRef.current;
      let keepsKeptTools =
        caretElement === null &&
        scrollerElement.ownerDocument.hasFocus() &&
        (focused === null || focused === scrollerElement.ownerDocument.body || focused.closest(`[${CONTEXT_BAR_PART_ATTRIBUTE}]`) !== null);
      if (!keepsKeptTools) keptToolsRef.current = NO_FOLDED_TOOLS;
      let keptTools = keepsKeptTools ? keptToolsRef.current : toolsKeptFor(caretElement);
      let newFolded = isSwipedRow ? NO_FOLDED_TOOLS : measureFoldedTools(scrollerElement, widthsRef.current, keptTools, folded, isPolishOn, mayDropAskAgentWords);
      if (newFolded !== null && newFolded.join() !== folded.join()) setFolded(newFolded);
    };
    measure();
    let resizeObserver = new ResizeObserver(() => ReactDOM.flushSync(() => measure()));
    resizeObserver.observe(footRow);
    let footChild = scrollerElement.closest('.sheet-foot > *');
    if (footChild !== null) resizeObserver.observe(footChild);
    resizeObserver.observe(scrollerElement);
    let elementOrNull = (node: EventTarget | null) => (node instanceof view.Element ? node : null);
    let onFocusOut = ({ target, relatedTarget }: FocusEvent) => {
      lastCaretRef.current = scrollerElement.contains(elementOrNull(relatedTarget)) ? elementOrNull(target) : null;
      if (lastCaretRef.current === null) measure(elementOrNull(relatedTarget));
    };
    let onFocusIn = ({ target }: FocusEvent) => {
      lastCaretRef.current = null;
      measure(elementOrNull(target));
    };
    scrollerElement.addEventListener('focusout', onFocusOut);
    scrollerElement.addEventListener('focusin', onFocusIn);
    let onDocumentFocusIn = () => {
      if (keptToolsRef.current.length > 0) measure();
    };
    scrollerElement.ownerDocument.addEventListener('focusin', onDocumentFocusIn);
    let onSideCardRoomChanged = () => measure();
    let foot = scrollerElement.closest('.sheet-foot');
    foot?.addEventListener(SIDE_CARD_ROOM_CHANGED_EVENT, onSideCardRoomChanged);
    return () => {
      foot?.removeEventListener(SIDE_CARD_ROOM_CHANGED_EVENT, onSideCardRoomChanged);
      resizeObserver.disconnect();
      scrollerElement.removeEventListener('focusout', onFocusOut);
      scrollerElement.removeEventListener('focusin', onFocusIn);
      scrollerElement.ownerDocument.removeEventListener('focusin', onDocumentFocusIn);
    };
  });
  return leftOut ?? folded;
}
export function BarToolsProvider({ ofBar, besides, isHidden, children }: BarToolsProviderProps) {
  let toolsInView = React.useMemo(
    (): BarToolsInView => ({
      besides,
      ofBar,
    }),
    [besides, ofBar],
  );
  return <BarToolsContext value={toolsInView}><div className={isHidden ? 'hidden' : 'contents'}>{children}</div></BarToolsContext>;
}

export function foldedToolbarItems(placesForTools: number, toolsInBar: readonly SharedBarTool[] = []): ToolOfBarLine[] {
  let inBar: (ToolOfBarLine | SharedBarTool)[] = [...TOOLBAR_KEPT_ORDER.slice(0, placesForTools), ...toolsInBar];
  return ['lineBeforeComment', ...TOOLBAR_LINES.flat().filter((tool) => !inBar.some((toolInBar) => toolInBar === tool))];
}
export const NO_FOLDED_TOOLS: ToolOfBarLine[] = [];
export const TOOLBAR_LINES: ToolOfBarLine[][] = [
  ['bold', 'italic', 'underline', 'align'],
  ['textColor', 'fillColor', 'borders', 'conditionalFormatting', 'chart'],
  ['numberFormat', 'section', 'more'],
];
export const NEVER_FOLDED_TOOLS = new Set<ToolOfBarLine>(['bold', 'italic', 'underline', 'numberFormat', 'more']);
export const isNeverFoldedTool = (tool: ToolOfBarLine, isPolishOn = false): boolean =>
  (isPolishOn ? TOOLS_KEPT_WHEN_FOLDED : NEVER_FOLDED_TOOLS).has(tool);
export const TOOL_FOLD_ORDER: ToolOfBarLine[][] = [
  ['section'],
  TOOLBAR_LINES.flat().filter((tool) => !NEVER_FOLDED_TOOLS.has(tool) && tool !== 'section'),
  ['underline'],
  ['italic'],
  ['bold'],
];
export const toolFoldOrderKeeping = (kept: ToolOfBarLine[], isPolishOn = false): ToolOfBarLine[][] =>
  (isPolishOn ? TOOLBAR_FOLD_ORDER : TOOL_FOLD_ORDER).map((step) => step.filter((tool) => !kept.includes(tool)));

export const TOOLS_KEPT_WHEN_FOLDED = new Set<ToolOfBarLine>(['align', 'bold', 'fillColor', 'numberFormat', 'more']);

export const TOOLBAR_FOLD_ORDER: ToolOfBarLine[][] = (
  [
  'wordsOfAskAgent',
  'section',
  'underline',
  'chart',
  'italic',
  'borders',
  'conditionalFormatting',
  'textColor',
  'align',
  'bold',
  'fillColor',
] satisfies ToolOfBarLine[]).map((tool) => [tool]);

export const TOOLBAR_KEPT_ORDER: ToolOfBarLine[] = ['more', 'numberFormat', 'fillColor', 'bold', 'align', 'textColor', 'chart'];

export const MIN_FOLDED_TOOLS = 2;

export const KEPT_TOOL_COUNT = TOOLBAR_KEPT_ORDER.length;
export const sumOfWidths = (widths: number[]): number => widths.reduce((sum, width) => sum + width, 0);
export const REFOLD_ROOM_MARGIN = 0.1;
export const BAR_FORM_ATTRIBUTE = 'data-form-of-bar';
export const BAR_END_ATTRIBUTE = 'data-end-of-bar';
export const SMALL_BAR_SELECTOR = `[${BAR_FORM_ATTRIBUTE}=bar_small],[${BAR_FORM_ATTRIBUTE}=bar_fewer]`;
export const MOST_BAR_SELECTOR = `[${BAR_FORM_ATTRIBUTE}=bar_most]`;
export const SECTION_TOOL_ONLY: ToolOfBarLine[] = ['section'];
export const TOOLS_OF_BAR = TOOLBAR_LINES.flat().filter((tool) => tool !== 'section');
export const BarToolsContext = React.createContext<BarToolsInView>({
  besides: new Map(),
  ofBar: TOOLS_OF_BAR,
});
export const footRowOf = (toolbar: Element): HTMLElement | null | undefined => toolbar.closest('.sheet-foot')?.parentElement;
export const elementWidthOrZero = (element: Element | null | undefined): number => element?.getBoundingClientRect().width ?? 0;

export const placeLeftForToolbar = (toolbar: Element): Element | null | undefined =>
  toolbar.closest('.sheet-context-bar')?.parentElement?.querySelector('[data-place-left-for]');
