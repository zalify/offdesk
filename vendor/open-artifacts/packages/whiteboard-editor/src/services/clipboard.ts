/**
 * The board clipboard. {@link installClipboard} handles the page's copy,
 * cut and paste events:
 *
 * - Copy and cut write the selection (with what moves along) as plain text
 *   and as HTML carrying the elements, so another board can paste them.
 * - Paste of board elements lands them at the pointer (or the middle of the
 *   view), stepped off anything already there.
 * - Pasted text becomes a block, tab-separated text a table, an artifact
 *   address a link card, and a web address on a selected picture its link.
 * - Pasted picture and video files go to the file importer.
 * - A paste from another app is tidied first (see `lib/paste-tidy.ts`),
 *   for the board and for text fields alike; one carrying nothing usable
 *   is refused with a notice.
 *
 * Nothing happens while text is being typed or page text is selected; the
 * browser's own clipboard behavior applies there. Menu commands use
 * {@link copySelectionCommand} and {@link pasteFromMenu}, since a menu
 * cannot read the system clipboard.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  BOARD_CLIPBOARD_KIND,
  MAX_ELEMENT_SIZE,
  TABLE_LIMITS,
  TEXT_CUT_NOTICE,
  artifactClipboardAttributes,
  artifactClipboardHtml,
  arrowNeedsEndsMessage,
  boardClipboardCopy,
  boardClipboardPayload,
  clampElementText,
  clipboardTextIsFileNames,
  createElementId,
  elementLayoutBox,
  arrowsLeftHanging,
  elementsToCopy,
  embedAccessKeys,
  orderCopyForReading,
  pastedFormattedText,
  pastedGrid,
  pastedPieces,
  pastedStickyLines,
  plainPastedText,
  findFreePasteOffset,
  isElementLocked,
  isPastingCutItems,
  isUploadedBlobSource,
  anchorTitle,
  elementAnchorId,
  linkCardFromPaste,
  normalizeHttpUrl,
  normalizeImageHref,
  parseArtifactClipboardHtml,
  pasteElements,
  pastePlacementOffset,
  readBoardClipboardElements,
  selectionAsPlainText,
  stickersForPaste,
  tableFromPaste,
  stackedPastePieces,
  stickyNotesFromPaste,
  topLevelSelectedIds,
  wouldExceedElementLimit,
  type BoardClipboardCopy,
  type BoardElement,
  type PastedCut,
  type ElementId,
  type ImageElement,
  type ShapeElement,
  type TextElement,
  type LinkElement,
  type ElementMeasures,
  boardPageAnchor,
  boardPageAnchorId,
  boardPages,
  hasBlankText,
  textWithListPrefixes,
  withoutLockedIds,
  ridesHost,
  type ListedPage,
} from '@openartifactsai/whiteboard-core';
import { screenToBoard, visibleRect, type Point } from '../lib/camera.ts';
import { copyWithPicture } from '../lib/copy-picture.ts';
import { isBoardMediaFile } from '../lib/media.ts';
import { pastedPictureAlt, tidyPaste, type PastedFlavors } from '../lib/paste-tidy.ts';
import { RICH_TEXT_CLIPBOARD_TYPE } from '../lib/rich-clipboard.ts';
import { isPlatformPasteKey, pastingPlainText, watchPasteKeys } from '../lib/plain-paste.ts';
import { isApplePlatform, modKey } from '../lib/tools.ts';
import { resolveAssetUrl, storedLinkOf, thisBoardId } from '../elements/links.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { copyPickedTableLines, pasteIntoPickedTableLines } from './table-edits.ts';
import { pickedTableLines } from '../state/table-lines.ts';
import { addElements, boardElements, canEditBoard, deleteIds, editContent, ensureEditable, selectedElements, selectedIds, setImageLink, viewerAuthor } from './actions.ts';
import { NOTE_TEMPLATE_SIZE } from '../tools/place.ts';
import { offerEditMenuCommands, type EditMenuCommand } from '../lib/edit-menu.ts';
import { drawnHeight } from '../lib/drawn-height.ts';
import { BOARD_FULL_MESSAGE, CUT_MESSAGE, LOCK_MESSAGES, NOTHING_SELECTED_MESSAGE, addedMessage, announce, notify, pastedMessage, refuse } from './announce.ts';
import { revealElements, revealIfFits, viewCenter } from './navigation.ts';
import { roomForNewItem, type RoomPlacer } from './room.ts';
import { convertElementKind } from '../selection/kind-change.ts';
import { isChromePopupTarget, isTypingTarget } from './keyboard.ts';
import { clipboardMoved, copyPictureLater, markedCopyItems, type PictureCopy } from './copy-picture.ts';

/* ------------------------------------------------------------------------ */
/* Messages                                                                 */
/* ------------------------------------------------------------------------ */

