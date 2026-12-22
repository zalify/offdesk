/** What the picture tools do to the picture they were opened on: size, alt text, copy, delete, resize and crop. */
import { blobRef, hostedVideoOf } from '@openartifactsai/docs-core';
import { announce } from '@openartifactsai/editor-kit';
import { closeHistory, redoDepth } from 'prosemirror-history';
import { toast } from '@openartifactsai/ui';
import type { Attrs, Node as PMNode } from 'prosemirror-model';
import { type Command, NodeSelection, Selection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { selectedMedia } from '../editor/commands.ts';
import { currentView, useEditor } from '../editor/format.ts';
import { cropOf, mediaSrc } from '../editor/node-views.ts';
import { schema } from '../editor/schema.ts';
import { ALT_MAX, type CropRect, FULL_CROP, type ImageSize, cleanAlt, imageFileName, pixelDims, sameCrop, showsVideo, sizeLabel, storedCrop, storedDims, widthAfterCrop } from './geometry.ts';
import { type ImageTarget, getImages, setImages } from './store.ts';
import { upload } from './upload.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { REMOVAL_SAID } from './removed-said.ts';

/** What tells a picture or video from the others: its stored file, or the page of one on YouTube. */
const identityOf = (node: PMNode): unknown => node.attrs.blob ?? hostedVideoOf(node.attrs)?.url ?? null;

/** The picture selected in the tab shown. */
export function selectedTarget(): ImageTarget | null {
  const { state, tab } = useEditor.getState();
  const found = state && tab ? selectedMedia(state) : null;
  return found && tab ? { tab, pos: found.pos, blob: identityOf(found.node) } : null;
}

/**
 * The picture a tool was opened on, if it is still there: same tab and same bytes. It is looked for where it was, then
 * as the picture selected, then as the nearest picture with those bytes, so an edit elsewhere in the doc doesn't lose it.
 */
export function findTarget(target: ImageTarget): { view: EditorView; node: PMNode; pos: number } | null {
  const view = currentView();
  if (!view || view.isDestroyed || useEditor.getState().tab !== target.tab || !target.blob) return null;
  const { doc, selection } = view.state;
  const matches = (node: PMNode | null | undefined) => node?.type === schema.nodes.media && identityOf(node) === target.blob;
  const there = target.pos >= 0 && target.pos < doc.content.size ? doc.nodeAt(target.pos) : null;
  if (there && matches(there)) return { view, node: there, pos: target.pos };
  if (selection instanceof NodeSelection && matches(selection.node)) return { view, node: selection.node, pos: selection.from };
  let best: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (matches(node) && (!best || Math.abs(pos - target.pos) < Math.abs(best.pos - target.pos))) best = { node, pos };
    return !node.isInline;
  });
  const found = best as { node: PMNode; pos: number } | null;
  return found ? { view, ...found } : null;
}

/** The element the editor draws a picture with. */
export function mediaElement(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom : null;
}

/** Changes a picture's attrs and keeps it selected. */
function update(view: EditorView, pos: number, attrs: Attrs): void {
  const node = view.state.doc.nodeAt(pos)!;
  const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  view.dispatch(tr);
}

export function setImageSize(target: ImageTarget, size: ImageSize): void {
  const found = findTarget(target);
  if (!found) {
    toast.add({ title: 'Couldn’t set the size. The image or video was changed or deleted.' });
    return;
  }
  if (found.node.attrs.width !== size) update(found.view, found.pos, { width: size });
  announce(`Size set to ${sizeLabel(size)}`);
  found.view.focus();
}

/** Where a picture sits on its line; left is the default and is stored as no value. */
export type ImageAlign = 'left' | 'center' | 'right';

export const IMAGE_ALIGNS: ReadonlyArray<{ value: ImageAlign; label: string }> = [
  { value: 'left', label: 'Align left' },
  { value: 'center', label: 'Align center' },
  { value: 'right', label: 'Align right' },
];

export function imageAlignOf(node: PMNode | null | undefined): ImageAlign {
  const align = node?.attrs.align;
  return align === 'center' || align === 'right' ? align : 'left';
}

