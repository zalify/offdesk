/**
 * Cancelling a crop: the frame and crop a picture had when cropping began
 * are kept, so ⌘Z while cropping puts them back (as one undo step) and
 * leaves crop mode. Crops write as they go, so leaving without cancelling
 * keeps them (unless the picture changed elsewhere meanwhile, see
 * {@link dropCropAfterChange}); what was kept is said. Also the setters of
 * the Exact crop fields.
 */

import { DEFAULT_IMAGE_CROP, isElementLocked, type Board, type ElementId, type ImageCrop, type ImageElement } from '@openartifactsai/whiteboard-core';
import { CROP_FIELD_WORDS, cropMoves, cropSideTo, cropZoomTo, type CropSide } from '../lib/crop-fields.ts';
import { cropEndMessage, framingIn, framingWithoutCrop, type ImageFraming } from '../selection/crop-guard.ts';
import { cropFrameOnBoard, naturalImageSize, writeImageFrame } from '../selection/transform.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { gestureKey } from '../tools/gesture.ts';
import { announce } from './announce.ts';

/** Said when ⌘Z cancels a crop. */
export const CROP_CANCELLED_MESSAGE = CROP_FIELD_WORDS.canceled;

type Framing = ImageFraming;

/** The picture being cropped and how it was framed when cropping began. */
let started: { id: ElementId; framing: Framing | undefined } | null = null;

/** The crop under way ends without saying what it kept (it was cancelled, or taken back). */
let quietEnd = false;

function pictureOf(id: ElementId): ImageElement | undefined {
  const element = useBoard.getState().byId.get(id);
  return element?.type === 'image' ? element : undefined;
}

function framingOf(id: ElementId): Framing | undefined {
  const image = pictureOf(id);
  return image ? { box: { x: image.x, y: image.y, w: image.w, h: image.h }, crop: image.crop } : undefined;
}

/** Starts remembering each crop's starting point; returns a function that stops. */
export function startCropMemory(): () => void {
  const note = (id: ElementId | null): void => {
    const ended = started;
    const quiet = quietEnd;
    quietEnd = false;
    started = id === null ? null : { id, framing: framingOf(id) };
    if (ended === null || ended.framing === undefined || quiet) return;
    const now = framingOf(ended.id);
    const message = now === undefined ? undefined : cropEndMessage(ended.framing, now, naturalImageSize(ended.id, now.box));
    if (message !== undefined) announce(message);
  };
  note(useSelection.getState().cropping);
  const off = useSelection.subscribe((state, previous) => {
    if (state.cropping !== previous.cropping) note(state.cropping);
  });
  return () => {
    off();
    started = null;
  };
}

/** Cancels the crop under way: the picture gets back its starting frame and crop, crop mode ends, and it is said. `false` when nothing is being cropped. */
export function cancelCrop(): boolean {
  const selection = useSelection.getState();
  const id = selection.cropping;
  if (id === null) return false;
  const from = started?.id === id ? started.framing : undefined;
  if (from && JSON.stringify(framingOf(id)) !== JSON.stringify(from)) writeImageFrame(id, from.box, from.crop, gestureKey('crop-cancel', id));
  quietEnd = true;
  selection.setCropping(null);
  announce(CROP_CANCELLED_MESSAGE);
  return true;
}

/**
 * Takes back what cropping `id` changed once a change from elsewhere (from
 * `previous`) changed the picture, wherever that change left it as it was
 * (`selection/crop-guard.ts`). Called before crop mode ends.
 */
export function dropCropAfterChange(id: ElementId, previous: Board): void {
  quietEnd = true;
  const from = started?.id === id ? started.framing : undefined;
  const before = framingIn(previous, id);
  if (from === undefined || before === undefined) return;
  queueMicrotask(() => {
    const after = framingOf(id);
    const back = after === undefined ? undefined : framingWithoutCrop(from, before, after);
    if (back !== undefined && !isElementLocked(pictureOf(id))) writeImageFrame(id, back.box, back.crop, gestureKey('crop-drop', id));
  });
}

/** The picture's frame size, its picture's natural size and its crop, when it can be cropped here. */
function cropOn(id: ElementId): { image: ImageElement; frame: { w: number; h: number }; natural: { w: number; h: number }; crop: ImageCrop } | undefined {
  const image = pictureOf(id);
  if (!image || isElementLocked(image)) return undefined;
  const frame = { w: image.w, h: image.h };
  return { image, frame, natural: naturalImageSize(id, frame), crop: image.crop ?? DEFAULT_IMAGE_CROP };
}

/** Leaves `percent` of the picture out on one side (from the Exact crop fields); each is its own undo step. */
export function setCropSide(id: ElementId, side: CropSide, percent: number): boolean {
  const on = cropOn(id);
  if (!on) return false;
  const next = cropSideTo(on.frame, on.natural, on.crop, side, percent);
  return writeImageFrame(id, cropFrameOnBoard(on.image, next.frame), next.crop, gestureKey('crop-fields', id));
}

/** Zooms the picture to `percent` inside its frame (from the Exact crop fields). */
export function setCropZoom(id: ElementId, percent: number): boolean {
  const on = cropOn(id);
  if (!on) return false;
  const next = cropZoomTo(on.frame, on.natural, on.crop, percent);
  return writeImageFrame(id, { x: on.image.x, y: on.image.y, w: on.image.w, h: on.image.h }, next, gestureKey('crop-fields', id));
}

/** Whether the picture being cropped spills past its frame (the arrow keys then move it). */
export function croppedPictureMoves(id: ElementId): boolean {
  const on = cropOn(id);
  return on !== undefined && cropMoves(on.frame, on.natural, on.crop);
}