/** Refusals of a pasted table over a limit. */
export const TABLE_PASTE_MESSAGES = {
  cells:
    uiFormat`A table holds at most ${TABLE_LIMITS.cells.toLocaleString('en-US')} cells, so nothing was pasted. Paste it in parts, as several tables.`,
  bytes: uiText('That is more than one table can hold, so nothing was pasted. Paste it in parts, as several tables.'),
} as const;

/** Why the menu's Paste cannot run: it only has what was copied here. */
export const INTERNAL_PASTE_ONLY_MESSAGE = uiText('This menu can only paste right after you copy or cut here.');

/** Said when the menu's Copy or Cut could not reach the clipboard. */
export function clipboardCommandFailedMessage(kind: 'copy' | 'cut'): string {
  return kind === 'cut' ? uiFormat`That could not be cut. Press ${modKey()}X instead.` : uiFormat`That could not be copied. Press ${modKey()}C instead.`;
}

/** The notice for pictures left out of a paste because they live in another board's store. */
export function leftOutMessage(count: number, videos: number): string {
  if (count === 1) {
    return videos === 0
      ? uiText('One image was left out. It lives in another board\u2019s asset store.')
      : uiText('One video was left out. It lives in another board\u2019s asset store.');
  }
  if (videos === 0) return uiFormat`${count} images were left out. They live in another board\u2019s asset store.`;
  if (videos === count) return uiFormat`${count} videos were left out. They live in another board\u2019s asset store.`;
  return uiFormat`${count} items were left out. They live in another board\u2019s asset store.`;
}

/* ------------------------------------------------------------------------ */
/* Pure helpers                                                             */
/* ------------------------------------------------------------------------ */

/** The step pasted items move by to stay clear of each other: 24 screen pixels, at least 24 board units. */
export function pasteStep(zoom: number): number {
  return Math.max(24, Math.round(24 / zoom));
}

/** Width of the block pasted text becomes. */
export const PASTED_TEXT_WIDTH = 280;

/**
 * The box pasted words would fill as a white rounded shape: 280 wide, tall
 * enough for about 30 characters a line, centered on `center`, the words
 * capped like any element's (compare with the input to see whether they were cut).
 */
function pastedTextBox(text: string, center: Point, id: ElementId): ShapeElement {
  const clamped = clampElementText(text);
  const lines = clamped.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 30)), 0);
  const w = PASTED_TEXT_WIDTH;
  const h = Math.min(MAX_ELEMENT_SIZE, Math.max(96, lines * 24 + 40));
  return { type: 'shape', id, kind: 'rounded', x: center.x - w / 2, y: center.y - h / 2, w, h, color: 'white', size: 'body', text: clamped };
}

/**
 * The text item pasted words become: the words of the box they would fill
 * as a shape, turned into text (wrapped when long), then centred on
 * `center` and stepped clear of `existing` like any paste.
 */
export function pastedTextItem(
  text: string,
  center: Point,
  existing: readonly BoardElement[],
  step: number,
  measures?: ElementMeasures,
  id: ElementId = createElementId(),
): TextElement {
  const box = pastedTextBox(text, center, id);
  const item = convertElementKind(box, 'text', box) as TextElement;
  const { dx, dy } = pastePlacementOffset([{ ...item, text: textWithListPrefixes(item.text) }], existing, center, step, measures);
  return { ...item, x: Math.round(item.x + dx), y: Math.round(item.y + dy) };
}

/** The board page pasted text links to (`#page-<id>`, or this board's address with it), when the page is there. */
export function pastedBoardPage(text: string): ListedPage | undefined {
  const id = boardPageAnchorId(storedLinkOf(text.trim()));
  return id === undefined ? undefined : boardPages(useBoard.getState().whole.content).find((page) => page.id === id);
}

/** True when pasted text is a single web address (the kind a picture can link to). */
export function isWebAddress(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}

/** What a paste event holds, as the board reads it. */
export type PasteKind = 'board' | 'files' | 'text' | 'none';

/**
 * Decides what a paste is: board elements (a payload in the HTML), files
 * (media files whose names are all the text says), text, or nothing.
 */
