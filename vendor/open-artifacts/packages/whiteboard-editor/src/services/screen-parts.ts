/**
 * Picking one part of a screen sketch: the boxes, fields, buttons and
 * pictures it draws. Enter (or a double-click) on the selected screen picks
 * a part; Enter goes into a part that holds others, Escape back out to the
 * part around it and then to the whole screen. A picked part can be moved
 * with the arrow keys and hidden or shown; both are written into the
 * screen's markup (its inline `translate` and `visibility`), each as an
 * undo step of its own that undoes only that part. The pick shares the
 * selection store's `layer` with a drawing's layers.
 */

import { useMemo } from 'react';
import {
  drawingPlacement,
  elementTurn,
  findScreenPart,
  hideScreenPart,
  hitSlop,
  isElementLocked,
  isScreenPartRefusal,
  listedScreenParts,
  moveScreenPart,
  normalizeElement,
  screenPartEdit,
  screenPartHolder,
  screenPartOpen,
  screenParts,
  screenPartsAt,
  screenPartTagEdit,
  type BoardElement,
  type ElementId,
  type ImageElement,
  type ScreenPart,
  type ScreenPartEdit,
  type ScreenPartRef,
  type ScreenPartRefusal,
  type ScreenParts,
} from '@openartifactsai/whiteboard-core';
import { focusBoardHome, isInSelectionBar } from '../elements/embed-control.ts';
import type { Point } from '../lib/camera.ts';
import { LAYER_EDIT_LABELS, LAYER_MESSAGES, LAYER_REENTRY_GRACE_MS, drawingPointAt, drawingSlop, layerHiddenEndedMessage, layerSelectedMessage, layerShownMessage } from '../lib/layer-picking.ts';
import { PART_MOVE_LABEL, SCREEN_LAYER_MESSAGES, partMovedMessage, partWayOf, screenPartName, type PartWay } from '../lib/screen-parts.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection, type PickedLayer } from '../state/selection.ts';
import { useTool, type ToolState } from '../state/tool.ts';
import { canEditBoard, patchElements } from './actions.ts';
import { LOCKED_MESSAGE, announce, notify, refuse } from './announce.ts';
import { beginLayerStep, layerEditAllowed, noteLayerHidden, noteLayerWrite, refuseLayerEdit, seedLayerStep } from './drawing-layers.ts';

/** A screen sketch with parts to pick. */
export interface ScreenScene {
  element: ImageElement;
  markup: string;
  /** The width it is drawn at. */
  width: number;
  /** Its drawing's size. */
  size: readonly [number, number];
  screen: ScreenParts;
  /** The parts its Layers list shows, in reading order. */
  listed: readonly ScreenPart[];
}

function readScene(element: ImageElement): ScreenScene | undefined {
  if (element.sketch === undefined || element.sketchAt === undefined) return undefined;
  const screen = screenParts(element.sketch, element.sketchAt.w);
  if (screen === undefined || screen.parts.length === 0) return undefined;
  return { element, markup: element.sketch, width: element.sketchAt.w, size: [screen.w, screen.h], screen, listed: listedScreenParts(screen) };
}

const scenes = new WeakMap<ImageElement, ScreenScene | null>();

/** The element as a screen sketch with parts, if it is one. */
export function screenScene(element: BoardElement | undefined): ScreenScene | undefined {
  if (element?.type !== 'image' || element.sketch === undefined) return undefined;
  let scene = scenes.get(element);
  if (scene === undefined) {
    scene = readScene(element) ?? null;
    scenes.set(element, scene);
  }
  return scene ?? undefined;
}

/** The parts at a part's level: those offered first, or those in the same part. */
function levelOf(screen: ScreenParts, part: ScreenPart): readonly ScreenPart[] {
  return screen.parts.includes(part) || part.up === undefined ? screen.parts : screen.every.filter((other) => other.up === part.up && other.empty !== true);
}

/** The parts right inside a part. */
function insideOf(screen: ScreenParts, part: ScreenPart): ScreenPart[] {
  return screen.every.filter((other) => other.up === part.n && other.empty !== true);
}

/** The part picked now, with where it stands. */
export interface PickedScreenPart {
  scene: ScreenScene;
  part: ScreenPart;
  /** The part it is in, when it is not one of the parts offered first. */
  holder?: ScreenPart;
  /** The parts at its level. */
  level: readonly ScreenPart[];
  /** Its place among the shown parts at its level, from 1. */
  nth: number;
  of: number;
  /** The only shown part, with nothing around it: it can't be hidden. */
  alone: boolean;
}

