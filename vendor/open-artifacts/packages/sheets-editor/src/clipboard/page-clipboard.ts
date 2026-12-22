import { readHtmlTags, decodeHtmlEntities, rowspanOf, colspanOf } from './html-reading.ts';
import { isPasteBetterImported } from '../import/import-flow.ts';
import type { HtmlAttributes } from './html-reading.ts';
import { readCellsOfAnotherProgram } from './other-programs.ts';
import type { CellsOfAnotherProgram } from './other-programs.ts';
import { isCopiedFromSheets, keepDaysReadAsOthersAsText, copiedCellsLocaleOf, cellsToTsv, normalizeLineEnds } from './formats.ts';
import { encodeChartForClipboard, decodeChartFromClipboard } from './chart-marker.ts';
import type { ChartOfSheet } from './chart-marker.ts';
import { escapeClipboardCellText } from './text-escaping.ts';
import { dropLastGrapheme } from '../chips/people-list.ts';
import { programOfHtmlTag } from './css-looks.ts';
import { isOverByteLimit } from '../agent/prompt-text.ts';
import { EN_US_LOCALE } from '../format/number-signs.ts';
import type { ClipboardContent, SheetController, ValuesOfCopiedCells } from '../state/controller.ts';
import type { PasteChosen } from '../state/event-reducer.ts';

/** Clipboard data a paste is read from: the browser's, or what this page put on the clipboard last. */
export interface ClipboardDataToRead {
  readonly types: readonly string[];
  readonly files?: FileList;
  getData(mimeType: string): string;
}

/** The text a paste writes into cells, and how it is to be read. */
export type PastedText = Pick<PasteChosen, 'text' | 'isPlainText' | 'pastedTextIs' | 'localeOfTexts'>;

/** What the cell menu asks to paste. */
export type PasteAsked = 'all' | 'valuesOnly';

/** What the last copy put on the clipboard: the cells cut, or copied. */
export type WhatLastPutHereHolds = 'cutCells' | 'copiedCells';

/** What this page keeps of its last copy, to paste it as copied while the clipboard still holds its text. */
export interface KeptOfLastPut {
  text: string;
  textWithNumbersWhole: string;
  valuesOfCopiedCells: ValuesOfCopiedCells | null;
}

/** A row of a plain HTML table: a cell's text at each column a cell starts at (none where a span covers it), in pieces split where a list item starts. */
export type HtmlTableRow = (string[] | undefined)[];

export interface ChartCopiedAsText {
  written: string;
  name: string;
  text: string;
}
export interface PictureForClipboard {
  png: Blob;
  markup: string;
}
export interface KeysHeldInEarlyInput {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}
export interface EarlyInputAct {
  key?: string;
  keys?: KeysHeldInEarlyInput;
  text?: string;
  html?: string;
  isWritten?: boolean;
  at?: unknown;
}
export interface PagePasteEvent {
  acts: EarlyInputAct[];
  press(act: EarlyInputAct): Promise<void>;
}
/** The page's side of the clipboard: what it puts there on a copy, and what it reads back on a paste. */
export interface SheetClipboard {
  putOnClipboard(copied: ClipboardContent): void;
  putChartOnClipboard(chart: ChartOfSheet, chartTitle: string, drawPicture?: () => Promise<Blob | null>): void;
  chartAtPasteOf(clipboardData: ClipboardDataToRead | null): ChartOfSheet | 'ofAnotherSheet' | null;
  keptOfLastPutAtPasteOf(clipboardData: ClipboardDataToRead | null): KeptOfLastPut | null;
  /** Lets `copy` put its forms on the clipboard data of a copy event. */
  duringCopy(clipboardData: DataTransfer, copy: () => void): void;
  /** Asks the browser for a copy or cut of the cells; tells whether it made one. */
  askBrowserToCopyOrCutCells(commandName: 'copy' | 'cut'): boolean;
  isBrowserAskedForCells(): boolean;
  lastPutHere(): ClipboardDataToRead | null;
  whatLastPutHereHolds(): WhatLastPutHereHolds | null;
  valuesOfLastPutHere(): ValuesOfCopiedCells | null;
  forgetLastPutHere(): void;
  somethingElseCopiedHere(): void;
  /** Calls `listener` when what this page put on the clipboard last changes; answers how to stop. */
  onLastPutHereChange(listener: () => void): () => void;
}

