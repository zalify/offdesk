/**
 * Views of card-like elements: link cards (to an artifact or a web page),
 * tables and shared countdown timers.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowRight,
  ArrowUpRight,
  Clapperboard,
  FileText,
  Globe,
  LayoutDashboard,
  LocateFixed,
  Palette,
  Pause,
  PenTool,
  Play,
  Presentation,
  RotateCcw,
  Shapes,
  Sheet,
  type LucideIcon,
} from 'lucide-react';
import { IconButton } from '@openartifactsai/ui';
import {
  DELETED_PAGE_NAME,
  PAGE_CARD_SIZE,
  PAGE_CARD_TOP_LEVEL,
  TABLE_CELL_PADDING,
  boardPageAnchorId,
  boardPages,
  linkCardSize,
  pageAncestors,
  pageContent,
  pagePicture,
  linkCardFace,
  TEXT_PROFILES,
  TIMER_HEIGHT,
  TIMER_WIDTH,
  applyTimerAction,
  chipColorOn,
  columnWidth,
  formatTimerDuration,
  formatTimerFace,
  isTimerEnded,
  isTimerRunning,
  isTimerUnstarted,
  tableCellPaints,
  tableHeatLevels,
  tableCellTextAlign,
  tableCellValue,
  tableColumnIds,
  tableFontSize,
  inkTextColor,
  tableRowIds,
  tableWidth,
  timerRemainingMs,
  type BoardElement,
  type ElementId,
  type LinkElement,
  type LinkKind,
  type PageId,
  type TableCellPaint,
  type TableElement,
  type TimerElement,
} from '@openartifactsai/whiteboard-core';
import { cellDetails, colorKey } from '../lib/color-key.ts';
import { cellPaintDescription, tableColorKey } from '../lib/table-heat.ts';
import { TABLE_LINE_COLORS, TABLE_RADIUS, tableHeadColors, tableHeadWeight, tableTintDividers, type TableCellDividers } from '../export/look.ts';
import { announce } from '../services/announce.ts';
import { timerActionWords } from '../lib/timer-words.ts';
import { isBoardAlone } from '../state/alone.ts';
import { TABLE_EDITOR_HINT, flushTableCell, pasteTableCells, typeTableCell } from '../services/table-edits.ts';
import { linkedKind, useLinkInfo } from '../services/linked-artifacts.ts';
import { ArtifactFrame } from './ArtifactFrame.tsx';
import { maybeSession } from '../services/session.ts';
import { updateElements, useBoard } from '../state/board.ts';
import { useColorScheme } from '../state/theme.ts';
import { useMeasureNode } from './hooks.ts';
import { useItemProps } from './item.tsx';
import { boardLinkElement, boardLinkTarget, thisBoardId } from './links.ts';
import { RichText } from './markup.tsx';
import { PassiveLink } from './PassiveLink.tsx';
import { rotationStyle, type ViewStyle } from './style.ts';
import { TableControls, useTableControls } from './TableControls.tsx';
import { TextEditor, useEditing } from './TextEditor.tsx';
import { useSizeFields } from '../services/size-fields.ts';

/* ------------------------------------------------------------------------ */
/* Link card                                                                */
/* ------------------------------------------------------------------------ */

/** No elements: what a card's face reads when the element it points at is gone. */
const EMPTY_BY_ID: ReadonlyMap<ElementId, BoardElement> = new Map<ElementId, BoardElement>();

/** The icon of each kind of linked artifact. */
const LINK_ICONS: Readonly<Record<LinkKind, LucideIcon>> = {
  whiteboard: Shapes,
  design: PenTool,
  'design-system': Palette,
  slides: Presentation,
  doc: FileText,
  sheet: Sheet,
  dashboard: LayoutDashboard,
  motion: Clapperboard,
  web: Globe,
};

/**
 * A link card: the kind's icon, the title and address, and an open arrow.
 * A card to an element of this board shows that element's title and kind
 * as they are now (the stored title, greyed, once it is gone) and an arrow
 * that goes there.
 */
export const LinkView = memo(function LinkView({ element }: { element: LinkElement }) {
  const page = boardPageAnchorId(element.href);
  return page === undefined ? <LinkCardView element={element} /> : <PageLinkView element={element} page={page} />;
});

/**
 * A link to one of the board's pages: its name and the pages it sits under
 * ("Page" at the top level), and, for a page card, a picture of what is on
 * it. Opens the page. Faded once the page is deleted.
 */