function refOf(part: ScreenPart): ScreenPartRef {
  return { n: part.n, key: part.key };
}

function standing(scene: ScreenScene, part: ScreenPart): PickedScreenPart {
  const holder = screenPartHolder(scene.screen, part);
  const level = levelOf(scene.screen, part);
  const shown = level.filter((other) => !other.hidden);
  return { scene, part, ...(holder !== undefined ? { holder } : {}), level, nth: shown.indexOf(part) + 1, of: shown.length, alone: holder === undefined && shown.length === 1 };
}

/** What `pick` names on `element`, while it can still be worked on. */
export function resolvePickedPart(pick: PickedLayer | null, element: BoardElement | undefined, editable: boolean = canEditBoard()): PickedScreenPart | undefined {
  if (pick === null || element?.id !== pick.el || !editable || isElementLocked(element)) return undefined;
  const scene = screenScene(element);
  const part = scene === undefined ? undefined : findScreenPart(scene.screen.every, { n: pick.n, key: pick.id });
  if (scene === undefined || part === undefined || part.hidden || !scene.listed.includes(part)) return undefined;
  return standing(scene, part);
}

function isAway(tool: Pick<ToolState, 'tool' | 'commentMode'>): boolean {
  return tool.tool !== 'select' || tool.commentMode;
}

/** The part picked now. */
export function pickedScreenPart(): PickedScreenPart | undefined {
  const { layer, ids } = useSelection.getState();
  if (layer === null || ids.length !== 1 || isAway(useTool.getState())) return undefined;
  return resolvePickedPart(layer, useBoard.getState().byId.get(layer.el));
}

/** The part picked now, for components. */
export function usePickedScreenPart(): PickedScreenPart | undefined {
  const pick = useSelection((state) => state.layer);
  const element = useBoard((state) => (pick === null ? undefined : state.byId.get(pick.el)));
  const away = useTool(isAway);
  return useMemo(() => (away ? undefined : resolvePickedPart(pick, element)), [away, pick, element]);
}

/* ------------------------------------------------------------------------ */
/* Picking                                                                  */
/* ------------------------------------------------------------------------ */

let endedByPress: { id: ElementId; at: number } = { id: '', at: Number.NEGATIVE_INFINITY };

function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

function pick(scene: ScreenScene, part: ScreenPart, message: (name: string, n: number, of: number) => string = layerSelectedMessage): void {
  settleNudge();
  useSelection.getState().pickLayer({ el: scene.element.id, n: part.n, id: part.key });
  const { nth, of } = standing(scene, part);
  announce(message(screenPartName(part), nth, of));
}

/** A board point in the screen's units, and a press's reach there. */
function pointIn(scene: ScreenScene, point: Point, pointerType: string): { x: number; y: number; reach: number } {
  const [x, y] = drawingPointAt(scene.element, scene.size, point);
  return { x, y, reach: drawingSlop(scene.element, scene.size, hitSlop(pointerType, useCamera.getState().camera.zoom)) };
}

/** The parts under a point a press can pick: at the picked part's level first, then those offered first. */
function partsUnder(picked: PickedScreenPart | undefined, scene: ScreenScene, point: Point, pointerType: string): ScreenPart[] {
  const { x, y, reach } = pointIn(scene, point, pointerType);
  const level = picked?.holder === undefined ? [] : screenPartsAt(picked.level, x, y, reach);
  return [...level, ...screenPartsAt(scene.screen.parts, x, y, reach)];
}

/** The part a double-click (or Enter, with no point) picks: inside the picked part first. */
function partEntered(picked: PickedScreenPart | undefined, scene: ScreenScene, point: Point | undefined, pointerType: string): ScreenPart | undefined {
  if (point === undefined) return scene.screen.parts.find((part) => !part.hidden);
  const { x, y, reach } = pointIn(scene, point, pointerType);
  const inside = picked === undefined ? [] : screenPartsAt(insideOf(scene.screen, picked.part), x, y, reach);
  return [...inside, ...partsUnder(picked, scene, point, pointerType)][0];
}

/** Whether picking can start on `element`: an unlocked screen sketch with parts on an editable board. */
function enterable(element: BoardElement | undefined): ScreenScene | undefined {
  if (element === undefined || !canEditBoard() || isElementLocked(element) || isAway(useTool.getState())) return undefined;
  return screenScene(element);
}