export function setImageAlign(target: ImageTarget, align: ImageAlign): void {
  const found = findTarget(target);
  if (!found) return;
  if (imageAlignOf(found.node) !== align) {
    update(found.view, found.pos, { align: align === 'left' ? null : align });
    if (imageAlignOf(found.view.state.doc.nodeAt(found.pos)) !== align) return;
  }
  announce(IMAGE_ALIGNS.find(each => each.value === align)!.label);
  found.view.focus();
}

/** Runs a caption command on the picture a tool was opened on; answers whether the doc changed. */
export function onPicture(target: ImageTarget, command: (pos: number) => Command): boolean {
  const found = findTarget(target);
  if (!found) return false;
  const before = found.view.state.doc;
  const done = command(found.pos)(found.view.state, found.view.dispatch, found.view);
  if (done) found.view.focus();
  return done && !found.view.state.doc.eq(before);
}

export function resizeImage(target: ImageTarget, width: number): void {
  const found = findTarget(target);
  if (!found || found.node.attrs.width === width) return;
  update(found.view, found.pos, { width });
}

export function deleteImage(target: ImageTarget): void {
  const found = findTarget(target);
  if (!found) return;
  const { view, node, pos } = found;
  const tr = view.state.tr.delete(pos, pos + node.nodeSize);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))));
  view.dispatch(tr.scrollIntoView().setMeta(REMOVAL_SAID, true));
  view.focus();
  announce(showsVideo(node.attrs) ? 'Video removed' : 'Image removed');
}

export function openAltText(target: ImageTarget): void {
  const found = findTarget(target);
  if (!found) return;
  setImages({ alt: { ...target, text: typeof found.node.attrs.alt === 'string' ? found.node.attrs.alt.slice(0, ALT_MAX) : '' } });
}

/** Saves alt text; false when there was nothing to save. */
export function saveAltText(target: ImageTarget, text: string): boolean {
  const alt = cleanAlt(text);
  if (!alt) return false;
  const found = findTarget(target);
  if (!found) {
    toast.add({ title: 'Couldn’t save alt text. The image was removed.' });
    return true;
  }
  if (found.node.attrs.alt !== alt) update(found.view, found.pos, { alt: alt.slice(0, ALT_MAX) });
  found.view.focus();
  announce('Alt text saved');
  return true;
}

/** A picture's pixel size: what the browser decoded, else what the doc says. */
function naturalOf(node: PMNode, img: HTMLImageElement | null): { w: number; h: number } | null {
  if (img && img.naturalWidth > 0) return pixelDims(img.naturalWidth, img.naturalHeight);
  return storedDims(node.attrs.dims);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  return image.decode().then(() => image);
}

/** Said when a crop stays a frame over the whole picture, whose cut-out part can still be fetched. */
export const CROP_KEPT_WHOLE = 'People who can\u2019t edit this document might not see this image until you remove the part the crop hides.';

/** Said once the hidden part of a cropped image has been stripped into a new file. */
export const HIDDEN_PART_REMOVED = 'Hidden part removed. Editors can still see it in Crop.';

/** Said when the cut file came back for a picture that had changed meanwhile. */
export const CROP_NOT_APPLIED = 'Your crop wasn’t applied. Try again.';

/** Pictures a crop cut, by the file they were cut to: the whole picture's file, its size and the crop, so cropping again starts from all of it. */
const cutFrom = new Map<string, { blob: string; natural: { w: number; h: number }; crop: CropRect; mime: string | null }>();

/** Files whose cut failed once: leaving crop mode without a change doesn't try them again. */
const uncut = new Set<string>();

/** Picture types a canvas writes as they were; any other is cut to a PNG. */
const KEEPS_TYPE = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface WholePicture {
  blob: string;
  natural: { w: number; h: number };
  mime: string | null;
  name: string | null;
}

