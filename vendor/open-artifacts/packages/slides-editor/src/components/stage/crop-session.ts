/**
 * A picture stays in the deck untouched while its crop is being adjusted.
 * Finishing rebases the edit on the latest slide, as a single history step.
 */
import { uiText } from '../../i18n/locale.ts';
import { create } from 'zustand';
import { isLocked, isPinned, nodeAt, rotationOf, samePath, type NodePath } from '@openartifactsai/slides-core';
import { changeSlide, editableEntry, refuse } from '../../services/commands.ts';
import { useDeck } from '../../state/deck.ts';
import { useView, stageScale } from '../../state/view.ts';
import { CROP_LOST } from '../../lib/media-words.ts';
import { elementOf, hostRect, measureBox, MIN_SIZE, rotate } from './geometry.ts';
import {
  applyPictureEdit, CENTER, cropRefusal, cropTarget, handleState, placePicture, trimPicture,
  type CropEdge, type CropPreview, type PictureEdit,
} from './crop.ts';

export const useCrop = create<{ session: PictureEdit | null }>(() => ({ session: null }));
const active = (): PictureEdit | null => useCrop.getState().session;
let listeners: AbortController | undefined;
let drag: AbortController | undefined;

function show(edit: PictureEdit, live: CropPreview): void {
  if (active()?.start === edit.start) useCrop.setState({ session: { ...edit, live } });
}

export function finishCrop(save = true): void {
  const edit = active();
  if (!edit) return;
  listeners?.abort();
  listeners = undefined;
  drag?.abort();
  drag = undefined;
  useCrop.setState({ session: null });
  const view = useView.getState();
  if (view.cropping && samePath(view.cropping, edit.path)) view.setCropping(null);
  if (!save) return;
  changeSlide(edit.slideId, uiText('Crop'), slide => {
    const next = applyPictureEdit(slide, edit);
    if (!next || isLocked(slide, edit.path)) {
      refuse(CROP_LOST);
      return null;
    }
    return next;
  });
}

export function beginCrop(path: NodePath): void {
  finishCrop();
  const view = useView.getState();
  const slide = editableEntry(view.current)?.slide;
  if (!slide || isLocked(slide, path)) return;
  const reason = cropRefusal(slide, path);
  if (reason) return refuse(reason);
  const node = nodeAt(slide, path);
  const identity = cropTarget(slide, path);
  if (!identity || node?.kind !== 'image') return;
  const root = document.querySelector<HTMLElement>('[data-open-artifacts-stage] [data-open-artifacts-slide]');
  const frame = root && elementOf(root, path);
  const img = frame?.querySelector('img');
  if (!root || !frame?.clientWidth || !frame.clientHeight || !img?.complete || !img.naturalWidth || !img.naturalHeight) {
    return refuse(uiText('The picture must finish loading before you can crop it.'));
  }
  const natural = { w: img.naturalWidth, h: img.naturalHeight };
  const scale = stageScale(view);
  const rect = measureBox(root, frame, scale, rotationOf(node));
  const host = isPinned(node) ? hostRect(root, slide, path, scale) : { x: 0, y: 0 };
  const bounds = { x: rect.x - host.x, y: rect.y - host.y, w: rect.w, h: rect.h };
  const start = {
    window: { x: 0, y: 0, w: frame.clientWidth, h: frame.clientHeight },
    crop: node.style['object-fit'] === 'contain' ? CENTER : node.crop ?? CENTER,
  };
  view.select([path]);
  view.setCropping(path);
  useCrop.setState({ session: { slideId: slide.id, path, identity, natural, start, bounds, live: start } });

  listeners = new AbortController();
  const { signal } = listeners;
  // A replacement, layout change, deletion or loss of editing rights ends the preview immediately.
  const offDeck = useDeck.subscribe(() => {
    const latest = editableEntry(slide.id)?.slide;
    if (latest && cropTarget(latest, path) === identity && !isLocked(latest, path)) return;
    finishCrop(false);
    if (!useDeck.getState().readOnly) refuse(CROP_LOST);
  });
  const offView = useView.subscribe(state => {
    if (!state.cropping || state.current !== slide.id || !samePath(path, state.cropping)) finishCrop();
  });
  signal.addEventListener('abort', () => { offDeck(); offView(); });
  window.addEventListener('pointerdown', event => {
    if (!drag && event.button === 0 && !(event.target as Element)?.closest?.('[data-picture-crop]')) finishCrop();
  }, { capture: true, signal });
}

