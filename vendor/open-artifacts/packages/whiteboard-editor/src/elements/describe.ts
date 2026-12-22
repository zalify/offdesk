/**
 * What screen readers hear about board elements: a short description of
 * each element ("Yellow sticky note, “Ship it”", "Arrow from “A” to “B”,
 * “depends on”", "Section, “Q3”, 4 items"), the attributes of a board item
 * in the list of board items, and the labels of edit actions.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { sketchNotDrawnName, sketchNotDrawnWhy, sketchWordsText } from '../lib/screen-sketch.ts';
import { fillColorLabel } from '../lib/color-names.ts';
export { fillColorLabel } from '../lib/color-names.ts';
import { textSizeName } from '../lib/text-style-chip.ts';
import { shownShapeKind } from '../lib/tools.ts';
import { isBoardAlone } from '../state/alone.ts';
import {
  DEFAULT_TEXT_PROFILE,
  LINE_MARKS,
  SHAPE_KIND_LABELS,
  arrowDirectedEnds,
  arrowEndIds,
  arrowHeads,
  arrowLineStyle,
  arrowRoute,
  capitalizeFirstLetter,
  describeTimer,
  elementLayoutBox,
  elementPlainText,
  elementsWithinBox,
  fillTone,
  htmlDocumentTitle,
  imageAltText,
  highlightedItem,
  isSameBlockColor,
  isTimerRunning,
  linkKindLabel,
  linkCardFace,
  showsTextPlaceholder,
  stickerLabel,
  tableColumnIds,
  tableRowIds,
  textLinesWithSpans,
  textProfileForElement,
  textWithListPrefixes,
  timerRemainingMs,
  type ArrowEnd,
  type LineMark,
  type BoardElement,
  questionForAnswer,
  type FillTone,
  type TableAxis,
  type TableElement,
  type ElementId,
  type ElementMeasures,
  type ElementsById,
} from '@openartifactsai/whiteboard-core';

/** Name of the list of board items. */
export const BOARD_ITEMS_LIST_LABEL = uiText('Board items');

/** Prefix of the action that comments on an element. */
export const COMMENT_ON_PREFIX = uiText('Comment on ');

/** Most characters of an element's text quoted in a description. */
export const SPOKEN_QUOTE_MAX = 40;

/** "N item(s)". */
export function formatItemCount(count: number): string {
  return count === 1 ? uiFormat`${count} item` : uiFormat`${count} items`;
}

/** Name of the whole board region: "Whiteboard, N items". */
export function whiteboardRegionLabel(count: number): string {
  return uiFormat`Whiteboard, ${formatItemCount(count)}`;
}

/** Text as one spoken line: list markers kept, marks dropped, whitespace collapsed. */
export function flattenSpokenText(text: string, element?: BoardElement): string {
  const profile = element ? textProfileForElement(element) : undefined;
  return textWithListPrefixes(text, profile).replace(/\s+/g, ' ').trim();
}

/** Text quoted for speech (“…”, at most {@link SPOKEN_QUOTE_MAX} characters); `undefined` when empty. */
export function quoteSpokenText(text: string, element?: BoardElement): string | undefined {
  return quoteWords(flattenSpokenText(text, element));
}

/** Words in speech quotes, cut to `max` characters with "…"; `undefined` when there are none. */
function quoteWords(words: string, max = SPOKEN_QUOTE_MAX): string | undefined {
  if (words === '') return undefined;
  const chars = [...words];
  return `“${chars.length > max ? `${chars.slice(0, max - 3).join('')}…` : words}”`;
}

/** A span's words as said: a page mention with the page's current name. */
function spokenSpanText(span: { kind: string; text: string; href?: string }, pageName?: (href: string) => string | undefined): string {
  if (span.kind !== 'link' || !span.text.startsWith('@') || span.href === undefined) return span.text;
  const name = pageName?.(span.href);
  return name === undefined ? span.text : `@${name}`;
}

/** The DOM id of the node saying which words of a text are struck or underlined. */
export function lineMarksHintId(id: ElementId): string {
  return `wb-${id}-lines`;
}