/** Uploads the cropped part of `whole`; null when it couldn't be made or sent. */
async function cutFile(whole: WholePicture, crop: CropRect): Promise<{ ref: string; mime: string } | null> {
  const type = whole.mime && KEEPS_TYPE.has(whole.mime) ? whole.mime : 'image/png';
  try {
    const part = await partOf(mediaSrc({ blob: whole.blob }), crop, type);
    const record = await upload(new File([part], whole.name ?? `cropped.${type.slice(6)}`, { type }));
    const ref = blobRef(record.id);
    cutFrom.set(ref, { blob: whole.blob, natural: whole.natural, crop, mime: whole.mime });
    return { ref, mime: record.contentType || type };
  } catch {
    uncut.add(whole.blob);
    return null;
  }
}

/**
 * Swaps every picture still showing `whole` framed by `crop` for the file of just that part, so the rest can't be
 * fetched from the doc. `history` says whether the swap is an undo step of its own.
 */
async function cutToCrop(tab: string, whole: WholePicture, crop: CropRect, history: boolean): Promise<void> {
  const cut = await cutFile(whole, crop);
  if (!cut) {
    toast.add({ title: CROP_KEPT_WHOLE });
    return;
  }
  const view = currentView();
  if (!view || view.isDestroyed || useEditor.getState().tab !== tab) return;
  if (suggestingNow()) {
    toast.add({ title: CROP_KEPT_WHOLE });
    return;
  }
  const dims = pixelDims(whole.natural.w * crop.w, whole.natural.h * crop.h);
  const tr = view.state.tr;
  view.state.doc.descendants((node, pos) => {
    const shown = node.type === schema.nodes.media && node.attrs.blob === whole.blob ? cropOf(node.attrs.crop) : null;
    // Attribute steps map cleanly, so undoing the crop afterwards still finds the picture.
    if (shown && sameCrop(shown, crop)) tr.setNodeAttribute(pos, 'blob', cut.ref).setNodeAttribute(pos, 'mime', cut.mime).setNodeAttribute(pos, 'crop', null).setNodeAttribute(pos, 'dims', dims);
    return !node.isInline;
  });
  if (!tr.docChanged) return;
  if (history) closeHistory(tr).setMeta('addToHistory', redoDepth(view.state) === 0);
  else tr.setMeta('addToHistory', false);
  view.dispatch(tr);
}

/** Crops a picture an earlier crop cut: from its whole file, and only once the new part is cut, so nothing shows the rest meanwhile. */
async function cropAgain(target: ImageTarget, whole: WholePicture, crop: CropRect, width: unknown): Promise<void> {
  const shownBlob = target.blob;
  const dom = (() => {
    const found = findTarget(target);
    return found ? mediaElement(found.view, found.pos) : null;
  })();
  dom?.classList.add('doc-crop-waiting');
  const cut = await cutFile(whole, crop);
  dom?.classList.remove('doc-crop-waiting');
  const found = findTarget(target);
  if (!cut || !found || found.node.attrs.blob !== shownBlob || cropOf(found.node.attrs.crop)) {
    toast.add({ title: CROP_NOT_APPLIED, type: 'error' });
    return;
  }
  update(found.view, found.pos, { blob: cut.ref, mime: cut.mime, crop: null, width, dims: pixelDims(whole.natural.w * crop.w, whole.natural.h * crop.h) });
  announce('Image cropped');
}

/** The picture's cropped part as bytes of `type`. */
async function partOf(src: string, crop: CropRect | null, type: string): Promise<Blob> {
  const image = await loadImage(src);
  const part = crop ?? FULL_CROP;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * part.w));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * part.h));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.drawImage(image, image.naturalWidth * part.x, image.naturalHeight * part.y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('No picture'))), type, 0.92));
}

/** The picture as PNG bytes, cut to its crop. */
const pngOf = (src: string, crop: CropRect | null): Promise<Blob> => partOf(src, crop, 'image/png');