export function zoomPicture(zoom: number, anchor?: { x: number; y: number }): void {
  const edit = active();
  if (edit && !drag) show(edit, placePicture(edit.live, edit.natural, 0, 0, zoom, anchor));
}

export function resetPicture(): void {
  const edit = active();
  if (edit && !drag) show(edit, { window: edit.start.window, crop: CENTER });
}

function move(edit: PictureEdit, dx: number, dy: number, edge?: CropEdge): void {
  if (!edge) return show(edit, placePicture(edit.live, edit.natural, dx, dy));
  const slide = editableEntry(edit.slideId)?.slide;
  const disabled = slide && handleState(slide, edit.path);
  if (disabled && !disabled[edge]) show(edit, trimPicture(edit.live, edit.natural, edge, dx, dy, MIN_SIZE));
}

export function cropDrag(event: React.PointerEvent, rotation: number, edge?: CropEdge): void {
  const edit = active();
  if (!edit || event.button !== 0 || drag) return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.setPointerCapture(event.pointerId);
  const scale = stageScale(useView.getState());
  drag = new AbortController();
  const { signal } = drag;
  const end = (cancelled: boolean): void => {
    drag?.abort();
    drag = undefined;
    if (cancelled) show(edit, edit.live);
  };
  window.addEventListener('pointermove', e => {
    if (e.pointerId !== event.pointerId) return;
    const delta = rotate({ x: e.clientX - event.clientX, y: e.clientY - event.clientY }, -rotation);
    move(edit, delta.x / scale, delta.y / scale, edge);
  }, { signal });
  window.addEventListener('pointerup', e => { if (e.pointerId === event.pointerId) end(false); }, { signal });
  window.addEventListener('pointercancel', e => { if (e.pointerId === event.pointerId) end(true); }, { signal });
  window.addEventListener('blur', () => end(true), { signal });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') end(true);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { capture: true, signal });
}

export function cropKey(event: KeyboardEvent): boolean {
  const edit = active();
  if (!edit || event.defaultPrevented) return false;
  const { key, shiftKey } = event;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (key === 'Escape' || key === 'Enter') {
    if (key === 'Enter' && target?.closest('[data-crop-actions] button')) return true;
    finishCrop();
  } else if (event.metaKey || event.ctrlKey) {
    if (/^z$/i.test(key) && !shiftKey) {
      finishCrop(false);
      refuse(uiText('Crop cancelled.'));
    } else if (!/^[zy]$/i.test(key)) {
      if (!['Control', 'Meta', 'Alt', 'Shift', '0', '1', '-', '=', '+'].includes(key)) finishCrop();
      return false;
    }
  } else if (target?.closest('[data-crop-actions]') || key === 'Tab' || key === ' ') {
    return true;
  } else if (['+', '=', '-', '_'].includes(key)) {
    zoomPicture(edit.live.crop.zoom * (key === '-' || key === '_' ? 1 / 1.1 : 1.1));
  } else if (key.startsWith('Arrow') && !event.altKey) {
    const px = (shiftKey ? 10 : 1) / stageScale(useView.getState());
    const dx = key === 'ArrowRight' ? px : key === 'ArrowLeft' ? -px : 0;
    const dy = key === 'ArrowDown' ? px : key === 'ArrowUp' ? -px : 0;
    move(edit, dx, dy, target?.dataset.cropEdge as CropEdge | undefined);
  } else return true;
  event.preventDefault();
  return true;
}
