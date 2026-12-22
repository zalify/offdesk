/**
 * Moving the view to things on the board: fit the whole board, zoom to the
 * selection, go to an element or a section (a link to an element follows
 * it; Back returns), bring a box into view, and the board point at the
 * middle of the view (where new things go when nothing says otherwise).
 */

import { uiText } from '../i18n/locale.ts';
import {
  boardPages,
  centerCameraOn,
  elementBoundsWithTitle,
  elementsBounds,
  fitsInViewport,
  orderElementsForReading,
  pageOf,
  panCameraToReveal,
  rotatableSelection,
  unionBounds,
  type Box,
  type BoardElement,
  type ContainerElement,
  type ElementId,
  type ElementMeasures,
  type PageId,
  withoutLockedIdsUnlessAll,
} from '@openartifactsai/whiteboard-core';
import { boardToScreen, panBy, sameCamera, screenToBoard, type Point } from '../lib/camera.ts';
import { useBoard } from '../state/board.ts';
import { announce, selectionCountMessage } from './announce.ts';
import { PAGE_MESSAGES, switchPage } from './pages.ts';
import { useCamera } from '../state/camera.ts';
import { MAX_JUMP_BACK, useJump, type JumpView } from '../state/jump.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { fitTo, glideCamera, setCamera, stopCameraGlideAloud } from './viewport.ts';
import { useLastInput } from '../tools/pen-input.ts';

/** Most a selection is zoomed to (a small sticker should not fill the screen). */
const SELECTION_MAX_ZOOM = 2;

/** The bounds of elements as drawn, section titles included. */
export function contentBounds(elements: readonly BoardElement[], measures: ElementMeasures = currentMeasures()): Box | undefined {
  const titles = elements.filter((element) => element.type === 'container').map((element) => elementBoundsWithTitle(element, measures, true));
  return unionBounds([elementsBounds(elements, measures), ...titles].filter((box): box is Box => box !== undefined));
}

/** Fits the whole board in the view (an empty board centers on the origin at 100%). Back has nowhere left to go. */
export function fitBoard(): void {
  clearJumpBack();
  fitOpenPage();
}

/** Fits the view to what is on the open page, keeping the views Back returns to. */
export function fitOpenPage(): void {
  fitTo(contentBounds(useBoard.getState().board.content.elements) ?? null);
}

/** The sections that have a title, in reading order (outer sections before the ones inside them). */
export function titledSections(elements: readonly BoardElement[], measures: ElementMeasures = currentMeasures()): ContainerElement[] {
  return orderElementsForReading(
    elements.filter((element) => element.type === 'container' && element.text.trim() !== ''),
    measures,
  ) as ContainerElement[];
}

/** How long the ring around the element the view went to shows, ms. */
export const JUMP_FLASH_MS = 1400;

/** Told when a link points at an element that is no longer on the board. */
export const MISSING_LINK_TARGET_MESSAGE = uiText("That item isn't on this board anymore");

let flashTimer: ReturnType<typeof setTimeout> | undefined;
let flashSerial = 0;

/** Rings `id` briefly (see `state/jump.ts`). */
function flashElement(id: ElementId): void {
  clearTimeout(flashTimer);
  flashSerial += 1;
  useJump.setState({ flash: { id, serial: flashSerial } });
  flashTimer = setTimeout(() => useJump.setState({ flash: null }), JUMP_FLASH_MS);
}

/** Remembers `view` for Back (the same view twice in a row once). */
function pushJumpBack(view: JumpView): void {
  const back = useJump.getState().back;
  const last = back.at(-1);
  if (last !== undefined && last.page === view.page && sameCamera(last.camera, view.camera)) return;
  useJump.setState({ back: [...back, view].slice(-MAX_JUMP_BACK) });
}

/**
 * Takes the view to an element of the board: fitted with its title (never
 * past 100%), gliding unless `glide` is false, then rings it briefly. The
 * view it leaves is remembered for Back unless `back` is false. The
 * selection stays as it is. Returns `false` when the element is not on
 * the board.
 */
export function goToElement(id: ElementId, options: { glide?: boolean; back?: boolean } = {}): boolean {
  const { byId, whole, page } = useBoard.getState();
  const from: JumpView = { page, camera: useCamera.getState().camera };
  // An element on another page: that page opens first.
  if (!byId.has(id) && whole.content.elements.some((element) => element.id === id)) switchPage(pageOf(whole.content, id));
  const element = useBoard.getState().byId.get(id);
  const bounds = element ? contentBounds([element]) : undefined;
  if (!bounds) return false;
  if (options.back !== false) pushJumpBack(from);
  fitTo(bounds, { glide: options.glide !== false });
  flashElement(id);
  return true;
}

/**
 * Takes the view to every element of group `group` (opening their page
 * first) and selects them, as a link to the group does. Back returns to the
 * view left unless `back` is false. Returns `false` when no element is in
 * the group any more.
 */
export function goToGroup(group: string, options: { glide?: boolean; back?: boolean } = {}): boolean {
  const { whole, page } = useBoard.getState();
  const from: JumpView = { page, camera: useCamera.getState().camera };
  const first = whole.content.elements.find((element) => element.groups?.includes(group) === true);
  if (first === undefined) return false;
  const onPage = pageOf(whole.content, first.id);
  if (onPage !== page) switchPage(onPage);
  const members = useBoard.getState().board.content.elements.filter((element) => element.groups?.includes(group) === true);
  const bounds = contentBounds(members);
  if (bounds === undefined) return false;
  if (options.back !== false) pushJumpBack(from);
  fitTo(bounds, { glide: options.glide !== false });
  const picked = withoutLockedIdsUnlessAll(members, new Set(members.map((element) => element.id)));
  useSelection.getState().select([...picked]);
  announce(selectionCountMessage(picked.size));
  return true;
}