export function readPlainHtmlTable(html: string): HtmlTableRow[] | null {
  const rows: HtmlTableRow[] = [];
  let lastRowOfColumns: number[] = [];
  let cellCount = 0;
  let listItemCount = 0;
  let isOnlySpaceSoFar = true;
  let [tableWidth, rowOfWidth] = [0, 0];
  let isInTable = false;
  let isTableClosed = false;
  let columnIndex = 0;
  let textColumn: number | null = null;
  let cellText = [''];
  for (let piece of readHtmlTags(html)) {
    if (piece.kind === 'unreadable') return null;
    if (piece.kind === 'styleSheet') continue;
    let { name: tagName, isClosing, attributes } = piece;
    if (isHtmlOfOfficeProgram(tagName, attributes)) return null;
    if (isOnlySpaceSoFar && attributes.get('class') === 'Apple-interchange-newline') return null;
    if (textColumn !== null) {
      const textBefore = decodeHtmlEntities(piece.writtenBefore);
      if (textBefore === null) return null;
      isOnlySpaceSoFar &&= !/\S/.test(textBefore);
      cellText[cellText.length - 1] += textBefore + (tagName === 'img' ? (attributes.get('alt') ?? '') : '');
      if (tagName === 'li' && !isClosing && listItemCount < MAX_PASTED_HTML_NODES) {
        cellText.push('');
        listItemCount += 1;
      }
    }
    let isTable = tagName === 'table';
    if (isTable && (isClosing ? !isInTable : isInTable || isTableClosed)) return null;
    if (!isTable && !(isInTable && HTML_TABLE_PART_TAGS.has(tagName))) continue;
    let lastRow = rows.at(-1);
    if (textColumn !== null && lastRow !== undefined && (tagName !== 'caption' || !isEmptyTableFragment(cellText)))
      lastRow[textColumn] = cellText;
    textColumn = null;
    if (isTable) {
      isInTable = !isClosing;
      isTableClosed = isClosing;
    } else if (tagName === 'thead' || tagName === 'tbody' || tagName === 'tfoot') lastRowOfColumns = [];
    else if ((tagName === 'tr' || tagName === 'caption') && !isClosing) {
      rows.push([]);
      cellCount += 1;
      columnIndex = 0;
      if (tagName === 'caption') [textColumn, cellText, columnIndex] = [0, [''], 1];
    } else if ((tagName === 'td' || tagName === 'th') && !isClosing) {
      const rowSpan = rowspanOf(attributes);
      let columnSpan = colspanOf(attributes);
      if (lastRow === undefined || rowSpan === null) return null;
      let firstColumnOfCell = columnIndex;
      while ((lastRowOfColumns[columnIndex] ?? 0) >= rows.length) columnIndex += 1;
      textColumn = columnIndex;
      cellText = [''];
      columnIndex += columnSpan;
      if (rowOfWidth === 0) rowOfWidth = rows.length;
      if (rowOfWidth === rows.length) tableWidth = columnIndex;
      else if (columnIndex > tableWidth) return null;
      cellCount += columnIndex - firstColumnOfCell;
      for (let column = textColumn; column < columnIndex; column += 1)
        lastRowOfColumns[column] = Math.max(lastRowOfColumns[column] ?? 0, rows.length - 1 + rowSpan);
    }
    if (cellCount > MAX_PASTED_HTML_TABLE_CELLS) return null;
  }
  let filledRows = rows.filter((row) => row.length > 0);
  return isTableClosed && !(filledRows.length === 2 && isEmptyTableFragment(filledRows[1]?.[0])) ? filledRows : null;
}
/** The plain text cut into the cells of the HTML table, when its words line up with them; a cell's list items may each start a line with a marker. */
export function cellsOfPlainTextByHtmlTable(plainText: string, htmlRows: HtmlTableRow[], isEachListItemApart: boolean): string[][] | null {
  let wordPattern = /\S+/g;
  const rows: string[][] = [];
  for (let htmlRow of htmlRows) {
    const row: string[] = [];
    for (let htmlCell of htmlRow) {
      let cellStart: number | null = null;
      let pieces = isEachListItemApart ? (htmlCell ?? []) : [(htmlCell ?? []).join('')];
      for (let [pieceIndex, piece] of pieces.entries()) {
        if (pieceIndex > 0) {
          let match = wordPattern.exec(plainText);
          if (match === null) return null;
          HTML_LIST_MARKER.lastIndex = match.index;
          if (!HTML_LIST_MARKER.test(plainText)) return null;
          cellStart ??= match.index;
          wordPattern.lastIndex = HTML_LIST_MARKER.lastIndex;
          if (wordPattern.lastIndex - cellStart > MAX_PASTED_HTML_CELL_SPAN) return null;
        }
        let cellLetters = piece.replaceAll(/\s+/g, '').toUpperCase();
        for (let index = 0; index < cellLetters.length; ) {
          let match = wordPattern.exec(plainText);
          let word = match?.[0].toUpperCase() ?? '';
          if (match === null || !cellLetters.startsWith(word, index)) return null;
          cellStart ??= match.index;
          if (wordPattern.lastIndex - cellStart > MAX_PASTED_HTML_CELL_SPAN) return null;
          index += word.length;
        }
      }
      row.push(cellStart === null ? '' : tidyPastedCellSpaces(plainText.slice(cellStart, wordPattern.lastIndex)));
    }
    rows.push(row);
  }
  return wordPattern.lastIndex === 0 || wordPattern.test(plainText) ? null : rows;
}
export function wasExecCommandHandled(ownerDocument: Document, commandName: string): boolean {
  let wasHandled = false;
  let onCommand = (event: Event) => {
    wasHandled = event.defaultPrevented;
  };
  ownerDocument.defaultView?.addEventListener(commandName, onCommand);
  try {
    ownerDocument.execCommand(commandName);
    return wasHandled;
  } finally {
    ownerDocument.defaultView?.removeEventListener(commandName, onCommand);
  }
}
export function readCutToken(clipboardData: ClipboardDataToRead | null): string | null {
  let cutToken = clipboardData?.getData(CUT_TOKEN_MIME) ?? '';
  return cutToken === '' ? null : cutToken;
}
export function readCopiedCellsText(clipboardData: ClipboardDataToRead | null): string | null {
  let cellsText = clipboardData?.getData(SHEETS_CELLS_MIME) ?? '';
  return cellsText === '' || isPastedTextTooLarge(cellsText) || CONTROL_OR_SURROGATE_CHAR_PATTERN.test(cellsText) ? null : cellsText;
}
export function readPasteOfAnotherProgram(
  clipboardData: ClipboardDataToRead | null,
  onTooLargeForFormatting?: () => void,
): CellsOfAnotherProgram | null {
  let html = clipboardData?.getData('text/html') ?? '';
  let plainText = clipboardData?.getData('text/plain') ?? '';
  if (html === '') return null;
  if (isPastedTextTooLarge(html) || isPastedTextTooLarge(plainText)) {
    if (isPasteBetterImported(html, plainText)) onTooLargeForFormatting?.();
    return null;
  }
  let compactTable = clipboardData?.getData(GOOGLE_SHEETS_COMPACT_TABLE_MIME) ?? '';
  return readCellsOfAnotherProgram(html, plainText, isPastedTextTooLarge(compactTable) ? '' : compactTable, onTooLargeForFormatting);
}
export function readTextWrittenFromCells(clipboardData: ClipboardDataToRead | null): PastedText | null {
  let typedText = clipboardData?.getData(TYPED_WITH_NUMBER_FORMATS_MIME) ?? '';
  if (typedText !== '') {
    let locale = clipboardData?.getData(LOCALE_OF_TEXTS_MIME) ?? '';
    return {
      text: typedText,
      isPlainText: false,
      pastedTextIs: 'writtenFromACell',
      localeOfTexts: localeOfTextsOrDefault(locale === '' ? null : locale),
    };
  }
  let html = clipboardData?.getData('text/html') ?? '';
  if (!isCopiedFromSheets(html)) return null;
  let plainText = clipboardData?.getData('text/plain') ?? '';
  return {
    text: !isPastedTextTooLarge(html) && !isPastedTextTooLarge(plainText) ? keepDaysReadAsOthersAsText(plainText, html) : plainText,
    isPlainText: true,
    pastedTextIs: 'writtenFromACell',
    localeOfTexts: localeOfTextsOrDefault(copiedCellsLocaleOf(html)),
  };
}
export function readPastedText(clipboardData: ClipboardDataToRead | null): PastedText {
  let fromCells = readTextWrittenFromCells(clipboardData);
  if (fromCells !== null) return fromCells;
  let html = clipboardData?.getData('text/html') ?? '';
  let plainText = clipboardData?.getData('text/plain') ?? '';
  let htmlTableRows =
    html !== '' && !isPastedTextTooLarge(html) && !isPastedTextTooLarge(plainText)
      ? parsePastedTableAlignedWithText(html, plainText)
      : null;
  return {
    text: htmlTableRows === null ? plainText : cellsToTsv(htmlTableRows),
    isPlainText: true,
    pastedTextIs: 'asTyped',
    localeOfTexts: null,
  };
}
export function pasteChosenFrom(clipboard: SheetClipboard, clipboardData: ClipboardDataToRead | null, plainOnly: boolean): PasteChosen {
  let chosenData = plainOnly && clipboardData !== null ? plainTextPartOf(clipboardData) : clipboardData;
  let keptOfLastPut = clipboard.keptOfLastPutAtPasteOf(chosenData);
  let pasted = readPastedText(chosenData);
  let formatting = {
    isTooLarge: false,
  };
  let ofAnotherProgram = readPasteOfAnotherProgram(chosenData, () => {
    formatting.isTooLarge = true;
  });
  return {
    kind: 'pasteChosen',
    cutToken: readCutToken(chosenData),
    copiedCellsAsText: readCopiedCellsText(chosenData),
    ...((chosenData?.getData(FORMULAS_LEFT_OUT_MIME) ?? '') !== '' && {
      areFormulasLeftOut: true,
    }),
    ofAnotherProgram,
    ...(formatting.isTooLarge && {
      isTooLargeForItsFormatting: true,
    }),
    valuesOfCopiedCells: keptOfLastPut?.valuesOfCopiedCells ?? null,
    ...pasted,
    ...(keptOfLastPut !== null && {
      text: keptOfLastPut.textWithNumbersWhole,
    }),
    ...(keptOfLastPut === null &&
      readTextWrittenFromCells(clipboardData) === null &&
      readPasteOfAnotherProgram(clipboardData) === null &&
      pasted.text === (chosenData?.getData('text/plain') ?? '') && {
        markdownIs: plainOnly ? 'wordsAlone' : 'read',
      }),
    ...(([...(clipboardData?.files ?? [])].some(({ type }) => type.startsWith('image/')) ||
      clipboardData?.getData('text/html').includes('src="data:image/') === true) && {
      bringsImage: true,
    }),
    localeOfTexts: chosenData === clipboardData ? pasted.localeOfTexts : (readTextWrittenFromCells(clipboardData)?.localeOfTexts ?? null),
  };
}
export function pasteOfLastPutHere(clipboard: SheetClipboard, pasteWhat: PasteAsked): PasteChosen | null {
  let lastPut = clipboard.lastPutHere();
  if (lastPut === null) return null;
  if (pasteWhat === 'all') return pasteChosenFrom(clipboard, lastPut, false);
  let valuesOfLastPut = clipboard.valuesOfLastPutHere();
  if (valuesOfLastPut === null) return null;
  return {
    ...pasteChosenFrom(clipboard, lastPut, true),
    valuesOfCopiedCells: valuesOfLastPut,
  };
}
export function createSheetClipboard(ownerDocument: Document | null = null, chartKeyPromise: Promise<string> | null = null): SheetClipboard {
  let chartKey: string | null = null;
  chartKeyPromise?.then((key) => {
    chartKey = key;
    return;
  });
  let clipboardDataOfCopy: DataTransfer | null = null;
  let isBrowserAskedForCells = false;
  let copiesMade = 0;
  let keptOfLastPut: KeptOfLastPut | null = null;
  let lastPutHere: Map<string, string> | null = null;
  const lastPutListeners = new Set<() => void>();
  let setLastPutHere = (entries: Map<string, string> | null) => {
    if (entries === lastPutHere) return;
    lastPutHere = entries;
    for (let listener of lastPutListeners) listener();
  };
  return {
    putOnClipboard(copied) {
      let {
        cutToken,
        copiedCellsAsText,
        valuesOfCopiedCells,
        textWithNumbersWhole,
        localeOfTexts,
        typed,
        text,
        html,
      } = copied;
      if (clipboardDataOfCopy === null) return setLastPutHere(null);
      const entries = new Map<string, string>();
      if (cutToken !== null) entries.set(CUT_TOKEN_MIME, cutToken);
      if (copiedCellsAsText !== null) entries.set(SHEETS_CELLS_MIME, copiedCellsAsText);
      if (copied.areFormulasLeftOut) entries.set(FORMULAS_LEFT_OUT_MIME, '-');
      if ((entries.set(TYPED_WITH_NUMBER_FORMATS_MIME, typed), localeOfTexts !== null))
        entries.set(LOCALE_OF_TEXTS_MIME, localeOfTexts);
      entries.set('text/plain', text);
      entries.set('text/html', html);
      let isNothingCopied = text === '' && html === '';
      if (isNothingCopied) entries.set(NOTHING_COPIED_MIME, '-');
      for (let [mimeType, data] of entries) clipboardDataOfCopy.setData(mimeType, data);
      keptOfLastPut = {
        text: normalizeLineEnds(text),
        textWithNumbersWhole,
        valuesOfCopiedCells,
      };
      setLastPutHere(isNothingCopied ? null : entries);
    },
    putChartOnClipboard(chart, chartTitle, drawPicture) {
      keptOfLastPut = null;
      let written = chartKey === null ? null : encodeChartForClipboard(chart, chartKey);
      if (written !== null) clipboardDataOfCopy?.setData(SHEETS_CHART_MIME, written);
      let text = cellsToTsv([[escapeClipboardCellText(chartTitle)]]);
      clipboardDataOfCopy?.setData('text/plain', text);
      let copiesAtPut = copiesMade;
      if (drawPicture !== undefined && written !== null && clipboardDataOfCopy !== null)
        writeChartToClipboard(
          drawPicture,
          {
            written,
            name: chartTitle,
            text,
          },
          () => copiesMade === copiesAtPut,
        );
    },
    chartAtPasteOf: (clipboardData) => decodeChartFromClipboard(chartCopiedOf(clipboardData), chartKey),
    keptOfLastPutAtPasteOf(clipboardData) {
      if (normalizeLineEnds(clipboardData?.getData('text/plain') ?? '') !== keptOfLastPut?.text) {
        keptOfLastPut = null;
        setLastPutHere(null);
      }
      return keptOfLastPut !== null && keptOfLastPut.text !== '' && holdsOnlyPlainText(clipboardData) ? keptOfLastPut : null;
    },
    duringCopy(clipboardData, copy) {
      setLastPutHere(null);
      copiesMade++;
      clipboardDataOfCopy = clipboardData;
      try {
        copy();
      } finally {
        clipboardDataOfCopy = null;
      }
    },
    askBrowserToCopyOrCutCells(commandName) {
      isBrowserAskedForCells = true;
      try {
        return ownerDocument !== null && wasExecCommandHandled(ownerDocument, commandName);
      } finally {
        isBrowserAskedForCells = false;
      }
    },
    isBrowserAskedForCells: () => isBrowserAskedForCells,
    lastPutHere() {
      const entries = lastPutHere;
      if (entries === null) return null;
      return {
        types: Array.from(entries.keys()),
        getData: (mimeType: string) => entries.get(mimeType) ?? '',
      };
    },
    whatLastPutHereHolds() {
      if (lastPutHere === null) return null;
      return lastPutHere.has(CUT_TOKEN_MIME) ? 'cutCells' : 'copiedCells';
    },
    valuesOfLastPutHere: () => (lastPutHere === null ? null : (keptOfLastPut?.valuesOfCopiedCells ?? null)),
    forgetLastPutHere: () => setLastPutHere(null),
    somethingElseCopiedHere() {
      copiesMade++;
      keptOfLastPut = null;
      setLastPutHere(null);
    },
    onLastPutHereChange(listener) {
      lastPutListeners.add(listener);
      return () => void lastPutListeners.delete(listener);
    },
  };
}
/** The cells of a pasted HTML table, cut from the plain text pasted with it, with each cell kept whole first and with its list items apart next. */
export function parsePastedTableAlignedWithText(html: string, plainText: string): string[][] | null {
  let htmlRows = /<table[\s>]/i.test(html) ? readPlainHtmlTable(html) : null;
  if (htmlRows === null) return null;
  return cellsOfPlainTextByHtmlTable(plainText, htmlRows, false) ?? cellsOfPlainTextByHtmlTable(plainText, htmlRows, true);
}