const PageLinkView = memo(function PageLinkView({ element, page }: { element: LinkElement; page: PageId }) {
  const item = useItemProps(element);
  const scheme = useColorScheme();
  const content = useBoard((state) => state.whole.content);
  const pages = boardPages(content);
  const listed = pages.find((each) => each.id === page);
  const card = element.look === 'page';
  const picture = useMemo(() => (!card || listed === undefined ? [] : pagePicture(pageContent(content, page).elements, scheme)), [card, content, page, scheme, listed]);
  const above = listed === undefined ? '' : pageAncestors(pages, page).reverse().map((each) => each.name).join(' / ');
  const size = linkCardSize(element);
  const style: ViewStyle = { left: element.x, top: element.y, width: size.w, height: size.h, ...rotationStyle(element) };
  const words = (
    <span className="al-text">
      <span className="al-title" dir="auto">
        {listed?.name ?? element.title ?? DELETED_PAGE_NAME}
      </span>
      <span className="al-sub" dir="auto">
        {above !== '' ? above : PAGE_CARD_TOP_LEVEL}
      </span>
    </span>
  );
  return (
    <div {...item} className="wb-el wb-link" data-wb-page={page} style={style}>
      <PassiveLink
        href={boardLinkTarget(element.href) ?? element.href}
        link={element.href}
        className={card ? 'al-face wb-page-card wb-pcard' : 'al-face wb-page-card'}
        data-wb-opens=""
        data-wb-page={page}
        style={listed === undefined ? { opacity: 0.6 } : undefined}
      >
        {card ? (
          <>
            <svg className="wb-pcard-picture" viewBox={`0 0 ${PAGE_CARD_SIZE.w} ${PAGE_CARD_SIZE.picture}`} aria-hidden="true">
              {picture.map((mark) =>
                'points' in mark ? (
                  <polyline key={mark.id} points={mark.points.map((point) => point.join(',')).join(' ')} fill="none" stroke={mark.line} strokeWidth={0.9} strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <rect key={mark.id} x={mark.x} y={mark.y} width={mark.w} height={mark.h} rx={mark.round} fill={mark.fill} stroke={mark.line} strokeWidth={0.75} />
                ),
              )}
            </svg>
            <span className="wb-pcard-foot">
              <Shapes size={18} className="shrink-0" aria-hidden="true" />
              {words}
            </span>
          </>
        ) : (
          <>
            <span className="al-icon" aria-hidden="true">
              <Shapes size={18} />
            </span>
            {words}
          </>
        )}
      </PassiveLink>
    </div>
  );
});

/** A link card to anything but one of the board's pages. */
const LinkCardView = memo(function LinkCardView({ element }: { element: LinkElement }) {
  const item = useItemProps(element);
  const anchored = boardLinkElement(element.href);
  const linked = useBoard((state) => (anchored === undefined ? undefined : state.byId.get(anchored)));
  const info = useLinkInfo(element.href);
  const kind = info ? linkedKind(info.type) ?? element.kind : element.kind;
  const display = info ? { ...element, title: info.title || element.title, ...(kind ? { kind } : {}) } : element;
  const { title, subtitle, gone } = linkCardFace(display, anchored === undefined || linked === undefined ? EMPTY_BY_ID : new Map([[anchored, linked]]), thisBoardId());
  const Icon = anchored !== undefined ? LocateFixed : ((kind !== undefined ? LINK_ICONS[kind] : undefined) ?? AppWindow);
  const Go = anchored !== undefined ? ArrowRight : ArrowUpRight;
  const target = boardLinkTarget(element.href);
  const style: ViewStyle = { left: element.x, top: element.y, width: linkCardSize(element).w, height: linkCardSize(element).h, ...rotationStyle(element) };
  const face = (
    <>
      <span className="al-icon" aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="al-text">
        <span className="al-title">{title}</span>
        <span className="al-sub">{subtitle}</span>
      </span>
      <span className="al-go" data-wb-opens="" aria-hidden="true">
        <Go size={16} />
      </span>
    </>
  );
  return (
    <div {...item} data-wb-inline={element.preview ? '' : undefined} className={gone ? 'wb-el wb-link wb-link-gone' : 'wb-el wb-link'} {...(anchored !== undefined ? { 'data-wb-anchor': anchored } : {})} style={style}>
      {target !== undefined ? (
        <PassiveLink href={target} link={element.href} className="al-face">
          {face}
        </PassiveLink>
      ) : (
        <div className="al-face" data-wb-link={element.href}>
          {face}
        </div>
      )}
      {element.preview && <ArtifactFrame item={element} />}
    </div>
  );
});

