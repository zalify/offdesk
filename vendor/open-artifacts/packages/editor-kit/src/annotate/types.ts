/**
 * The annotation shapes the kit works with (from `@openartifactsai/runtime`), and the narrower names it uses for each
 * kind of mark.
 */

import type { AnnotationMark } from '@openartifactsai/runtime';

export {
  ANNOTATE_TOOLS,
  ANNOTATION_COLORS as ANNOTATE_COLORS,
  ANNOTATION_LIMITS as ANNOTATE_LIMITS,
  ANNOTATION_WIDTHS as ANNOTATE_WIDTHS,
  type AnnotateTool,
  type AnnotationBox,
  type AnnotationMark,
  type AnnotationPictureUpload,
  type AnnotationSpace,
  type AnnotationTarget,
  type CommentAnnotation,
  type CommentAnnotationInput,
  type CommentPlace,
} from '@openartifactsai/runtime';

/** A freehand stroke. */
export type FreehandMark = Extract<AnnotationMark, { kind: 'freehand' }>;
/** A line, an arrow, a rectangle or an ellipse: two corners (or ends). */
export type ShapeMark = Extract<AnnotationMark, { kind: 'line' | 'arrow' | 'rect' | 'ellipse' }>;
/** A numbered stamp. */
export type StepMark = Extract<AnnotationMark, { kind: 'step' }>;
/** A text label. */
export type TextMark = Extract<AnnotationMark, { kind: 'text' }>;