/**
 * Which words of a note's, shape's or free text's text are struck through
 * and which underlined ("Struck through: “old plan”. Underlined: “today”."),
 * for its description; `undefined` when none are. A page mention says the
 * page's name as it is now (`pageName` looks it up from the link address).
 */
export function describeLineMarks(element: BoardElement, pageName?: (href: string) => string | undefined): string | undefined {
  if (element.type !== 'note' && element.type !== 'shape' && element.type !== 'text') return undefined;
  if (!element.text.includes('~~') && !element.text.includes('<u>')) return undefined;
  const stretches: Record<LineMark, string[]> = { struck: [], under: [] };
  for (const line of textLinesWithSpans(element.text, textProfileForElement(element) ?? DEFAULT_TEXT_PROFILE)) {
    const running: Partial<Record<LineMark, string>> = {};
    for (const span of [...line.spans, undefined])
      for (const mark of LINE_MARKS) {
        if (span?.[mark] === true) running[mark] = (running[mark] ?? '') + spokenSpanText(span, pageName);
        else if (running[mark] !== undefined) {
          stretches[mark].push(running[mark].trim());
          delete running[mark];
        }
      }
  }
  const [struck, under] = LINE_MARKS.map((mark) => quoteWords(stretches[mark].filter((words) => words !== '').join(', '), 3 * SPOKEN_QUOTE_MAX));
  if (struck !== undefined && under !== undefined) return uiFormat`Struck through: ${struck}. Underlined: ${under}.`;
  if (struck !== undefined) return uiFormat`Struck through: ${struck}.`;
  return under === undefined ? undefined : uiFormat`Underlined: ${under}.`;
}

/** Palette colors spoken by the palette's name rather than the name they are stored by. */
const RENAMED_TONES: readonly FillTone[] = ['gray', 'orange', 'red', 'teal'];

/** The color a note or filled shape is spoken with ("orange"), or `''`: hollow shapes and colors of one's own say none. */
export function spokenFillWord(element: BoardElement): string {
  if (element.type !== 'note' && element.type !== 'shape') return '';
  if (element.type === 'shape' && element.hollow === true) return '';
  const tone = fillTone(element.color);
  return tone !== undefined && (RENAMED_TONES.includes(tone) || element.color === tone) ? tone : '';
}

/** Which way a table's heat map runs (by column first), if any line has one. */
function tableHeatAxis(table: TableElement): TableAxis | undefined {
  const head = table.head ? tableRowIds(table)[0] : undefined;
  return (['cols', 'rows'] as const).find((axis) => Object.keys(table.heat?.[axis] ?? {}).some((line) => !(axis === 'rows' && line === head)));
}

/** The spoken kind of an element ("yellow sticky note", "large text", "video"…), lowercase. */
export function describeElementKind(element: BoardElement): string {
  if (element.type === 'stroke' && element.brush === 'highlighter') return uiText('highlight');
  const word = spokenFillWord(element);
  const color = word === '' ? '' : `${uiText(capitalizeFirstLetter(word)).toLowerCase()} `;
  switch (element.type) {
    case 'note':
      return uiFormat`${color}sticky note`;
    case 'shape':
      return `${color}${uiText(SHAPE_KIND_LABELS[shownShapeKind(element.kind)]).toLowerCase()}`;
    case 'container':
      return uiText('section');
    case 'text':
      return element.size === 'body' || typeof element.size === 'number' ? uiText('text') : uiFormat`${textSizeName(element.size).toLowerCase()} text`;
    case 'sticker':
      return element.art === 'face' ? uiText('face sticker') : uiFormat`sticker ${stickerLabel(element)}`;
    case 'image':
      if (element.sketch !== undefined) return uiText('screen sketch');
      return element.video !== undefined ? uiText('video') : element.href !== undefined ? uiText('linked image') : uiText('image');
    case 'stroke':
      return uiText('sketch');
    case 'html':
      return uiText('web embed');
    case 'timer':
      return uiText('shared timer');
    case 'link':
      return uiFormat`${linkKindLabel(element).toLowerCase()} link`;
    case 'table':
      return uiText('table');
    case 'arrow':
      return uiText('arrow');
  }
}

