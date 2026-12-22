/**
 * What an editor gives the annotation tools: {@link AnnotateSurface}, set as `annotate` on its comments adapter.
 * Pure types.
 */

import type { Camera } from '../collab/pins.ts';
import type { AnnotationBox, AnnotationSpace, AnnotationTarget } from './types.ts';

/**
 * The surface marks are drawn on, as one editor knows it. `A` is the editor's anchor type.
 *
 * Marks are stored in the artifact's own space (a slide's pixels, a board's world units, a page's CSS pixels, a video
 * frame's pixels at one moment): the units the agent edits the files in. The layer the marks are drawn on
 * (`AnnotateLayer`) fills the same box as the editor's `CommentCapture`; {@link camera} maps that box's pixels to the
 * space. A canvas editor (a board, a design canvas) and a page that lays out as it flows (a doc, a dashboard) both fit:
 * the latter's space is its page in CSS pixels and its camera follows the scroll.
 *
 * Only an editor whose surface can take a {@link picture} offers the mark tools.
 */
export interface AnnotateSurface<A> {
  /**
   * The space marks are drawn in now (`{kind: 'slide', unit: 'px', width: 1920, height: 1080, at: {slide: 's3'}}`),
   * or `null` when nothing can be drawn on now (another view is showing): the mark tools then wait. Marks drawn in one
   * space are shown and posted only while the surface is in that space again (`kind`, `unit` and `at` the same).
   */
  space(): AnnotationSpace | null;
  /**
   * Whether marks drawn in space `a` belong where the surface is in space `b`. Default: the same `kind`, `unit` and
   * every `at` key (`sameSpace`). A surface whose `at` also describes the place (a slide's position in the deck, which
   * changes when slides are reordered) compares only what names it (the slide's id).
   */
  sameSpace?(a: AnnotationSpace, b: AnnotationSpace): boolean;
  /**
   * Layer pixels and space units now: `layer = space × zoom + (x, y)`, the layer being the box `CommentCapture` and
   * `AnnotateLayer` fill. Read at every press and move, so a camera that moves is fine.
   */
  camera(): Camera;
  /**
   * A surface that shows several spaces at once (the artboards of a design canvas, each in its own pixels) gives the
   * camera of any of them: layer pixels and that space's units now, or `null` while it does not show. Posted marks are
   * drawn in their own space with it, whichever space the comment being written is in. Without it, posted marks show
   * only while the surface is in their space ({@link space}), with {@link camera}.
   */
  cameraIn?(space: AnnotationSpace): Camera | null;
  /**
   * Where marks may go (space units): a mark's centre is kept inside when it is moved, a stamp inside whole, and the
   * picture is cut to it. Default: `0, 0, width, height` of the space when it has a size, else anywhere.
   */
  bounds?(): AnnotationBox | null;
  /**
   * The anchor of a comment on marks drawn on their own (space units: the box round the marks): an area anchor, or
   * the smallest element that holds the box. A comment begun on an element keeps that element instead.
   */
  anchorOf(box: AnnotationBox): A;
  /**
   * The box an anchor takes now, in the current space, or `null` when it does not resolve here (deleted, on another
   * slide, not laid out). An element's box; an area's own box; a point anchor's point (no width or height). Posted
   * marks move and scale from the box they were drawn with to this one, while the thread is on the spot they were
   * drawn on (a pin dragged elsewhere leaves them where they were drawn). `space`, when given, is the space the box is
   * wanted in (posted marks' own, on a surface with {@link cameraIn}).
   */
  boxOf(anchor: A, space?: AnnotationSpace): AnnotationBox | null;
  /**
   * The artifact's own things in or near a box (space units), each with its `bounds`: what marks cover and point at.
   * The kit picks from them (at most 20 are kept with a comment).
   */
  targets(box: AnnotationBox): AnnotationTarget[];
  /**
   * A picture of the content of a box (space units) at `scale` pixels per unit, without comment pins, selection,
   * toolbars or guides: the kit draws the marks on it. Resolves a PNG or any image the browser decodes. The kit waits
   * 3 seconds at most.
   */
  picture(box: AnnotationBox, scale: number): Promise<Blob>;
  /**
   * Drawing starts (`true`: a mark tool was taken up, or marks wait to be posted) or stops (`false`). A film pauses
   * and snaps to the start of its frame, so the marks, the picture and the time all name one frame.
   */
  drawing?(on: boolean): void;
  /**
   * Letters the editor keeps for its own commands in comment mode (a film's R, J, K and L), lower case. No tool takes
   * them, the toolbar passes them on to the editor, and its tooltips do not offer them. Default: none; the tools take
   * V, P, R, O, A, L and T.
   */
  reservedKeys?: readonly string[];
  /**
   * Whether a drag with the comment pick comments on the area dragged across. Default `true`; `false` where the pick
   * only comments on what is clicked, so its tip does not offer a drag.
   */
  areas?: boolean;
  /**
   * The part of the layer that shows (layer pixels), where the editor's own panels or bars cover the rest of it, or
   * the layer spans more than the artifact's scroller: marks added from the keyboard go in its middle. Default: the
   * whole layer.
   */
  shownLayer?(): AnnotationBox | null;
  /** The artifact's history version now, kept with the annotation where the type has one. */
  version?(): string | undefined;
}

/** The tools the toolbar offers: the comment pick, the pen, the shapes, the stamp, the text. */
export type AnnotateToolName = 'pick' | 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'step' | 'text';
/** The tools the shape menu holds. */
export type AnnotateShape = 'line' | 'arrow' | 'rect' | 'ellipse' | 'step';
export const ANNOTATE_SHAPES: readonly AnnotateShape[] = ['line', 'arrow', 'rect', 'ellipse', 'step'];