export function classifyPaste(input: { html: string; text: string; files: readonly { name: string; type: string }[] }): PasteKind {
  const payload = input.html === '' ? undefined : parseArtifactClipboardHtml(input.html);
  if (payload?.kind === BOARD_CLIPBOARD_KIND) return 'board';
  const media = input.files.filter(isBoardMediaFile);
  if (media.length > 0 && clipboardTextIsFileNames(input.files, input.text, input.html)) return 'files';
  if (input.text !== '') return 'text';
  return media.length > 0 ? 'files' : 'none';
}

/* ------------------------------------------------------------------------ */
/* State                                                                    */
/* ------------------------------------------------------------------------ */

/** The last copy made here, for the menu's Paste and for clipboards that drop the HTML. */
let lastCopy: BoardClipboardCopy | undefined;

/** The ids last cut, so pasting them back is a move (locks and groups kept). */
let cutIds: Set<ElementId> | undefined;
/** What the last cut left for its paste: its hanging arrows and its embeds' board access. */
let cutLeft: PastedCut = {};

/** True when the menu's Paste has something to paste. */
export function canPasteFromMenu(): boolean {
  return lastCopy !== undefined && lastCopy.data.length > 0;
}

/* ------------------------------------------------------------------------ */
/* Copy and cut                                                             */
/* ------------------------------------------------------------------------ */

/** What copying the selection puts on the clipboard: the copy, and the picture that follows it when there is one. */
interface SelectionCopy {
  copy: BoardClipboardCopy;
  picture?: PictureCopy;
}

/** What copying the selection puts on the clipboard; `undefined` (with a reason when there is one) when nothing can be copied. */
function copyOfSelection(cut = false): SelectionCopy | undefined {
  const selected = selectedIds();
  if (selected.size === 0) return undefined;
  const elements = boardElements();
  const measures = currentMeasures();
  // A cut leaves locked items (and the stickers on them) where they are.
  const copied = cut ? elementsToCopy(elements, withoutLockedIds(elements, selected), measures, true) : elementsToCopy(elements, selected, measures);
  if (copied.length === 0) {
    refuse(arrowNeedsEndsMessage('copy'));
    return undefined;
  }
  const carried = copyWithPicture(copied, selected, cut);
  const copy = boardClipboardCopy(carried.items, elements, measures);
  if (carried.picture === undefined) return { copy };
  // The picture is drawn after the event, a cut's items already gone: it keeps what it needs now.
  const payload = artifactClipboardAttributes(boardClipboardPayload(copy, thisBoardId()));
  return { copy, picture: { picture: carried.picture, words: copy.text, payload, items: copy.data, alone: carried.alone, keepsWords: carried.keepsWords, measures: new Map(measures) } };
}

/** Writes a copy into a clipboard event, then starts its picture; `false` when the event carries no clipboard. */
function writeCopy(event: ClipboardEvent, { copy, picture }: SelectionCopy): boolean {
  const data = event.clipboardData;
  if (!data) return false;
  try {
    data.setData('text/plain', copy.text);
    data.setData('text/html', artifactClipboardHtml(boardClipboardPayload(copy, thisBoardId()), copy.text, copy.html));
  } catch {
    return false;
  }
  lastCopy = copy;
  copyPictureLater(picture);
  return true;
}

/** Whether the selection may be cut: refuses on a read-only board and when all of it is locked. */
function mayCut(): boolean {
  if (!ensureEditable()) return false;
  const selected = selectedElements();
  if (selected.length === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  if (selected.every(isElementLocked)) return refuse(LOCK_MESSAGES.why);
  return true;
}

/** Removes what was just cut and remembers it, so pasting it back is a move. */
function finishCut(copy: BoardClipboardCopy): void {
  const left: PastedCut = { hanging: arrowsLeftHanging(boardElements(), copy.data), access: embedAccessKeys(copy.data) };
  deleteIds(selectedIds(), CUT_MESSAGE);
  cutIds = new Set(copy.data.map((element) => element.id));
  cutLeft = left;
}

/**
 * Runs the browser's copy command with a one-shot listener that writes
 * `write` into the event (menus cannot write the clipboard otherwise).
 * Focus returns where it was. `true` when the listener ran and wrote.
 */
function copyThroughCommand(text: string, write: (event: ClipboardEvent) => boolean): boolean {
  if (typeof document === 'undefined') return false;
  let wrote = false;
  const listener = (event: ClipboardEvent): void => {
    event.preventDefault();
    wrote = write(event);
  };
  const active = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text === '' ? ' ' : text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  area.style.pointerEvents = 'none';
  document.body.append(area);
  area.select();
  document.addEventListener('copy', listener, { capture: true, once: true });
  try {
    document.execCommand('copy');
  } catch {
    /* The command is unavailable: reported below. */
  }
  document.removeEventListener('copy', listener, { capture: true });
  area.remove();
  if (active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true });
  return wrote;
}