/** One end of an arrow, spoken: the quoted text or kind of what it points at. */
export function describeArrowEnd(end: ArrowEnd, byId: ElementsById): string {
  if (typeof end !== 'string') return uiText('a spot on the board');
  const target = byId.get(end);
  if (!target || target.type === 'arrow') return uiText('unknown');
  const text = 'text' in target && typeof target.text === 'string' ? quoteSpokenText(target.text, target) : quoteImageAlt(target);
  return text ?? describeElementKind(target);
}

/** An image's alt text quoted for speech; `undefined` for other elements and images without one. */
export function quoteImageAlt(element: BoardElement): string | undefined {
  return element.type === 'image' ? quoteSpokenText(imageAltText(element)) : undefined;
}

/** What an arrow is called from its end styles ("two-way arrow", "line with a circle at its end"…). */
function arrowKind(heads: readonly [string, string]): string {
  const arrows = heads.filter((head) => head === 'arrow').length;
  const circles = heads.filter((head) => head === 'circle').length;
  if (arrows === 2) return uiText('two-way arrow');
  if (arrows === 1) return circles > 0 ? uiText('arrow with a circle at its tail') : uiText('arrow');
  if (circles === 2) return uiText('line with circles at both ends');
  if (circles === 1) return uiFormat`line with a circle at its ${heads[0] === 'circle' ? uiText('start') : uiText('end')}`;
  return uiText('line');
}

/** An item's words as spoken after its kind: its text, a picture's alt, or a screen sketch's words. */
function spokenWordsOf(element: BoardElement): string | undefined {
  if ('text' in element && typeof element.text === 'string') return quoteSpokenText(element.text, element);
  return quoteImageAlt(element) ?? (element.type === 'image' && element.sketch !== undefined ? quoteSpokenText(sketchWordsText(element)) : undefined);
}

/** The spoken description of an element. */
export function describeElement(element: BoardElement, byId: ElementsById, measures?: ElementMeasures): string {
  const kind = capitalizeFirstLetter(describeElementKind(element));
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'text': {
      if (showsTextPlaceholder(element)) return uiFormat`${kind}, empty, hint ${quoteSpokenText(element.placeholder) ?? ''}`;
      const quote = quoteSpokenText(element.text, element);
      return quote ? `${kind}, ${quote}` : kind;
    }
    case 'container': {
      const box = elementLayoutBox(element, measures);
      const count = box ? elementsWithinBox(box, [...byId.values()], measures, element.id).length : 0;
      const title = quoteSpokenText(element.text, element);
      return uiFormat`Section${title ? `, ${title}` : ''}, ${formatItemCount(count)}`;
    }
    case 'arrow': {
      const style = arrowLineStyle(element);
      const name = `${style === 'solid' ? '' : `${uiText(style)} `}${arrowKind(arrowHeads(element))}`;
      const ends = arrowEndIds(element).length === 0 ? uiText(', not attached') : (() => {
        const { from, to } = arrowDirectedEnds(element);
        return uiFormat` from ${describeArrowEnd(from, byId)} to ${describeArrowEnd(to, byId)}`;
      })();
      const label = element.label ? quoteSpokenText(element.label) : undefined;
      const route = arrowRoute(element);
      return `${capitalizeFirstLetter(name)}${ends}${label ? `, ${label}` : ''}${route === 'elbow' ? '' : `, ${uiText(route)}`}`;
    }
    case 'timer': {
      const now = Date.now();
      return describeTimer(timerRemainingMs(element, now), isTimerRunning(element, now));
    }
    case 'html': {
      const title = htmlDocumentTitle(element.html);
      return title ? `${kind}, ${quoteSpokenText(title) ?? ''}` : kind;
    }
    case 'link':
      return `${kind}, ${quoteSpokenText(linkCardFace(element, byId).title) ?? ''}`.replace(/, $/, '');
    case 'table': {
      const rows = tableRowIds(element).length;
      const cols = tableColumnIds(element).length;
      const text = quoteSpokenText(elementPlainText(element));
      const rowCount = rows === 1 ? uiFormat`${rows} row` : uiFormat`${rows} rows`;
      const columnCount = cols === 1 ? uiFormat`${cols} column` : uiFormat`${cols} columns`;
      const name = uiFormat`Table, ${rowCount} by ${columnCount}${text ? `, ${text}` : ''}`;
      const headed = element.head && !isSameBlockColor(element.color, 'white') ? uiFormat`${name}, header row: ${fillColorLabel(element.color)}` : name;
      const heat = tableHeatAxis(element);
      return heat === undefined ? headed : uiFormat`${headed}, with a heat map by ${heat === 'rows' ? uiText('row') : uiText('column')}`;
    }
    case 'image': {
      const alt = quoteImageAlt(element);
      if (element.sketch !== undefined) {
        const why = sketchNotDrawnWhy(element);
        if (why !== undefined) return sketchNotDrawnName(why, alt);
        const words = alt ?? quoteSpokenText(sketchWordsText(element));
        return words !== undefined ? uiFormat`Screen sketch, ${words}` : uiText('Screen sketch');
      }
      return alt ? `${kind}, ${alt}` : kind;
    }
    case 'stroke': {
      const host = highlightedItem(element, byId, measures);
      if (host === undefined) return kind;
      const words = spokenWordsOf(host);
      return uiFormat`Highlight on ${describeElementKind(host)}${words !== undefined ? `, ${words}` : ''}`;
    }
    case 'sticker':
      return kind;
  }
}