export function chartCopiedOf(clipboardData: ClipboardDataToRead | null): string {
  let written = clipboardData?.getData(SHEETS_CHART_MIME) ?? '';
  if (written !== '') return written;
  let [, writtenInHtml = ''] = CHART_IMG_IN_HTML.exec(clipboardData?.getData('text/html') ?? '') ?? [];
  try {
    return decodeURIComponent(writtenInHtml);
  } catch {
    return '';
  }
}

export function writeChartToClipboard(
  drawPicture: () => Promise<Blob | null>,
  chartCopied: ChartCopiedAsText,
  isCopyStillLatest: () => boolean,
): void {
  if (typeof ClipboardItem !== 'function') return;
  let startedAt = Date.now(),
    writeBefore = lastClipboardWrite,
    picture = (async (): Promise<PictureForClipboard> => {
      await writeBefore;
      let png = isCopyStillLatest() ? await drawPicture() : null,
        dataUrl = png === null ? null : await blobAsDataUrl(png),
        isInTime = isCopyStillLatest() && Date.now() - startedAt < CLIPBOARD_WAIT_MS[document.hasFocus() ? 'inPage' : 'onceLeft'];
      if (png === null || !isInTime) throw Error('no picture to copy');
      let markup = `<img ${CHART_IMG_ATTRIBUTE}="${encodeURIComponent(chartCopied.written)}" alt="${escapeHtmlChars(chartCopied.name)}" src="${String(dataUrl)}">`;
      return {
        png,
        markup,
      };
    })();
  lastClipboardWrite = Promise.race([
    picture.catch(() => {}),
    new Promise<void>((resolve) => void setTimeout(resolve, CLIPBOARD_WAIT_MS.inPage)),
  ]);
  let parts: Record<string, Promise<Blob>> = {
    'image/png': picture.then(({ png }) => png),
    'text/html': picture.then(({ markup }) => new Blob([markup], HTML_BLOB_TYPE)),
    'text/plain': picture.then(() => new Blob([chartCopied.text], TEXT_BLOB_TYPE)),
  };
  for (let part of Object.values(parts)) part.catch(() => {});
  let write = () => navigator.clipboard.write([new ClipboardItem(parts)]),
    writeOrRetry = () =>
      void write()
        .catch(() => picture.then(write))
        .catch(() => {});
  if (navigator.vendor.toLowerCase().startsWith('apple')) setTimeout(writeOrRetry);
  else writeOrRetry();
}

