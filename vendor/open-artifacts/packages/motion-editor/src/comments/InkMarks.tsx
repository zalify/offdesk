/**
 * Drawings made with the pen this page had before the annotation tools: kept in a thread's anchor (`ink`), they are
 * drawn again as they always were, while their pin shows. New marks are the annotation tools' (comments/annotate.ts).
 */

import type { ReactElement } from 'react';
import { InkPaths } from '@openartifactsai/editor-kit/react';
import { toScreenPoint, type Camera, type PinPlace } from '@openartifactsai/editor-kit';
import { decodeInk, inkPath } from '@openartifactsai/motion-core';
import type { VideoAnchor } from './anchor-place.ts';
import { filmComments, useComments } from './comments.ts';

/** The drawings of the first 32 comments showing now (and the open one) are drawn. */
const MOST_DRAWINGS = 32;

/** The SVG path of an anchor's drawing on the layer, or `''`. */
function anchorInkPath(anchor: VideoAnchor, camera: Camera, film: { width: number; height: number }): string {
  if (anchor.kind !== 'point' || anchor.box === undefined || anchor.ink === undefined) return '';
  const drawn = decodeInk(anchor.ink, { x: anchor.x, y: anchor.y, w: anchor.box.w, h: anchor.box.h });
  if (drawn === null) return '';
  return drawn.strokes.map((stroke) => inkPath(stroke.map((point) => toScreenPoint(camera, { x: point.x * film.width, y: point.y * film.height })))).join('');
}

/** The old drawings of the comments that show now. */
export function InkMarks({ camera, film, place }: { camera: Camera; film: { width: number; height: number }; place: (anchor: VideoAnchor) => PinPlace | null }): ReactElement {
  const threads = useComments((s) => s.threads);
  const active = useComments((s) => s.active);
  const showResolved = useComments((s) => s.showResolved);
  const notes = threads
    .filter((thread) => thread.id === active || showResolved || thread.status === 'open')
    .map((thread) => ({ thread, anchor: filmComments.anchorOf(thread) }))
    .filter(({ anchor }) => anchor.kind === 'point' && anchor.ink !== undefined && place(anchor) !== null)
    .filter(({ thread }, index) => index < MOST_DRAWINGS || thread.id === active);
  return (
    <div aria-hidden="true" data-comment-drawings="" className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      {notes.map(({ thread, anchor }) => (
        <InkPaths key={thread.id} d={anchorInkPath(anchor, camera, film)} open={thread.id === active} resolved={thread.status === 'resolved'} />
      ))}
    </div>
  );
}