/** Whether a placeholder is longer than its spoken quote (so the whole hint is given as a description). */
export function placeholderNeedsDescription(placeholder: string): boolean {
  return [...placeholder.replace(/\s+/g, ' ').trim()].length > SPOKEN_QUOTE_MAX;
}

/** The DOM id of the node holding a text's whole placeholder. */
export function placeholderHintId(id: ElementId): string {
  return `wb-${id}-hint`;
}

/**
 * What an answer in a form says about its question: the text right above
 * it in the same group, same width and same left edge, that is not an
 * answer itself. While the answer still shows its placeholder, that is the
 * agent's suggestion.
 */
export function describeAnswer(element: BoardElement, elements: readonly BoardElement[]): string | undefined {
  const question = questionForAnswer(element, elements);
  if (!question) return;
  const quoted = quoteSpokenText(question.text);
  if (quoted === undefined) return undefined;
  return showsTextPlaceholder(element) ? uiFormat`Not answered yet: ${quoted}` : uiFormat`Answer to ${quoted}`;
}

/** The DOM id of the hidden line naming an answer's question. */
export function answerHintId(id: ElementId): string {
  return `wb-${id}-answers`;
}

/** The label of the action that edits an element's text. */
export function editTextActionLabel(element: Pick<BoardElement, 'type'>): string {
  switch (element.type) {
    case 'note':
      return uiText('Edit sticky note text');
    case 'shape':
      return uiText('Edit shape text');
    case 'container':
      return uiText('Edit section title');
    case 'arrow':
      return uiText('Edit arrow label');
    case 'html':
      return uiText('Edit embed HTML');
    default:
      return uiText('Edit text');
  }
}

/** Attributes of one item in the list of board items. */
export interface BoardListItemProps {
  role: 'listitem';
  'aria-label': string;
  'aria-posinset'?: number;
  'aria-setsize'?: number;
  'aria-describedby'?: string;
}

/** The list-item attributes of an element: its label, with "pos of size" when known. */
export function boardListItemProps(label: string, pos?: number, size?: number, describedBy?: string): BoardListItemProps {
  const placed = pos !== undefined && size !== undefined && size > 0;
  return {
    role: 'listitem',
    'aria-label': placed ? uiFormat`${label}, ${pos} of ${size}` : label,
    ...(placed ? { 'aria-posinset': pos, 'aria-setsize': size } : {}),
    ...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {}),
  };
}