/* ------------------------------------------------------------------------ */
/* Table                                                                    */
/* ------------------------------------------------------------------------ */

/** A tinted cell's colors: its background, text and code chips, and the paper-colored dividers toward tinted neighbors. */
function tintedCellStyle(paint: TableCellPaint, dividers: TableCellDividers | undefined): ViewStyle {
  return {
    background: paint.fill,
    '--wb-paper-chip': chipColorOn(paint.fill),
    ...(paint.ink !== undefined ? { color: paint.ink } : {}),
    ...(dividers?.right ? { borderRightColor: 'var(--wb-paper)' } : {}),
    ...(dividers?.bottom ? { borderBottomColor: 'var(--wb-paper)' } : {}),
  };
}

/** A table: a grid of rich-text cells, its first row a header when `head` is set; cells may be tinted by a fill or a heat map. */
export const TableView = memo(function TableView({ element }: { element: TableElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'cell');
  const ref = useMeasureNode<HTMLDivElement>(element.id, 'table', `${JSON.stringify(element.rows)}|${JSON.stringify(element.cols)}|${element.size ?? ''}|${editing?.row ?? ''}`);
  const columns = tableColumnIds(element);
  const rows = tableRowIds(element);
  const head = tableHeadColors(element, scheme);
  const levels = useMemo(() => tableHeatLevels(element), [element]);
  const key = useMemo(() => tableColorKey(element, levels), [element, levels]);
  const legend = useBoard(state => colorKey(state.board.content.elements));
  const paints = useMemo(() => tableCellPaints(element, scheme), [element, scheme]);
  // The column the size fields work on.
  const meant = useSizeFields((state) => (state.open?.column?.table === element.id ? state.open.column.col : undefined));
  const dividers = useMemo(() => tableTintDividers(element, paints), [element, paints]);
  const px = tableFontSize(element);
  const style: ViewStyle = {
    left: element.x,
    top: element.y,
    width: tableWidth(element),
    ...rotationStyle(element),
    fontSize: px,
    lineHeight: TABLE_CELL_PADDING.line,
    borderRadius: TABLE_RADIUS,
    '--wb-table-line': TABLE_LINE_COLORS[scheme],
    ...(element.ink !== undefined ? { '--wb-ink': inkTextColor(element.ink, scheme, undefined, element.size ?? 'body') } : {}),
    '--wb-table-head': head.fill,
    '--wb-table-head-ink': head.ink,
    '--wb-table-head-chip': head.chip,
    '--wb-table-head-weight': tableHeadWeight(element),
    '--wb-cell-pad': `${TABLE_CELL_PADDING.padY}px ${TABLE_CELL_PADDING.padX}px`,
  };
  const font = { px, weight: 400, bold: 700 };
  const controls = useTableControls(element);
  return (
    <div {...item} ref={ref} aria-description={key || undefined} className="wb-el wb-table" data-boxed="" style={style}>
      <div className="wb-table-frame">
        <table>
          <colgroup>
            {columns.map((col) => (
              <col key={col} style={{ width: columnWidth(element, col) }} />
            ))}
          </colgroup>
          <tbody>
            {rows.map((row, index) => {
              const isHead = element.head && index === 0;
              return (
                <tr key={row} className={isHead ? 'wb-table-head' : undefined}>
                  {columns.map((col, colIndex) => {
                    const text = tableCellValue(element, row, col);
                    const Cell = isHead ? 'th' : 'td';
                    const cellEditing = editing !== null && editing.row === row && editing.col === col ? editing : null;
                    const paint = paints[row]?.[col];
                    const fill = element.fills?.[row]?.[col];
                    const tint = paint && cellPaintDescription(fill, levels[row]?.[col]);
                    const detail = cellDetails(legend, element.id, row, col, text, fill);
                    const color = [tint, detail].filter(Boolean).join('. ') || undefined;
                    return (
                      <Cell
                        key={col}
                        aria-description={color}
                        data-wb-row={row}
                        data-wb-col={col}
                        data-wb-meant={col === meant ? '' : undefined}
                        data-wb-side={tableCellTextAlign(element, col)}
                        {...(paint !== undefined ? { 'data-wb-tint': paint.fill, style: tintedCellStyle(paint, dividers[row]?.[col]) } : {})}
                      >
                        {cellEditing ? (
                          <TextEditor
                            target={cellEditing}
                            value={text}
                            onChange={(next) => typeTableCell(element.id, row, col, next)}
                            onEnd={() => flushTableCell({ id: element.id, row, col })}
                            onPasteText={(pasted, html) => pasteTableCells(element.id, row, col, pasted, html)}
                            profile={TEXT_PROFILES.cell}
                            label={uiFormat`Edit cell, row ${index + 1}, column ${colIndex + 1}${color ? `. ${color}` : ''}`}
                            describedBy={`wb-${element.id}-keys`}
                          />
                        ) : (
                          <RichText text={text} profile={TEXT_PROFILES.cell} font={font} />
                        )}
                      </Cell>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {controls !== undefined ? <TableControls element={element} scale={controls} /> : null}
      {editing !== null ? (
        <span id={`wb-${element.id}-keys`} hidden>
          {TABLE_EDITOR_HINT}
        </span>
      ) : null}
    </div>
  );
});

/* ------------------------------------------------------------------------ */
/* Timer                                                                    */
/* ------------------------------------------------------------------------ */

/** How often a running timer's face updates, in milliseconds. */
const TIMER_TICK_MS = 250;

/** The current time, updated every tick while `running`. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!running) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), TIMER_TICK_MS);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

/** Applies a timer action ("start", "pause", "reset") to a timer element. */
function runTimerAction(id: TimerElement['id'], action: 'start' | 'pause' | 'reset'): void {
  const now = Date.now();
  const labels = { start: uiText('Start timer'), pause: uiText('Pause timer'), reset: uiText('Reset timer') } as const;
  const timer = useBoard.getState().byId.get(id);
  if (timer?.type !== 'timer') return;
  const left = timerRemainingMs(timer, now);
  if (updateElements([id], (element) => (element.type === 'timer' ? { ...element, ...applyTimerAction(element, action, now) } : element), { label: labels[action] })) {
    announce(timerActionWords(action, left > 0 ? left : timer.durationMs, isBoardAlone()));
  }
}

/**
 * A shared countdown: its mm:ss face, a status line, and Start/Pause and
 * Reset buttons for people who can edit. Reaching zero is announced.
 */
export const TimerView = memo(function TimerView({ element }: { element: TimerElement }) {
  const item = useItemProps(element);
  const running = isTimerRunning(element, Date.now());
  const now = useNow(running);
  const remaining = timerRemainingMs(element, now);
  const ended = isTimerEnded(element, now);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && ended) announce(uiText('Time\u2019s up'));
    wasRunning.current = running && !ended;
  }, [running, ended]);
  const canEdit = maybeSession()?.canEdit ?? false;
  const status = ended ? uiText('Time\u2019s up') : running ? uiText('Shared countdown') : isTimerUnstarted(element) ? uiFormat`${formatTimerDuration(element.durationMs)} timer` : uiFormat`Paused \u00b7 ${formatTimerDuration(remaining)} left`;
  const style: ViewStyle = { left: element.x, top: element.y, width: TIMER_WIDTH, height: TIMER_HEIGHT, ...rotationStyle(element) };
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  return (
    <div {...item} className="wb-el wb-timer" style={style} {...(ended ? { 'data-ended': '' } : {})} {...(running && !ended ? { 'data-running': '' } : {})}>
      <div className="wb-timer-face" aria-hidden="true">
        {formatTimerFace(remaining)}
      </div>
      <div className="wb-timer-sub">{status}</div>
      {canEdit ? (
        <div className="wb-timer-actions" data-no-pan="" onPointerDown={stop}>
          <IconButton
            size="sm"
            label={running && !ended ? 'Pause' : uiText('Start')}
            icon={running && !ended ? <Pause size={14} /> : <Play size={14} />}
            onClick={() => runTimerAction(element.id, running && !ended ? 'pause' : 'start')}
          />
          <IconButton size="sm" label={uiText("Reset")} icon={<RotateCcw size={14} />} onClick={() => runTimerAction(element.id, 'reset')} />
        </div>
      ) : null}
    </div>
  );
});