export function isEmptyDocsPaste(clipboardData: ClipboardDataToRead | null): boolean {
  let html = clipboardData?.getData('text/html') ?? '';
  return (
    clipboardData?.getData('text/plain').trim() === '' &&
    /docs-internal-guid-[\w-]{1,60}"[^<>]{0,1000}><span>(?:&nbsp;|\u00a0)<\/span>|data-clipservice-|\(figmeta\)/.test(html)
  );
}

export function listPasteAsText(clipboardData: ClipboardDataToRead | null): ClipboardDataToRead | null {
  let html = clipboardData?.getData('text/html') ?? '';
  if (clipboardData === null || !/<li[\s>]/i.test(html) || /<table[\s>]/i.test(html)) return clipboardData;
  let text = clipboardData
    .getData('text/plain')
    .replaceAll(/^\t+(\d{1,3})\t/gm, '$1. ')
    .replaceAll(/^\t+([•◦▪⁃]|\d{1,3}[.)])\t/gm, '$1 ');
  return {
    types: clipboardData.types,
    getData: (mimeType) => (mimeType === 'text/plain' ? text : clipboardData.getData(mimeType)),
  };
}

export function listenToPagePaste(
  pageWindow: Window,
  controller: Pick<SheetController, 'getView' | 'dispatch' | 'onceEventsAreFinished'>,
  clipboard: SheetClipboard,
): () => void {
  let takeAct = ({ key = '', keys = {}, text, html = '', isWritten }: EarlyInputAct) => {
      let { mode } = controller.getView(),
        entryText = mode.kind === 'editing' ? mode.text : null,
        isModifierHeld = keys.ctrlKey === !0 || keys.metaKey === !0,
        typeInCell = (typed: string) =>
          controller.dispatch({
            kind: 'editTextChanged',
            typingIn: 'cell',
            text: typed,
            caretAt: typed.length,
          });
      if (text !== void 0 && isWritten !== !0 && entryText === null) {
        let pasted = new DataTransfer();
        if ((pasted.setData('text/plain', text), html !== '')) pasted.setData('text/html', html);
        return controller.dispatch(pasteChosenFrom(clipboard, pasted, !1));
      }
      let typed = text ?? (!isModifierHeld && /^.$/u.test(key) ? key : null);
      if (typed !== null) return typeInCell((entryText ?? '') + typed);
      if (entryText !== null && key === 'Backspace') return typeInCell(dropLastGrapheme(entryText));
      return controller.dispatch({
        kind: 'keyPressed',
        key,
        isShiftHeld: keys.shiftKey === !0,
        isModifierHeld,
        isAltHeld: keys.altKey === !0,
        isRepeat: !1,
      });
    },
    actsTaken = Promise.resolve(),
    onEarlyInput = (event: Event) => {
      let detail: unknown = Reflect.get(event, 'detail');
      if (!isPagePasteEvent(detail) || controller.getView().viewOnlyBecause === 'editingPaused') return;
      event.preventDefault();
      let takeActs = async (): Promise<void> => {
        for (let act of detail.acts)
          if (act.at !== void 0) await detail.press(act);
          else controller.onceEventsAreFinished(() => takeAct(act));
      };
      actsTaken = actsTaken.then(takeActs).catch(() => {});
    };
  return (pageWindow.addEventListener('early-input', onEarlyInput), () => pageWindow.removeEventListener('early-input', onEarlyInput));
}
export const MAX_PASTED_HTML_TABLE_CELLS = 200000;
export const MAX_PASTED_HTML_CELL_SPAN = 250000;
export const HTML_TABLE_PART_TAGS = new Set('caption col colgroup tbody td tfoot th thead tr'.split(' '));
export const isHtmlOfOfficeProgram = (tagName: string, attributes: HtmlAttributes): boolean =>
  programOfHtmlTag(tagName, attributes) !== null || (tagName === 'meta' && /^(?:progid|generator)$/i.test(attributes.get('name') ?? ''));
