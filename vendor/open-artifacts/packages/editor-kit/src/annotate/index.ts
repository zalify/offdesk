/**
 * The annotation tools' pure parts, as the kit's entry exports them: the surface an editor implements, the controller
 * the views drive, and the geometry, drawing, wording and picture helpers an editor may reuse (a picture of its own,
 * marks drawn in its own export).
 */

export * from './types.ts';
export * from './surface.ts';
export { createAnnotate, TOOL_KEYS, type AnnotateController, type AnnotateKey, type AnnotatePress, type AnnotateState, type PictureState, type PostedView, type TextEdit } from './controller.ts';
export {
  aspectMatches,
  boxToScreen,
  boxToSpace,
  commitMarks,
  EMPTY_HISTORY,
  historyReport,
  HISTORY_LIMIT,
  keptFreehand,
  markBounds,
  marksBounds,
  markToScreen,
  markToSpace,
  redoMarks,
  renumberSteps,
  roundMark,
  sameSpace,
  scaleMarks,
  stepNumber,
  stepSize,
  TEXT_SIZE,
  thinPoints,
  undoMarks,
  type MarkHistory,
  type MeasureText,
} from './model.ts';
export { arrowShape, handleAt, handlesOf, hitsMark, linePoints, markAt, type Handle } from './geometry.ts';
export { PEN_CURSOR } from './cursors.ts';
export { canvasMeasure, drawMark, drawMarks, drawSelection, MARK_FONT, stepInk } from './draw.ts';
export { readFreehand, readStroke, touchTargets } from './touch.ts';
export { ANNOTATE_WORDS, annotateWord, marksWords, type AnnotateWord } from './words.ts';
export { composePicture, PICTURE_PAD, PICTURE_TIMEOUT_MS, pictureBox, pictureScale, pictureSize, thumbSize } from './picture.ts';
export { focusAnnotateToolbar } from './toolbar-focus.ts';