/**
 * Opens a page of the board as a link to it does: Back returns to the view
 * left (unless `back` is false). Returns whether the page is one of the board's.
 */
export function goToPage(page: PageId, options: { back?: boolean } = {}): boolean {
  const { page: open, whole } = useBoard.getState();
  const listed = boardPages(whole.content).find((each) => each.id === page);
  if (listed === undefined) return false;
  if (page === open) return true;
  const from: JumpView = { page: open, camera: useCamera.getState().camera };
  if (!switchPage(page)) return false;
  if (options.back !== false) pushJumpBack(from);
  announce(PAGE_MESSAGES.shown(listed.name));
  return true;
}

/** Glides the view to a section, its title included (see {@link goToElement}). */
export function goToSection(id: ElementId): void {
  if (useBoard.getState().byId.get(id)?.type === 'container') goToElement(id);
}

/** Glides back to the view the viewer last went to an element from. Returns whether there was one. */
export function jumpBack(): boolean {
  const back = useJump.getState().back;
  const view = back.at(-1);
  if (view === undefined) return false;
  useJump.setState({ back: back.slice(0, -1) });
  if (view.page === useBoard.getState().page) glideCamera(view.camera);
  else if (switchPage(view.page)) setCamera(view.camera);
  return true;
}

/** Forgets the views Back would return to. */
export function clearJumpBack(): void {
  if (useJump.getState().back.length > 0) useJump.setState({ back: [] });
}

/** Room kept below a selection for the turn knob (a finger or stylus turns from it), screen pixels. */
const TURN_KNOB_ROOM_PX = 58 + 22;

/** Zooms to the selected elements (leaving room for the turn knob when it shows). */
export function fitSelection(): void {
  const ids = new Set(useSelection.getState().ids);
  if (ids.size === 0) return;
  const elements = useBoard.getState().board.content.elements;
  const selected = elements.filter((element) => ids.has(element.id));
  const bounds = contentBounds(selected);
  const knob = useLastInput.getState().kind !== 'mouse' && rotatableSelection(elements, ids).items.length > 0;
  if (bounds) fitTo(bounds, { maxZoom: SELECTION_MAX_ZOOM, ...(knob ? { bottomRoom: TURN_KNOB_ROOM_PX } : {}) });
}

/** The view's size and the chrome insets, in the shape the core geometry takes. */
function viewGeometry() {
  const state = useCamera.getState();
  return { camera: state.camera, viewport: { w: state.width, h: state.height }, insets: { top: state.insets.top, bottom: state.insets.bottom } };
}

/**
 * Brings a board box into view: the least pan that shows it when it fits at
 * this zoom, else centered on it.
 */
export function revealBox(box: Box): void {
  const { camera, viewport, insets } = viewGeometry();
  setCamera(fitsInViewport(camera, box, viewport, insets) ? panCameraToReveal(camera, box, viewport, insets) : centerCameraOn(camera, box, viewport, insets));
}

export const VIEW_WORDS = {
  center: uiText('Center view here'),
  centered: uiText('View centered'),
} as const;

/** Glides the view so a board point is in the middle of what shows (clear of the chrome), then says so. */
export function centerViewOn(point: Point): void {
  const { camera, width, height, insets } = useCamera.getState();
  const at = boardToScreen(camera, point);
  const x = insets.left + (width - insets.left - insets.right) / 2;
  const y = insets.top + (height - insets.top - insets.bottom) / 2;
  stopCameraGlideAloud();
  glideCamera(panBy(camera, x - at.x, y - at.y), () => announce(VIEW_WORDS.centered));
}

/** Glides the view just far enough to show a board box (no centring, no zoom). */
export function glideToReveal(box: Box): void {
  const { camera, viewport, insets } = viewGeometry();
  glideCamera(panCameraToReveal(camera, box, viewport, insets));
}

/** Pans the least that shows `elements` when they fit in the view at this zoom; leaves the view as it is when they do not. */
export function revealIfFits(elements: readonly BoardElement[]): void {
  const bounds = contentBounds(elements);
  if (bounds === undefined) return;
  const { camera, viewport, insets } = viewGeometry();
  if (fitsInViewport(camera, bounds, viewport, insets)) setCamera(panCameraToReveal(camera, bounds, viewport, insets));
}

/** Brings elements into view. */
export function revealElements(elements: readonly BoardElement[]): void {
  const bounds = contentBounds(elements);
  if (bounds) revealBox(bounds);
}

/**
 * Brings elements into view in the middle of it, when they are not all in
 * view already (find moving to a match); in view, nothing moves.
 */
export function centreElementsIfHidden(elements: readonly BoardElement[]): void {
  const bounds = contentBounds(elements);
  if (!bounds) return;
  const { camera, viewport, insets } = viewGeometry();
  if (panCameraToReveal(camera, bounds, viewport, insets) === camera) return;
  setCamera(panCameraToReveal(centerCameraOn(camera, bounds, viewport, insets), bounds, viewport, insets));
}

/** The board point at the middle of the view (between the chrome insets). */
export function viewCenter(): Point {
  const state = useCamera.getState();
  return screenToBoard(state.camera, {
    x: state.insets.left + (state.width - state.insets.left - state.insets.right) / 2,
    y: state.insets.top + (state.height - state.insets.top - state.insets.bottom) / 2,
  });
}