export const MAX_PASTED_HTML_NODES = 200000;
export const isEmptyTableFragment = (pieces: string[] | undefined): boolean => !(pieces ?? []).some((piece) => /\S/.test(piece));
export let tidyPastedCellSpaces = (text: string): string =>
  text.replaceAll(
    /\s+/g,
    (spaces) =>
      /[\n\r]/.test(spaces)
        ? `
`
        : spaces.replaceAll(/[\t\u{a0}]/gu, ' '),
  );
export const HTML_LIST_MARKER = /(?<=^ *)(?:[•◦▪]|\d+\.|\[[ x]\])(?= )/my;
export const TYPED_WITH_NUMBER_FORMATS_MIME = 'application/x-sheets-typed-with-number-formats';
export const SHEETS_CELLS_MIME = 'application/x-sheets-cells';
export const LOCALE_OF_TEXTS_MIME = 'application/x-sheets-locale-of-texts';
export const NOTHING_COPIED_MIME = 'application/x-sheets-nothing';
export const CUT_TOKEN_MIME = 'application/x-sheets-cut-token';
export const FORMULAS_LEFT_OUT_MIME = 'application/x-sheets-formulas-left-out';
export const SHEETS_CHART_MIME = 'application/x-sheets-chart';

export const CHART_IMG_ATTRIBUTE = 'data-sheets-chart';
export const HTML_ATTRIBUTES_PATTERN = String.raw`(?:\s+[\w-]+="[^"]*"){0,8}`;
export const CHART_IMG_IN_HTML = new RegExp(
  `^(?:\\s*<(?:/?(?:html|head|body|meta)[^<>]*|!--StartFragment--)>){0,12}\\s*<img${HTML_ATTRIBUTES_PATTERN}\\s+${CHART_IMG_ATTRIBUTE}="([\\w%.-]{1,3000})"${HTML_ATTRIBUTES_PATTERN}\\s*/?>(?:\\s*<(?:/body|/html|!--EndFragment--)>){0,6}\\s*\\0?$`,
);