export function copyImage(target: ImageTarget): void {
  const found = findTarget(target);
  if (!found) return;
  const src = mediaSrc(found.node.attrs);
  if (!src || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    toast.add({ title: 'Couldn’t copy the image' });
    return;
  }
  // The bytes are handed over as a promise, so the write still counts as part of the click.
  const item = new ClipboardItem({ 'image/png': pngOf(src, cropOf(found.node.attrs.crop)) });
  navigator.clipboard.write([item]).then(
    () => announce('Image copied'),
    () => toast.add({ title: 'Couldn’t copy the image' }),
  );
}

/** The picture a drawn `.doc-media` element shows, as a target. */
export function pictureTarget(view: EditorView, tab: string, element: HTMLElement): ImageTarget | null {
  if (!element.isConnected) return null;
  let pos: number;
  try {
    pos = view.posAtDOM(element, 0);
  } catch {
    return null;
  }
  for (const at of [pos, pos - 1]) {
    const node = at >= 0 ? view.state.doc.nodeAt(at) : null;
    if (node?.type === schema.nodes.media && view.nodeDOM(at) === element) return { tab, pos: at, blob: identityOf(node) };
  }
  return null;
}

/** Selects a picture and asks its bar to open the picture's menu at `at`, a point of the page (a right-click on it). */
export function openPictureMenu(view: EditorView, target: ImageTarget, at: { left: number; top: number }): void {
  const selection = NodeSelection.create(view.state.doc, target.pos);
  view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true));
  view.focus();
  setImages({ menuFor: { ...target, ...at } });
}

/* -------------------------------- view larger -------------------------------- */

const VIEW_FAILED = 'Couldn’t open the image. Try again.';

/** Whether the picture can be shown larger: it has an address to show. */
export function canViewLarger(node: PMNode | null | undefined): boolean {
  return !!node && node.type === schema.nodes.media && !!mediaSrc(node.attrs) && !showsVideo(node.attrs);
}

/** Shows the picture on its own, at its crop, over the page. */
export function viewLarger(target: ImageTarget): void {
  const found = findTarget(target);
  const src = found ? mediaSrc(found.node.attrs) : null;
  if (!found || !src) return;
  const crop = cropOf(found.node.attrs.crop);
  const element = found.view.nodeDOM(found.pos);
  const shownWidth = element instanceof HTMLElement ? element.getBoundingClientRect().width : 0;
  const alt = typeof found.node.attrs.alt === 'string' ? found.node.attrs.alt : '';
  const base = { tab: target.tab, pos: target.pos, blob: target.blob, alt, shownWidth };
  if (!crop) {
    setImages({ view: { ...base, src, made: false } });
    return;
  }
  setImages({ view: { ...base, src: null, made: false } });
  pngOf(src, crop).then(
    blob => {
      if (getImages().view?.blob !== target.blob) return;
      setImages({ view: { ...base, src: URL.createObjectURL(blob), made: true } });
    },
    () => closePictureView(true),
  );
}

/** Closes the viewer; `failed` says why in a toast. */
export function closePictureView(failed = false): void {
  const open = getImages().view;
  if (!open) return;
  if (open.made && open.src) URL.revokeObjectURL(open.src);
  setImages({ view: null });
  if (failed) toast.add({ title: VIEW_FAILED });
  findTarget(open)?.view.focus();
}

/* -------------------------------- download -------------------------------- */

const DOWNLOAD_FAILED = 'Couldn’t download the image. Try again.';
/** How long a picture may take before the page says it is working on it. */
const PREPARING_AFTER_MS = 600;
let preparing = false;
let shown: string | null = null;

function showDownloadToast(options: Parameters<typeof toast.add>[0]): void {
  if (shown) toast.close(shown);
  shown = toast.add({ ...options, onClose: () => void (shown = null) });
}

/** The picture as a file, cut to its crop: a JPEG stays a JPEG, anything else becomes a PNG. */
async function imageFile(src: string, crop: CropRect | null): Promise<{ blob: Blob; ext: 'png' | 'jpg' }> {
  const original = await fetch(src).then(response => response.blob());
  const jpeg = original.type === 'image/jpeg';
  if (!crop && (jpeg || original.type === 'image/png')) return { blob: original, ext: jpeg ? 'jpg' : 'png' };
  if (!jpeg) return { blob: await pngOf(src, crop), ext: 'png' };
  const image = await loadImage(src);
  const part = crop ?? FULL_CROP;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * part.w));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * part.h));
  canvas.getContext('2d')?.drawImage(image, image.naturalWidth * part.x, image.naturalHeight * part.y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('No JPEG');
  return { blob, ext: 'jpg' };
}

