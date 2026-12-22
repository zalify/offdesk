import { uiFormat, uiText } from '../i18n/locale.ts';
import { toast } from '@openartifactsai/ui';
import { OUT_OF_ROOM, type CachedPicture, IMAGE_COUNT, IMAGE_LENGTH, TOTAL_LENGTH, imageKeys, packImages, unpackImages } from '../lib/clipboard-images.ts';
import type { ClipboardPayload } from '../lib/clipboard-data.ts';
import { imageFile } from './image-file.ts';
import { maybeSession } from './session.ts';
import { useView } from '../state/view.ts';
import { useDocument } from '../state/document.ts';
import { announce } from './announce.ts';

const tab = crypto.getRandomValues(new Uint32Array(4)).join('-');
const ready = new Map<string, CachedPicture>();
const reading = new Map<string, AbortController>();

async function readImage(key: string, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(key, { signal, mode: 'same-origin', redirect: 'error' });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/') || Number(response.headers.get('content-length')) > IMAGE_LENGTH * 0.75) {
    await response.body?.cancel();
    return null;
  }
  const blob = await response.blob();
  if (blob.size > IMAGE_LENGTH * 0.75) return null;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.readAsDataURL(blob);
  });
}

/** A native copy event can only set clipboard data synchronously. Prepare local images while selected. */
export function prepareImages(selected: () => ClipboardPayload | null): () => void {
  const refresh = () => {
    const payload = selected();
    const keys = new Set(payload ? imageKeys(payload).slice(0, IMAGE_COUNT) : []);
    for (const [key, request] of reading) if (!keys.has(key)) {
      request.abort();
      reading.delete(key);
    }
    for (const key of ready.keys()) if (!keys.has(key) || ready.get(key) === OUT_OF_ROOM) ready.delete(key);
    for (const key of keys) {
      if (ready.has(key) || reading.has(key)) continue;
      const request = new AbortController();
      reading.set(key, request);
      void readImage(key, request.signal).catch(() => null).then((data) => {
        if (request.signal.aborted) return;
        reading.delete(key);
        const size = [...ready.values()].reduce((sum, item) => sum + (typeof item === 'string' ? item.length : 0), 0);
        ready.set(key, size + (data?.length ?? 0) <= TOTAL_LENGTH ? data : OUT_OF_ROOM);
      });
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 60);
  };
  const stopSelection = useView.subscribe((state, before) => {
    if (state.selection !== before.selection) schedule();
  });
  const stopChanges = useDocument.subscribe((state, before) => {
    if (state.revision !== before.revision) schedule();
  });
  schedule();
  return () => {
    stopSelection();
    stopChanges();
    clearTimeout(timer);
    for (const request of reading.values()) request.abort();
    reading.clear();
    ready.clear();
  };
}

export function portableCopy(source: ClipboardPayload): ClipboardPayload {
  const { payload, skipped } = packImages(source, tab, key => ready.get(key));
  const count = skipped.waiting + skipped.full + skipped.over + skipped.invalid;
  if (count) {
    const reasons: string[] = [];
    if (skipped.over) reasons.push(uiFormat`A paste takes up to ${IMAGE_COUNT} images. Copy the others separately.`);
    if (skipped.full) reasons.push(uiText('Copy fewer images at a time.'));
    if (skipped.invalid) reasons.push(uiText('Add the image to the other canvas separately.'));
    if (skipped.waiting) reasons.push(uiText('Copy again in a moment.'));
    const why = reasons.join(' ');
    const title = count === 1
      ? uiFormat`Copied. Another canvas would be missing 1 image. ${why} Paste here still works.`
      : uiFormat`Copied. Another canvas would be missing ${count} images. ${why} Paste here still works.`;
    toast.add({ title });
    announce(title);
  }
  return payload;
}

export function fromAnotherTab(payload: ClipboardPayload): boolean {
  return !!payload.transfer && payload.transfer.tab !== tab;
}

export async function bringImages(payload: ClipboardPayload): Promise<ClipboardPayload | null> {
  const { page, selection } = useView.getState();
  const { assets } = maybeSession() ?? {};
  const count = payload.transfer?.images?.length;
  if (count) announce(count === 1 ? uiText('Pasting an image from another canvas\u2026') : uiFormat`Pasting ${count} images from another canvas\u2026`);
  const result = await unpackImages(payload, async file => {
    if (!assets || useDocument.getState().readOnly) throw new Error(uiText('No upload destination'));
    const { file: checked } = await imageFile(file);
    return (await assets.upload(checked, { name: checked.name })).url;
  });
  if (useDocument.getState().readOnly || useView.getState().page !== page || useView.getState().selection !== selection) {
    toast.add({ title: uiText('The paste destination changed. Select where to paste and try again.') });
    return null;
  }
  const { missing, lostEffects, videos } = result;
  const notices: string[] = [];
  if (missing) notices.push(missing === 1 ? uiText('1 image couldn\u2019t be brought over. Copy again or add the files here.') : uiFormat`${missing} images couldn\u2019t be brought over. Copy again or add the files here.`);
  if (videos) notices.push(uiText('Add videos to this canvas separately.'));
  if (lostEffects) notices.push(lostEffects === 1 ? uiText('1 image lost some effects.') : uiFormat`${lostEffects} images lost some effects.`);
  if (notices.length) {
    const title = notices.join(' ');
    toast.add({ title });
    announce(title);
  }
  if (result.payload.kind === 'objects' && !result.payload.boards.length && !result.payload.notes.length) return null;
  return result.payload;
}
