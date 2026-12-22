import { toast } from '@openartifactsai/ui';
import { MEDIA_DROP_QUIET_MS, mediaDropNotice } from '../lib/media-drop.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';

let lastShown = Number.NEGATIVE_INFINITY;

/** Pictures or videos were dropped on a playing artboard (`path`): an editor is told how to place them. */
export function noteMediaDrop(path: string, video: boolean): void {
  if (useDocument.getState().readOnly) return;
  const view = useView.getState();
  const place = view.screen ? 'prototype' : view.playing === path ? 'canvas' : null;
  if (!place) return;
  const now = Date.now();
  if (now - lastShown <= MEDIA_DROP_QUIET_MS) return;
  lastShown = now;
  toast.add({ title: mediaDropNotice(place, video) });
}