/** Offers the picture as a file at its crop, as {@link offerImageDownload} does. */
export async function downloadImage(target: ImageTarget, tabName: string | undefined, save: (name: string, data: Blob) => Promise<void>): Promise<void> {
  const found = findTarget(target);
  const src = found ? mediaSrc(found.node.attrs) : null;
  if (!found || !src) {
    showDownloadToast({ title: DOWNLOAD_FAILED, type: 'error' });
    return;
  }
  const crop = cropOf(found.node.attrs.crop);
  await offerImageDownload(async () => {
    const file = await imageFile(src, crop);
    return { name: imageFileName(tabName, file.ext), blob: file.blob };
  }, save);
}

/**
 * Makes a picture into a file with `make`, then offers it in an "Image ready" toast: the file is saved only when its
 * Download button is pressed. `save` keeps the file (the host's downloads, else the browser's).
 */
export async function offerImageDownload(make: () => Promise<{ name: string; blob: Blob }>, save: (name: string, data: Blob) => Promise<void>): Promise<void> {
  if (preparing) {
    showDownloadToast({ title: DOWNLOAD_FAILED, type: 'error' });
    return;
  }
  preparing = true;
  const waiting = setTimeout(() => showDownloadToast({ title: 'Preparing your image…', timeout: 0 }), PREPARING_AFTER_MS);
  try {
    const file = await make();
    clearTimeout(waiting);
    const { name } = file;
    let taken = false;
    const take = () => {
      if (taken) return;
      taken = true;
      if (shown) toast.close(shown);
      save(name, file.blob).then(
        () => showDownloadToast({ title: 'Image downloaded', type: 'success' }),
        () => showDownloadToast({ title: DOWNLOAD_FAILED, type: 'error' }),
      );
    };
    showDownloadToast({ title: 'Image ready', description: name, actionProps: { children: 'Download', onClick: take } });
  } catch {
    clearTimeout(waiting);
    showDownloadToast({ title: DOWNLOAD_FAILED, type: 'error' });
  } finally {
    preparing = false;
  }
}

/* ---------------------------------- crop ---------------------------------- */

/** Starts crop mode on the selected picture; false when it can't be cropped now. */
export function startCrop(target: ImageTarget): boolean {
  const found = findTarget(target);
  if (!found || getImages().crop) return false;
  const { view, node, pos } = found;
  const dom = mediaElement(view, pos);
  const page = view.dom.closest('.doc-page');
  const img = dom?.querySelector('img') ?? null;
  // A picture an earlier crop cut is cropped again from the whole one, framed where it was cut.
  const whole = typeof node.attrs.blob === 'string' ? cutFrom.get(node.attrs.blob) : undefined;
  const natural = whole?.natural ?? naturalOf(node, img);
  const src = whole ? mediaSrc({ blob: whole.blob }) : mediaSrc(node.attrs);
  if (!dom || !page || !natural || !src) {
    toast.add({ title: 'Can’t crop the image yet. Try again in a moment.' });
    return false;
  }
  const box = dom.getBoundingClientRect();
  const origin = page.getBoundingClientRect();
  if (!box.width) return false;
  const entry = whole?.crop ?? cropOf(node.attrs.crop) ?? FULL_CROP;
  const width = box.width / entry.w;
  const height = (width * natural.h) / natural.w;
  setImages({
    crop: {
      ...target,
      pos,
      src,
      natural,
      frame: { left: box.left - origin.left - entry.x * width, top: box.top - origin.top - entry.y * height, width, height },
      entry,
      rect: { ...entry },
      ...(whole ? { from: whole.blob } : {}),
    },
  });
  announce('Crop mode. Arrows move the image, plus and minus zoom, Tab picks an edge. Enter or Escape saves. Undo cancels.');
  return true;
}