/** The menu's Copy or Cut: puts the selection on the clipboard (and removes it for Cut). */
export function copySelectionCommand(kind: 'copy' | 'cut'): boolean {
  cutIds = undefined;
  cutLeft = {};
  if (kind === 'cut' && !mayCut()) return false;
  const selection = copyOfSelection(kind === 'cut');
  if (!selection) return false;
  if (!copyThroughCommand(selection.copy.text, (event) => writeCopy(event, selection))) return refuse(clipboardCommandFailedMessage(kind));
  if (kind === 'cut') finishCut(selection.copy);
  else announce(uiText('Copied'));
  return true;
}

/** Copies the selection's words as plain text (texts and labels, link addresses, tables as TSV). */
export function copySelectionAsText(): boolean {
  const selected = selectedElements();
  if (selected.length === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  const text = selectionAsPlainText(orderCopyForReading(selected, currentMeasures()));
  if (text.trim() === '') return refuse(uiText('There is no text to copy'));
  const copied = copyThroughCommand(text, (event) => {
    if (!event.clipboardData) return false;
    event.clipboardData.setData('text/plain', text);
    return true;
  });
  if (!copied) return refuse(clipboardCommandFailedMessage('copy'));
  announce(uiText('Copied as text'));
  return true;
}

/* ------------------------------------------------------------------------ */
/* Paste                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Hands pasted files to the file importer, loaded on first use (it pulls in
 * the toast kit, which the clipboard's pure helpers do not need).
 */
async function insertMediaFiles(files: readonly File[], at?: Point, place?: RoomPlacer): Promise<void> {
  const { insertFiles } = await import('./files.ts');
  await insertFiles(files, at, place);
}

/**
 * Where pasted pictures go: when the clipboard holds just them (no words
 * but their names or a link), at the pointer, each further one a step
 * down and to the right; otherwise, or with no pointer on the board, where
 * there is room beside the selection or in view.
 */
function pastedMediaPlacer(files: readonly File[], text: string, html: string): RoomPlacer {
  const at = clipboardTextIsFileNames(files, text, html) ? pointerOnBoard() : undefined;
  if (at === undefined) return roomForNewItem;
  const step = pasteStep(useCamera.getState().camera.zoom);
  const elements = useBoard.getState().board.content.elements;
  return (size, placed) => {
    const probe: ImageElement = { type: 'image', id: createElementId(), src: '', x: 0, y: 0, ...size };
    const { dx, dy } = pastePlacementOffset([probe], elements, { x: at.x + placed.length * step, y: at.y + placed.length * step }, step, currentMeasures());
    return { x: dx + size.w / 2, y: dy + size.h / 2 };
  };
}

/** How long a menu's point waits for the paste that closed the menu, in milliseconds. */
const MENU_PASTE_POINT_LIFE = 2000;

/** Where a menu opened by a right-click was, held for the paste its paste key closed it for. */
let menuPastePoint: { at: Point; time: number } | undefined;

/** What open menus do when the paste key is pressed in them. */
const pasteKeyClosers = new Set<() => void>();

/**
 * While an open menu offers Paste, the paste key closes it (`close`) so the
 * paste reaches the board. Returns a function that stops.
 */
export function closeOnPasteKey(close: () => void): () => void {
  pasteKeyClosers.add(close);
  return () => {
    pasteKeyClosers.delete(close);
  };
}

/** Holds `at` (a board point) as where the paste that follows lands, unless the pointer moves first. */
export function holdMenuPastePoint(at: Point): void {
  menuPastePoint = { at, time: performance.now() };
}

/** The board point under the pointer, or where a right-click menu closed for this paste was. */
function pointerOnBoard(): Point | undefined {
  if (menuPastePoint !== undefined && performance.now() - menuPastePoint.time < MENU_PASTE_POINT_LIFE) return menuPastePoint.at;
  const { camera, pointer } = useCamera.getState();
  return pointer ? screenToBoard(camera, pointer) : undefined;
}

/** The board point under the pointer (or where a right-click menu closed for this paste was), else the middle of the view. */
function pointerOrCenter(): Point {
  return pointerOnBoard() ?? viewCenter();
}

/** True when an uploaded source can be fetched from this board's store. */
async function reachable(src: string): Promise<boolean> {
  try {
    const response = await fetch(resolveAssetUrl(src), { credentials: 'same-origin' });
    response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

/** Splits pasted items into those this board can show and the pictures whose uploads live elsewhere. */
async function withoutForeignUploads(items: readonly BoardElement[]): Promise<{ kept: BoardElement[]; left: BoardElement[] }> {
  const uploads = items.filter((item) => item.type === 'image' && (isUploadedBlobSource(item.src) || item.video !== undefined));
  if (uploads.length === 0 || typeof fetch === 'undefined') return { kept: [...items], left: [] };
  const checks = await Promise.all(
    uploads.map(async (item) => {
      if (item.type !== 'image') return true;
      const sources = [item.src, item.video].filter((src): src is string => src !== undefined && isUploadedBlobSource(src));
      return (await Promise.all(sources.map(reachable))).every(Boolean);
    }),
  );
  const leftIds = new Set(uploads.filter((_, index) => !checks[index]).map((item) => item.id));
  return { kept: items.filter((item) => !leftIds.has(item.id)), left: items.filter((item) => leftIds.has(item.id)) };
}

/**
 * Pastes board elements centered on `at` (default: the pointer or the
 * middle of the view). `imageFile` is a picture that came along on the
 * clipboard: it is pasted instead when the elements are just that picture
 * from another board. `from` is the board they were copied from (its
 * artifact id), so links to elements left there keep pointing at them.
 */
export async function pasteBoardElements(items: readonly BoardElement[], at?: Point | null, imageFile?: File, from: string | undefined = thisBoardId()): Promise<boolean> {
  const cut = cutIds;
  const fromCut = cutLeft;
  cutIds = undefined;
  cutLeft = {};
  if (items.length === 0 || !ensureEditable()) return false;
  const center = at ?? pointerOrCenter();
  const { kept, left } = await withoutForeignUploads(items);
  const leftVideos = left.filter((item) => item.type === 'image' && item.video !== undefined).length;
  if (left.length === 1 && leftVideos === 0 && imageFile !== undefined && kept.every(ridesHost)) {
    await insertMediaFiles([imageFile], center);
    return true;
  }
  if (left.length > 0) notify(leftOutMessage(left.length, leftVideos));
  if (kept.length === 0) return false;

  const measures = currentMeasures();
  const step = pasteStep(useCamera.getState().camera.zoom);
  const existing = boardElements();
  const placed = pastePlacementOffset(kept, existing, center, step, measures);
  const free = findFreePasteOffset(kept, existing, placed, step, measures);
  let newIds: ElementId[] = [];
  const here = thisBoardId();
  editContent(
    (content) => {
      const asMove = isPastingCutItems(kept, cut, content.elements);
      const boards = { ...(from !== undefined ? { from } : {}), ...(here !== undefined ? { here } : {}) };
      const result = pasteElements(content, stickersForPaste(kept, cut, content.elements, viewerAuthor().id, measures), free.dx, free.dy, asMove, boards, asMove ? fromCut : {});
      newIds = result.newIds;
      return result.content;
    },
    { label: uiText('Paste') },
  );
  if (newIds.length === 0) return refuse(BOARD_FULL_MESSAGE);
  const elements = boardElements();
  const top = topLevelSelectedIds(elements, new Set(newIds), measures);
  useSelection.getState().select([...top]);
  announce(pastedMessage(top.size));
  const added = new Set(newIds);
  revealElements(elements.filter((element) => added.has(element.id)));
  return true;
}

/** The menu's Paste: pastes what was last copied or cut here, at `at` (default: the pointer or the view). */
export function pasteFromMenu(at?: Point | null): boolean {
  if (!ensureEditable()) return false;
  if (!lastCopy || lastCopy.data.length === 0) return refuse(INTERNAL_PASTE_ONLY_MESSAGE);
  void pasteBoardElements(lastCopy.data, at);
  return true;
}

/** True when the selected picture is on screen, unlocked, and may take a pasted web link. */
function linkablePicture(): (BoardElement & { type: 'image' }) | undefined {
  const selected = selectedElements();
  const [only] = selected;
  if (selected.length !== 1 || only?.type !== 'image' || only.video !== undefined || only.sketch !== undefined || only.href !== undefined || isElementLocked(only)) return undefined;
  const box = elementLayoutBox(only, currentMeasures());
  const { camera, width, height } = useCamera.getState();
  const view = visibleRect(camera, width, height);
  const onScreen = box !== undefined && box.x < view.x + view.w && box.x + box.w > view.x && box.y < view.y + view.h && box.y + box.h > view.y;
  return onScreen ? only : undefined;
}

/**
 * Pastes text: a link on a selected picture becomes its link; otherwise a
 * link to an element of this board or to an artifact (an address, or a
 * page URL of the Shell) becomes a link card, tab-separated rows a table,
 * and anything else a block of text in the middle of the view, keeping
 * the formatting of words copied from a text here (`own`, stored text)
 * or read from another app's `html` or Markdown (with ⇧⌘V, every
 * character as typed).
 */
export function pasteText(text: string, html = '', own = '', fromThisApp = false): boolean {
  if (!ensureEditable()) return false;
  // Words copied from a text here stand for the paste, even for a plain paste.
  const read = own !== '' ? own : text;
  const picture = linkablePicture();
  const stored = storedLinkOf(read.trim());
  const ours = normalizeImageHref(stored) !== undefined && !isWebAddress(stored);
  if (picture && (ours || isWebAddress(read))) {
    const href = ours ? stored : normalizeHttpUrl(read.trim());
    if (href !== undefined) return setImageLink(picture.id, href);
  }
  const content = useBoard.getState().board.content;
  if (wouldExceedElementLimit(useBoard.getState().whole.content)) return refuse(BOARD_FULL_MESSAGE);
  const at = pointerOrCenter();
  const step = pasteStep(useCamera.getState().camera.zoom);
  const measures = currentMeasures();
  // Words copied from a text here count as this app's own, as a copy from another artifact does.
  const fromHere = fromThisApp || own !== '';
  const grid = pastedGrid(read, html, fromHere);
  // A list copied from a word processor is not a table, unless its HTML holds one.
  const table = grid === undefined && html.includes('mso-list:') ? undefined : tableFromPaste(read, content.elements, at, step, measures, grid);
  if (typeof table === 'string') return refuse(TABLE_PASTE_MESSAGES[table]);
  const plain = pastingPlainText();
  // Stickies copied from another whiteboard app: a grid of notes, one for each.
  const stickies = !fromHere && !plain ? pastedStickyLines(read, html) : undefined;
  if (stickies !== undefined) {
    const notes = stickyNotesFromPaste(stickies, content.elements, at, step, NOTE_TEMPLATE_SIZE, measures);
    if (wouldExceedElementLimit(useBoard.getState().whole.content, notes.els.length)) return refuse(BOARD_FULL_MESSAGE);
    if (!addElements(notes.els, uiText('Paste'))) return false;
    announce(pastedMessage(notes.els.length));
    if (notes.cut) notify(TEXT_CUT_NOTICE);
    return true;
  }
  // Words with tables among them: the words and tables stacked as separate items.
  const pieces = table === undefined && !fromHere ? pastedPieces(read, html, !plain) : undefined;
  const stack = pieces && stackedPastePieces(pieces, content.elements, at, step, measures, drawnHeight);
  if (typeof stack === 'string') return refuse(TABLE_PASTE_MESSAGES[stack]);
  if (stack !== undefined) {
    if (wouldExceedElementLimit(useBoard.getState().whole.content, stack.els.length)) return refuse(BOARD_FULL_MESSAGE);
    if (!addElements(stack.els, uiText('Paste table'))) return false;
    announce(addedMessage('table'));
    if (stack.cut) notify(TEXT_CUT_NOTICE);
    return true;
  }
  const words = !plain && own !== '' ? own : plain ? plainPastedText(text) : (pastedFormattedText(text, html) ?? read);
  if (table === undefined && hasBlankText({ text: clampElementText(words) })) return false;
  const element: BoardElement = pastedCard(stored, content.elements, at, step, measures) ?? table?.el ?? pastedTextItem(words, at, content.elements, step, measures);
  const label = element.type === 'link' ? uiText('Paste link') : element.type === 'table' ? uiText('Paste table') : uiText('Paste text');
  if (!addElements([element], label)) return false;
  announce(addedMessage(element.type));
  revealIfFits([element]);
  const cut = element.type === 'text' ? element.text !== words : element.type === 'table' && table !== undefined && table.cut;
  if (cut) notify(TEXT_CUT_NOTICE);
  return true;
}

/** The card pasted text becomes: a page card for a link to one of the board's pages, else a link card for an artifact address or a link to an item. */
function pastedCard(stored: string, existing: readonly BoardElement[], at: Point, step: number, measures?: ElementMeasures): LinkElement | undefined {
  const page = pastedBoardPage(stored);
  if (page !== undefined) {
    const card: LinkElement = { type: 'link', id: createElementId(), x: 0, y: 0, href: boardPageAnchor(page.id), look: 'page' };
    const { dx, dy } = pastePlacementOffset([card], existing, at, step, measures);
    return { ...card, x: Math.round(dx), y: Math.round(dy) };
  }
  const anchored = elementAnchorId(stored);
  const target = anchored === undefined ? undefined : useBoard.getState().byId.get(anchored);
  return linkCardFromPaste(stored, existing, at, step, measures, target === undefined ? undefined : anchorTitle(target));
}

/* ------------------------------------------------------------------------ */
/* Install                                                                  */
/* ------------------------------------------------------------------------ */

/** True when the page has selected text of its own (the browser copies it). */
function hasPageTextSelection(): boolean {
  const selection = typeof document === 'undefined' ? null : document.getSelection();
  return selection !== null && !selection.isCollapsed;
}

/** True when a clipboard event belongs to text, not to the board. */
function belongsToText(event: Event): boolean {
  return isTypingTarget(event.target) || isChromePopupTarget(event.target) || useSelection.getState().editing !== null;
}

/** What the board says when a paste brings nothing it can use. */
export const NOTHING_TO_PASTE_MESSAGE = uiText('That app didn\u2019t share anything to paste. Try a screenshot instead.');

/** Whether a menu, list or modal dialog is open over the board. */
function popupOpen(): boolean {
  return document.querySelector('[role="menu"], [role="listbox"], [role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

/**
 * Tidies a paste from another app before the board or a text field reads
 * it: refuses one that carries nothing usable, else puts the tidied
 * flavors in place of the event's own (always when a picture came with
 * a description, so the board reads the very file it was noted on).
 * Pastes into inputs, the open artifacts' own clipboard (a board's or a
 * text field's) and pastes on a board that cannot be changed are left
 * alone.
 */
function tidyPasteEvent(event: ClipboardEvent): void {
  const data = event.clipboardData;
  if (data === null || event.defaultPrevented || !canEditBoard() || popupOpen()) return;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  const pasted: PastedFlavors = { text: data.getData('text/plain'), html: data.getData('text/html'), files: [...data.files] };
  if (data.types.includes(RICH_TEXT_CLIPBOARD_TYPE) || (pasted.html !== '' && parseArtifactClipboardHtml(pasted.html) !== undefined)) return;
  const inText = event.target instanceof HTMLElement && event.target.isContentEditable;
  const tidied = tidyPaste(pasted, pastingPlainText(), inText);
  if (tidied === 'nothing') {
    event.preventDefault();
    refuse(NOTHING_TO_PASTE_MESSAGE);
  }
  const kept = tidied === 'nothing' ? { text: '', html: '', files: [] } : tidied;
  const described = kept.files.some((file) => pastedPictureAlt(file) !== undefined);
  if (!described && kept.text === pasted.text && kept.html === pasted.html && kept.files.length === pasted.files.length) return;
  const replaced = new DataTransfer();
  for (const file of kept.files) replaced.items.add(file);
  if (kept.text !== '') replaced.setData('text/plain', kept.text);
  if (kept.html !== '') replaced.setData('text/html', kept.html);
  Object.defineProperty(event, 'clipboardData', { value: replaced });
}

/** Pastes picture and video files while text is being typed: they go on the board, the text stays as it is. */
export function pasteFilesFromText(files: readonly File[]): void {
  const media = files.filter(isBoardMediaFile);
  if (media.length > 0 && canEditBoard()) void insertMediaFiles(media, undefined, roomForNewItem);
}

/** Installs the board's copy, cut and paste handling; returns a function that removes it. */
export function installClipboard(): () => void {
  if (typeof document === 'undefined') return () => {};

  const onCopy = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || belongsToText(event) || hasPageTextSelection()) return;
    cutIds = undefined;
    cutLeft = {};
    if (pickedTableLines() !== null && copyPickedTableLines(event, false)) {
      lastCopy = undefined;
      return;
    }
    const selection = copyOfSelection();
    if (!selection) return;
    event.preventDefault();
    writeCopy(event, selection);
  };

  const onCut = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || belongsToText(event) || hasPageTextSelection()) return;
    cutIds = undefined;
    cutLeft = {};
    if (pickedTableLines() !== null && copyPickedTableLines(event, true)) {
      lastCopy = undefined;
      return;
    }
    if (selectedIds().size === 0) return;
    event.preventDefault();
    if (!mayCut()) return;
    const selection = copyOfSelection(true);
    if (selection && writeCopy(event, selection)) finishCut(selection.copy);
  };

  const onPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || belongsToText(event) || !canEditBoard()) return;
    if (pasteIntoPickedTableLines(event)) return;
    const data = event.clipboardData;
    if (!data) return;
    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    const files = [...data.files];
    const payload = html === '' ? undefined : parseArtifactClipboardHtml(html);
    if (payload !== undefined && payload.kind !== BOARD_CLIPBOARD_KIND) {
      // A copy from another kind of artifact: its pictures unless its words hold a table, else its words.
      const media = files.filter(isBoardMediaFile);
      if (media.length > 0 && pastedGrid(text, html, true) === undefined) {
        event.preventDefault();
        void insertMediaFiles(media, undefined, pastedMediaPlacer(files, text, html));
        return;
      }
      if (text.trim() === '') return;
      event.preventDefault();
      pasteText(text, html, '', true);
      return;
    }
    if (payload !== undefined) {
      event.preventDefault();
      const picture = files.find((file) => file.type.startsWith('image/'));
      void pasteBoardElements(readBoardClipboardElements(payload.data), null, picture, payload.from);
      return;
    }
    // The picture of a copy made here that stands for its items: the items themselves.
    const marked = html === '' ? undefined : markedCopyItems(html);
    if (marked !== undefined) {
      event.preventDefault();
      void pasteBoardElements(marked, null, files.find((file) => file.type.startsWith('image/')));
      return;
    }
    // Some clipboards keep only the text: a copy made here pastes as elements still.
    if (lastCopy !== undefined && lastCopy.text !== '' && text === lastCopy.text && files.length === 0) {
      event.preventDefault();
      void pasteBoardElements(lastCopy.data);
      return;
    }
    const kind = classifyPaste({ html, text, files });
    if (kind === 'files') {
      event.preventDefault();
      void insertMediaFiles(files.filter(isBoardMediaFile), undefined, pastedMediaPlacer(files, text, html));
      return;
    }
    if (kind === 'text') {
      event.preventDefault();
      pasteText(text, html, data.getData(RICH_TEXT_CLIPBOARD_TYPE));
    }
  };

  // The Edit menu's Copy and Cut while items are picked, and its Paste on a board that can change.
  const offers = (command: EditMenuCommand, event: Event): boolean => {
    if (belongsToText(event) || popupOpen()) return false;
    if (command === 'paste') return canEditBoard();
    return !hasPageTextSelection() && selectedIds().size > 0 && (command === 'copy' || canEditBoard());
  };
  const stopOfferingEditMenu = offerEditMenuCommands(document, offers);
  // Any key or pointer forgets a menu's point; the paste key then closes the menus that offer Paste.
  const apple = isApplePlatform();
  const forgetMenuPoint = (): void => {
    menuPastePoint = undefined;
  };
  const onKeyDownCapture = (event: KeyboardEvent): void => {
    forgetMenuPoint();
    if (!event.repeat && isPlatformPasteKey(event, apple)) for (const close of [...pasteKeyClosers]) close();
  };
  window.addEventListener('keydown', onKeyDownCapture, true);
  window.addEventListener('pointermove', forgetMenuPoint, true);
  window.addEventListener('pointerdown', forgetMenuPoint, true);
  const stopWatchingPasteKeys = watchPasteKeys(window);
  window.addEventListener('paste', tidyPasteEvent, true);
  // Any copy or cut in the page, the board's own included, drops a picture still being drawn for an earlier one.
  document.addEventListener('copy', clipboardMoved, true);
  document.addEventListener('cut', clipboardMoved, true);
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCut);
  document.addEventListener('paste', onPaste);
  return () => {
    stopOfferingEditMenu();
    window.removeEventListener('keydown', onKeyDownCapture, true);
    window.removeEventListener('pointermove', forgetMenuPoint, true);
    window.removeEventListener('pointerdown', forgetMenuPoint, true);
    stopWatchingPasteKeys();
    window.removeEventListener('paste', tidyPasteEvent, true);
    document.removeEventListener('copy', clipboardMoved, true);
    document.removeEventListener('cut', clipboardMoved, true);
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCut);
    document.removeEventListener('paste', onPaste);
  };
}
