import { uiFormat, uiText } from '../i18n/locale.ts';
import { MAX_PLACED_IMAGES, placedFirstNotice, unopenableFormat, unopenableNotice } from '../lib/host-paste.ts';
import { escapeAttribute } from '@openartifactsai/dc';
import { toast } from '@openartifactsai/ui';
import { roomForNotes } from '../lib/canvas-room.ts';
import { canAddNotes } from './canvas-room.ts';
import { imageFile } from './image-file.ts';
import { addNote, edit } from './commands.ts';
import { useDocument } from '../state/document.ts';
import { session } from './session.ts';
import { isLockedObject } from '@openartifactsai/design-core';
import { refuseLocked } from './locks.ts';

/** Uploads dropped or pasted images and places them on the canvas or inside the target artboard. */
export async function placeImages(files: readonly File[], at: { x: number; y: number }, board?: string): Promise<void> {
  const { assets } = session();
  if (!assets) {
    toast.add({ title: uiText('Images cannot be added here'), description: uiText('This host does not accept uploads.') });
    return;
  }
  // Nothing is dropped into a locked artboard.
  if (board && isLockedObject(useDocument.getState().canvas.boards[board])) {
    refuseLocked();
    return;
  }
  // A handful at a time: more than that, the first ones are placed and the notice says so.
  // HEIC and TIFF pictures can't be drawn by the browser: they are named, not placed.
  const format = files.map(unopenableFormat).find((found) => found !== undefined);
  if (format) toast.add({ title: unopenableNotice(format) });
  const images = files.filter((file) => file.type.startsWith('image/') && !unopenableFormat(file));
  if (images.length > MAX_PLACED_IMAGES) toast.add({ title: placedFirstNotice(MAX_PLACED_IMAGES) });
  const canvas = useDocument.getState().canvas;
  const count = Math.min(images.length, MAX_PLACED_IMAGES);
  const allowed = board ? count : Math.min(count, roomForNotes(canvas));
  if (count && !allowed) {
    canAddNotes(canvas, count);
    return;
  }
  if (allowed < count) toast.add({ title: uiFormat`Placing ${allowed} of ${count} images. Delete some objects to make room for the rest.` });
  let offset = 0;
  for (const file of images.slice(0, allowed)) {
    try {
      const { file: prepared, size } = await imageFile(file);
      const record = await assets.upload(prepared, { name: prepared.name });
      const scale = Math.min(1, 480 / Math.max(size.w, size.h));
      const w = Math.max(1, Math.round(size.w * scale)), h = Math.max(1, Math.round(size.h * scale));
      const doc = useDocument.getState();
      if (doc.readOnly) return;
      const entry = board && doc.canvas.boards[board];
      if (board && (!entry || isLockedObject(entry))) {
        toast.add({ title: uiText('The artboard changed while the image uploaded. Add the image again.') });
        return;
      }
      if (board && entry) {
        const x = Math.round(at.x + offset - entry.x), y = Math.round(at.y + offset - entry.y);
        const html = `<img src="${escapeAttribute(record.url)}" alt="${escapeAttribute(file.name)}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;object-fit:contain">`;
        edit(board, { kind: 'insert', target: null, position: 'last-child', html }, { selectCreated: true });
      } else {
        addNote('image', { x: at.x + offset, y: at.y + offset }, { src: record.url, alt: file.name, w, h });
      }
      offset += 24;
    } catch (error) {
      toast.add({ title: uiFormat`Could not upload ${file.name}`, description: error instanceof Error ? error.message : String(error) });
    }
  }
}