function endCrop(): void {
  const session = getImages().crop;
  setImages({ crop: null });
  const found = session ? findTarget(session) : null;
  found?.view.focus();
}

/** Explicitly strips the cropped-out bytes from a cropped image on the page. */
export async function removeHiddenCropPart(target: ImageTarget): Promise<boolean> {
  const found = findTarget(target);
  if (!found) return false;
  const { node } = found;
  const crop = cropOf(node.attrs.crop);
  const blob = typeof node.attrs.blob === 'string' ? node.attrs.blob : null;
  if (!crop || !blob || suggestingNow()) return false;
  const img = mediaElement(found.view, found.pos)?.querySelector('img') ?? null;
  let natural = naturalOf(node, img);
  const src = mediaSrc(node.attrs);
  if (!natural && src) {
    try {
      const decoded = await loadImage(src);
      natural = pixelDims(decoded.naturalWidth, decoded.naturalHeight);
    } catch {
      // Handled below.
    }
  }
  if (!natural) return false;
  const whole: WholePicture = {
    blob,
    natural,
    mime: typeof node.attrs.mime === 'string' ? node.attrs.mime : null,
    name: typeof node.attrs.name === 'string' ? node.attrs.name : null,
  };
  await cutToCrop(target.tab, whole, crop, true);
  announce(HIDDEN_PART_REMOVED);
  toast.add({ title: HIDDEN_PART_REMOVED, type: 'success' });
  return true;
}

export function cancelCrop(): void {
  if (!getImages().crop) return;
  endCrop();
  announce('Cropping cancelled.');
}

/** Keeps the crop set in crop mode. */
export function applyCrop(): void {
  const session = getImages().crop;
  if (!session) return;
  const found = findTarget(session);
  const crop = storedCrop(session.rect);
  const before = storedCrop(session.entry);
  if (!found) {
    endCrop();
    toast.add({ title: 'Couldn’t apply the crop' });
    return;
  }
  const { node } = found;
  const name = typeof node.attrs.name === 'string' ? node.attrs.name : null;
  const own: WholePicture | null = typeof node.attrs.blob === 'string' ? { blob: node.attrs.blob, natural: session.natural, mime: typeof node.attrs.mime === 'string' ? node.attrs.mime : null, name } : null;
  if (sameCrop(crop, before)) {
    endCrop();
    announce('Crop unchanged');
    // A crop that was only a frame (an older one, the agent's, or one whose cut failed) is cut on the way out.
    const shown = cropOf(node.attrs.crop);
    if (shown && own && !session.from && !uncut.has(own.blob) && !suggestingNow()) void cutToCrop(session.tab, own, shown, true);
    return;
  }
  const width = widthAfterCrop(node.attrs.width, session.frame.width, crop);
  const whole = session.from ? cutFrom.get(String(node.attrs.blob)) : undefined;
  if (whole && crop) {
    endCrop();
    void cropAgain(session, { blob: whole.blob, natural: whole.natural, mime: whole.mime, name }, crop, width);
    return;
  }
  // Taking the crop off a cut picture brings back the whole one.
  const dims = whole ? whole.natural : naturalOf(node, null) ? node.attrs.dims : session.natural;
  update(found.view, found.pos, { crop, dims, width, ...(whole ? { blob: whole.blob, mime: whole.mime } : {}) });
  endCrop();
  const smaller = !!crop && crop.w < session.entry.w;
  announce(crop ? (smaller ? 'Image cropped, now smaller on the page' : 'Image cropped') : 'Crop removed');
  // In Suggesting mode the crop is refused, so there is nothing to cut.
  const kept = found.view.state.doc.nodeAt(found.pos);
  if (crop && own && kept?.attrs.blob === own.blob && sameCrop(cropOf(kept.attrs.crop), crop)) void cutToCrop(session.tab, own, crop, false);
}

export function setCropRect(rect: CropRect): void {
  const session = getImages().crop;
  if (session) setImages({ crop: { ...session, rect } });
}