/** Whether Enter on `element` would pick one of its parts. */
export function picksScreenParts(element: BoardElement | undefined): boolean {
  return useSelection.getState().layer === null && enterable(element) !== undefined;
}

/** A double-click on a screen sketch with parts picks the part there. `true` when it has parts (so nothing else happens). */
export function enterScreenPartAt(element: BoardElement, point: Point, pointerType: string): boolean {
  const scene = enterable(element);
  if (scene === undefined) return false;
  if (endedByPress.id === element.id && now() - endedByPress.at < LAYER_REENTRY_GRACE_MS) return true;
  const picked = pickedScreenPart();
  const part = partEntered(picked?.scene.element.id === element.id ? picked : undefined, scene, point, pointerType);
  if (part !== undefined) pick(scene, part);
  return true;
}

/** Enter on a selected screen sketch picks its first part. */
export function enterFirstScreenPart(): boolean {
  const { ids, layer } = useSelection.getState();
  const scene = layer === null && ids.length === 1 ? enterable(useBoard.getState().byId.get(ids[0]!)) : undefined;
  const part = scene === undefined ? undefined : partEntered(undefined, scene, undefined, 'mouse');
  if (scene === undefined || part === undefined) return false;
  pick(scene, part);
  return true;
}

/** Enter on a picked part that holds others picks the first of them. */
export function enterPickedPart(): boolean {
  const picked = pickedScreenPart();
  if (picked === undefined) return false;
  const part = insideOf(picked.scene.screen, picked.part).find((other) => !other.hidden);
  if (part !== undefined) pick(picked.scene, part);
  return true;
}

/** Ends picking: the whole screen is selected again. */
function endPicking(): void {
  settleNudge();
  const picked = pickedScreenPart();
  useSelection.getState().pickLayer(null);
  if (picked !== undefined) announce(SCREEN_LAYER_MESSAGES.ended);
}

/** Escape: back out to the part around the picked one, else to the whole screen. */
export function leaveScreenPart(): boolean {
  const picked = pickedScreenPart();
  if (picked === undefined) return false;
  if (picked.holder !== undefined && !picked.holder.hidden) pick(picked.scene, picked.holder);
  else endPicking();
  return true;
}

/** Picks a listed part; a hidden one is shown first. */
export function chooseScreenPart(ref: ScreenPartRef, element: BoardElement | undefined = selectedElement()): boolean {
  const scene = enterable(element);
  const part = scene?.listed.find((item) => item.n === ref.n && item.key === ref.key);
  if (scene === undefined || part === undefined) return false;
  if (part.hidden) return showPart(scene, part);
  pick(scene, part);
  return true;
}

function selectedElement(): BoardElement | undefined {
  const { ids } = useSelection.getState();
  return ids.length === 1 ? useBoard.getState().byId.get(ids[0]!) : undefined;
}

/**
 * A press while a part is picked (no modifiers, primary button): on the
 * screen it picks the smallest part there and takes the press; with none
 * there, or elsewhere, picking ends and the press goes on. `true` when it
 * took the press.
 */
export function pressWhilePartPicked(hit: BoardElement | undefined, point: Point, pointerType: string): boolean {
  const picked = pickedScreenPart();
  if (picked === undefined) return false;
  const scene = picked.scene;
  const under = hit?.id === scene.element.id ? partsUnder(picked, scene, point, pointerType) : [];
  if (pointerType === 'touch' && under.length > 0) return false;
  const top = under[0];
  if (top === undefined) {
    endedByPress = { id: scene.element.id, at: now() };
    endPicking();
    return false;
  }
  if (top.n !== picked.part.n) pick(scene, top);
  return true;
}

/** A right-click while a part is picked picks the part under it, or ends picking. */
export function rightClickWhilePartPicked(point: Point): void {
  const picked = pickedScreenPart();
  if (picked === undefined) return;
  const [top] = partsUnder(picked, picked.scene, point, 'mouse');
  if (top === undefined) endPicking();
  else if (top.n !== picked.part.n) pick(picked.scene, top);
}

/** The shown parts under a board point, smallest first (for the context menu). */
export function screenPartsUnder(scene: ScreenScene, point: Point): ScreenPart[] {
  return partsUnder(pickedScreenPart(), scene, point, 'mouse');
}

/* ------------------------------------------------------------------------ */
/* Edits                                                                    */
/* ------------------------------------------------------------------------ */