export const blobAsDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    let reader = new FileReader();
    (reader.addEventListener('load', () => resolve(typeof reader.result === 'string' ? reader.result : '')),
      reader.addEventListener('error', reject),
      reader.readAsDataURL(blob));
  });
export const escapeHtmlChars = (text: string): string => text.replaceAll(/[&<>"]/g, (char) => `&#${String(char.charCodeAt(0))};`);
export const HTML_BLOB_TYPE: BlobPropertyBag = {
  type: 'text/html',
};
export const TEXT_BLOB_TYPE: BlobPropertyBag = {
  type: 'text/plain',
};
export const CLIPBOARD_WAIT_MS = {
  inPage: 4000,
  onceLeft: 2000,
};
export let lastClipboardWrite: Promise<unknown> = Promise.resolve();
export const MAX_PASTED_TEXT_BYTES = 16777216;
export const isPastedTextTooLarge = (text: string): boolean => isOverByteLimit(text, MAX_PASTED_TEXT_BYTES);
export const CONTROL_OR_SURROGATE_CHAR_PATTERN = /[\p{Cc}\p{Cs}]/u;
export const GOOGLE_SHEETS_COMPACT_TABLE_MIME = 'application/x-vnd.google-spreadsheet-compact-table+json';
export const localeOfTextsOrDefault = (locale: string | null): string => locale ?? EN_US_LOCALE;
export const holdsOnlyPlainText = (clipboardData: ClipboardDataToRead | null): boolean =>
  clipboardData?.types.length === 1 && clipboardData.types[0] === 'text/plain';
export const plainTextPartOf = (clipboardData: ClipboardDataToRead): ClipboardDataToRead => ({
  types: clipboardData.types.filter((mimeType) => mimeType === 'text/plain'),
  getData: (mimeType: string) => (mimeType === 'text/plain' ? clipboardData.getData(mimeType) : ''),
});

export const isPagePasteEvent = (detail: unknown): detail is PagePasteEvent =>
  typeof detail === 'object' && detail !== null && 'acts' in detail && 'press' in detail;
