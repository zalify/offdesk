/**
 * `@openartifactsai/runtime`: the `window.openartifacts` page runtime.
 *
 * - `capabilities.ts`: the capability contracts (types and errors).
 * - `client.ts`: installs `window.openartifacts` over a provider.
 * - `local-provider.ts`: the provider backed by the local type server.
 * - `broker.ts`: the provider that brokers calls through the Shell (and `createPageProvider`).
 * - `http-api.ts`: the HTTP contract shared with `@openartifactsai/type-server`.
 * - `sheet-api.ts`: the `sheet` capability's own routes and frames.
 * - `doc-api.ts`: the Docs type's HTTP contract (the `doc` capability).
 * - `shell.ts`: the page side of the Open Artifacts Shell protocol.
 * - `untrusted.ts`: fencing untrusted text before it reaches a model.
 * - `sample.ts`: the `sample` capability (asking the person's model) and its transports.
 */
export * from './capabilities.ts';
export * from './client.ts';
export * from './local-provider.ts';
export * from './broker.ts';
export * from './http-api.ts';
export * from './sheet-api.ts';
export * from './doc-api.ts';
export * from './shell.ts';
export * from './untrusted.ts';
export * from './sample.ts';
export * from './media.ts';
export { isSavedMessage, mediaTypeOf } from '@openartifactsai/protocol';
/** Comment annotations: the marks a person draws with a comment, their limits, and the picture's files. */
export {
  ANNOTATE_TOOLS,
  ANNOTATION_COLORS,
  ANNOTATION_DIR,
  ANNOTATION_LIMITS,
  ANNOTATION_PICTURE_FILE,
  ANNOTATION_THUMB_FILE,
  ANNOTATION_WIDTHS,
  annotationColorName,
  annotationMarkPhrase,
  base64Bytes,
  readAnnotationInput,
  readStoredAnnotation,
  type AnnotateTool,
  type AnnotationBox,
  type AnnotationInputResult,
  type AnnotationMark,
  type AnnotationPicture,
  type AnnotationPictureUpload,
  type AnnotationPoint,
  type AnnotationReading,
  type AnnotationShape,
  type AnnotationSpace,
  type AnnotationTarget,
  type AnnotationTouch,
  type CommentAnnotation,
  type CommentAnnotationInput,
  type CommentPlace,
} from '@openartifactsai/protocol';