function refuseScreen(why: ScreenPartRefusal | 'last'): false {
  return why === 'long' || why === 'unread' ? refuseLayerEdit(why, SCREEN_LAYER_MESSAGES.refused) : refuseLayerEdit(why);
}

/** Writes `change` of screen `id`'s markup, redrawn, without a step of the board's own: the new markup, `false` when unchanged, or why not. */
function writeScreen(id: ElementId, change: (markup: string, width: number) => string | ScreenPartRefusal): string | ScreenPartRefusal | false {
  const element = useBoard.getState().byId.get(id);
  if (element?.type !== 'image' || element.sketch === undefined || element.sketchAt === undefined) return 'gone';
  const next = change(element.sketch, element.sketchAt.w);
  if (isScreenPartRefusal(next)) return next;
  if (next === element.sketch) return false;
  const redrawn = normalizeElement({ ...element, sketch: next });
  if (redrawn?.type !== 'image' || redrawn.sketchAt === undefined) return 'unread';
  if (!patchElements([id], (item) => (item === element ? redrawn : item), { history: false })) return 'gone';
  noteLayerWrite();
  return next;
}

function replayer(id: ElementId, change: (markup: string, width: number) => string | ScreenPartRefusal): () => void {
  return () => {
    const done = writeScreen(id, change);
    if (done !== false && isScreenPartRefusal(done)) refuseScreen(done);
  };
}

function seedPartStep(id: ElementId, label: string, edit: ScreenPartEdit): void {
  seedLayerStep({ label, do: replayer(id, edit.apply), undo: replayer(id, edit.revert), canDo: layerEditAllowed, canUndo: layerEditAllowed });
}

/** Makes a part edit and records its step; the new markup, or `false` when refused or unchanged. */
function editScreen(id: ElementId, label: string, edit: ScreenPartEdit): string | false {
  const element = useBoard.getState().byId.get(id);
  if (element === undefined || screenScene(element) === undefined) return refuseScreen('gone');
  if (isElementLocked(element)) return refuse(LOCKED_MESSAGE);
  if (!layerEditAllowed()) return false;
  beginLayerStep();
  const next = writeScreen(id, edit.apply);
  if (next === false) return false;
  if (isScreenPartRefusal(next)) return refuseScreen(next);
  seedPartStep(id, label, edit);
  return next;
}

/** Why the picked part can't be hidden now. */
export function hidePartRefusal(picked: PickedScreenPart | undefined): string | undefined {
  return picked?.alone === true ? LAYER_MESSAGES.refused.last : undefined;
}

/** Hides the picked part; the whole screen is selected again. */
export function hidePickedPart(): boolean {
  settleNudge();
  const picked = pickedScreenPart();
  if (picked === undefined) return false;
  if (picked.alone) return refuseScreen('last');
  const ref = refOf(picked.part);
  const fromBar = typeof document !== 'undefined' && isInSelectionBar(document.activeElement);
  if (editScreen(picked.scene.element.id, LAYER_EDIT_LABELS.hide, screenPartEdit(ref, (markup, width) => hideScreenPart(markup, width, ref, true))) === false) return false;
  useSelection.getState().pickLayer(null);
  noteLayerHidden(SCREEN_LAYER_MESSAGES.ended);
  announce(layerHiddenEndedMessage(screenPartName(picked.part), SCREEN_LAYER_MESSAGES.ended));
  if (fromBar) focusBoardHome();
  return true;
}

/** Shows a hidden part and picks it. */
function showPart(scene: ScreenScene, part: ScreenPart): boolean {
  const ref = refOf(part);
  if (editScreen(scene.element.id, LAYER_EDIT_LABELS.show, screenPartEdit(ref, (markup, width) => hideScreenPart(markup, width, ref, false))) === false) return false;
  const shown = screenScene(useBoard.getState().byId.get(scene.element.id));
  const again = shown === undefined ? undefined : findScreenPart(shown.screen.every, ref);
  if (shown !== undefined && again !== undefined && !again.hidden) pick(shown, again, layerShownMessage);
  return true;
}

/** Says a whole-screen command does not run while a part is picked. */
export function holdWholeScreen(repeat = false): void {
  if (!repeat) notify(SCREEN_LAYER_MESSAGES.held);
}

/* ------------------------------------------------------------------------ */
/* Nudging                                                                  */
/* ------------------------------------------------------------------------ */

/** Arrow-key moves of one part that come this close together are one step, said once. */
export const PART_NUDGE_SETTLE_MS = 400;

interface Nudge {
  id: ElementId;
  ref: ScreenPartRef;
  name: string;
  /** The part's start tag before the first step. */
  was: string;
  way: PartWay | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

let nudge: Nudge | undefined;

/** A board offset as an offset in a screen's own units, along its turn. */
function screenOffset(scene: ScreenScene, dx: number, dy: number): [number, number] {
  const { element, size } = scene;
  const scale = drawingPlacement(element.w, element.h, size, element.crop).scale;
  const radians = (-elementTurn(element) * Math.PI) / 180;
  return [(dx * Math.cos(radians) - dy * Math.sin(radians)) / scale, (dx * Math.sin(radians) + dy * Math.cos(radians)) / scale];
}

/** Moves the picked part by a board offset (an arrow key); the steps of one burst are one undo step. */
export function nudgePickedPart(dx: number, dy: number): boolean {
  const picked = pickedScreenPart();
  if (picked === undefined) return false;
  const { scene, part } = picked;
  const id = scene.element.id;
  const ref = refOf(part);
  const way = partWayOf(dx, dy);
  if (nudge !== undefined && (nudge.id !== id || nudge.ref.key !== ref.key || nudge.ref.n !== ref.n)) settleNudge();
  if (nudge === undefined) {
    if (!layerEditAllowed()) return true;
    beginLayerStep();
    nudge = { id, ref, name: screenPartName(part), was: part.open, way, timer: undefined };
  } else if (nudge.way !== way) nudge.way = undefined;
  const by = screenOffset(scene, dx, dy);
  const done = writeScreen(id, (markup, width) => moveScreenPart(markup, width, ref, by));
  if (done !== false && isScreenPartRefusal(done)) refuseScreen(done);
  const current = nudge;
  clearTimeout(current.timer);
  current.timer = setTimeout(() => {
    if (nudge === current) settleNudge();
  }, PART_NUDGE_SETTLE_MS);
  return true;
}

/** Ends a burst of arrow-key moves: records its step and says where the part went. */
export function settleNudge(): void {
  const done = nudge;
  if (done === undefined) return;
  nudge = undefined;
  clearTimeout(done.timer);
  const element = useBoard.getState().byId.get(done.id);
  const open = element?.type === 'image' && element.sketch !== undefined && element.sketchAt !== undefined ? screenPartOpen(element.sketch, element.sketchAt.w, done.ref) : undefined;
  if (open === undefined || open === done.was) return;
  seedPartStep(done.id, PART_MOVE_LABEL, screenPartTagEdit(done.ref, done.was, open));
  announce(partMovedMessage(done.name, done.way));
}

/* ------------------------------------------------------------------------ */
/* Lifetime                                                                 */
/* ------------------------------------------------------------------------ */

function isTypingNode(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

/**
 * Keeps the pick honest: ends it (saying so) when its part is gone, hidden
 * or no longer selectable, settles arrow-key moves when anything else
 * happens, and refuses copy and cut while a part is picked.
 */
export function startScreenParts(): () => void {
  const check = (): void => {
    const { layer, ids } = useSelection.getState();
    if (layer === null) return settleNudge();
    const element = useBoard.getState().byId.get(layer.el);
    if (element?.type !== 'image' || element.sketch === undefined || isAway(useTool.getState()) || pickedScreenPart() !== undefined) return;
    settleNudge();
    useSelection.getState().pickLayer(null);
    if (ids.length === 1 && ids[0] === layer.el) announce(SCREEN_LAYER_MESSAGES.ended);
  };
  const offSelection = useSelection.subscribe((state, previous) => {
    if (state.layer !== previous.layer || state.ids !== previous.ids) check();
  });
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.byId !== previous.byId) check();
  });
  const offTool = useTool.subscribe((state, previous) => {
    if (isAway(state) !== isAway(previous)) check();
  });
  const onClipboard = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || pickedScreenPart() === undefined || isTypingNode(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    holdWholeScreen();
  };
  const onPointerDown = (): void => settleNudge();
  if (typeof document !== 'undefined') {
    document.addEventListener('copy', onClipboard, true);
    document.addEventListener('cut', onClipboard, true);
    window.addEventListener('pointerdown', onPointerDown, true);
  }
  return () => {
    offSelection();
    offBoard();
    offTool();
    if (typeof document !== 'undefined') {
      document.removeEventListener('copy', onClipboard, true);
      document.removeEventListener('cut', onClipboard, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    }
    settleNudge();
  };
}
