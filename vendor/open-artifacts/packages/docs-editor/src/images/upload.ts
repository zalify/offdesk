/** Adding pictures and videos: from a paste, a drop or the file picker, uploaded to the host and put in as `media` atoms. */
import { blobRef } from '@openartifactsai/docs-core';
import { type AssetRecord, isArtifactError } from '@openartifactsai/runtime';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import type { Attrs, Node as PMNode } from 'prosemirror-model';
import { NodeSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { maybeSession } from '../app/session.ts';
import { getDocs } from '../app/store.ts';
import { currentView, useEditor } from '../editor/format.ts';
import { schema } from '../editor/schema.ts';
import { addedMessage, firstOfMessage, isVideoType, judgeImageFile, MAX_IMAGE_FILES, type MediaRefusal, PICK_TYPES, pixelDims, placeholderBox, refusalMessages, VIDEO_TYPES } from './geometry.ts';
import { addPending, liveUploads, markReplacing, pendingPos, removePending } from './pending.ts';
import { dropPlace } from './place.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { showNotice } from '../suggest/store.ts';
import { REFUSALS, UPLOADED } from '../suggest/typing.ts';

const { nodes } = schema;

/** True when this viewer may add pictures to the open doc. */
export function canAddImages(): boolean {
  return !!maybeSession()?.assets && getDocs().writable;
}

let serial = 0;
const nextId = () => `upload-${Date.now().toString(36)}-${(serial += 1)}`;

/** What the pickers ask for: pictures, or videos. */
export type MediaKind = keyof typeof PICK_TYPES;

/** The pixel size of a picture file, or null when the browser can't read it. */
async function decodeDims(file: Blob): Promise<{ w: number; h: number } | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return pixelDims(image.naturalWidth, image.naturalHeight);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The frame size of a video file, or null when the browser can't read it. */
function videoDims(file: Blob): Promise<{ w: number; h: number } | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  return new Promise<{ w: number; h: number } | null>(resolve => {
    const timer = setTimeout(() => resolve(null), 10000);
    video.addEventListener('loadedmetadata', () => (clearTimeout(timer), resolve(pixelDims(video.videoWidth, video.videoHeight))), { once: true });
    video.addEventListener('error', () => (clearTimeout(timer), resolve(null)), { once: true });
    video.src = url;
  }).finally(() => {
    video.removeAttribute('src');
    URL.revokeObjectURL(url);
  });
}

/** A picture's or a video's size, read from the file; null when it can't be read (a damaged file). */
const probeDims = (file: File): Promise<{ w: number; h: number } | null> => (VIDEO_TYPES.has(file.type.toLowerCase()) ? videoDims(file) : decodeDims(file));

/** The name a refusal calls a file by. */
const nameOf = (file: File, index: number): string => file.name || (index ? `file ${index + 1}` : 'file');

/** Says each kind of refusal once. */
function sayRefusals(refused: readonly { kind: MediaRefusal; name: string }[]): void {
  for (const title of refusalMessages(refused)) toast.add({ title, type: 'error' });
}

async function rasterizeSvg(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > 16_000_000) throw new Error('Invalid image size');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion is unavailable');
    context.drawImage(image, 0, 0);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('Image conversion failed');
    return new File([png], file.name.replace(/\.svg$/i, '') + '.png', { type: 'image/png' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function upload(file: File): Promise<AssetRecord> {
  const assets = maybeSession()?.assets;
  if (!assets) throw new Error('This doc can’t take uploads.');
  const picture = file.type.toLowerCase() === 'image/svg+xml' ? await rasterizeSvg(file) : file;
  return assets.upload(picture, picture.name ? { name: picture.name } : undefined);
}

/** The attrs of a picture just uploaded. */
function mediaAttrs(record: AssetRecord, file: File, dims: { w: number; h: number } | null): Attrs {
  return {
    blob: blobRef(record.id),
    mime: record.contentType || file.type || null,
    name: file.name ? file.name.slice(0, 512) : null,
    dims,
  };
}

/** The view of `tab`, while it is the one shown. */
function viewOf(tab: string): EditorView | null {
  const view = currentView();
  return view && !view.isDestroyed && useEditor.getState().tab === tab ? view : null;
}

/** Makes the selection a place inline content can go, adding an empty paragraph when it is on a block, and returns it. */
export function inlinePlace(tr: Transaction): number {
  if (!tr.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  if ($from.parent.inlineContent && $from.parent.type !== nodes.codeBlock) return $from.pos;
  const paragraph = nodes.paragraph!.create();
  let at = $from.parent.type === nodes.codeBlock ? $from.after() : tr.selection.to;
  const $at = tr.doc.resolve(at);
  if (!$at.parent.canReplaceWith($at.index(), $at.index(), nodes.paragraph!)) at = $from.depth >= 1 ? $from.after(1) : tr.doc.content.size;
  tr.insert(at, paragraph);
  return at + 1;
}

/** Puts a picture in at `pos`: inline where text can go, else in a paragraph of its own after the block there. */
export function insertMediaAt(tr: Transaction, pos: number, node: PMNode): void {
  const $pos = tr.doc.resolve(Math.min(pos, tr.doc.content.size));
  if ($pos.parent.inlineContent && $pos.parent.type !== nodes.codeBlock) {
    tr.insert($pos.pos, node);
    return;
  }
  const at = $pos.depth >= 1 ? $pos.after(1) : tr.doc.content.size;
  tr.insert(at, nodes.paragraph!.create(null, node));
}

function verdicts(files: readonly File[]): { taken: File[]; refused: { kind: MediaRefusal; name: string }[] } {
  const taken: File[] = [];
  const refused: { kind: MediaRefusal; name: string }[] = [];
  for (const [index, file] of files.entries()) {
    const verdict = judgeImageFile(file);
    if (verdict === 'ok') taken.push(file);
    else refused.push({ kind: verdict, name: nameOf(file, index) });
  }
  return { taken, refused };
}


const failMessage = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Try again in a moment.');

/**
 * Uploads `files` and puts each picture in where the selection is (or at `at`), in the order given. While they
 * upload a box holds each one's place; one that fails is left out and a toast says why.
 */
export function addImageFiles(view: EditorView, files: readonly File[], at?: number, picked = false): boolean {
  if (!canAddImages()) {
    toast.add({ title: 'You can’t add images to this doc' });
    return false;
  }
  // In Suggesting, only what the person uploads with the file picker goes in, as a suggestion of theirs, where the
  // caret is in a line; pasted or dropped files are refused.
  const suggesting = suggestingNow();
  if (suggesting && (!picked || !view.state.selection.$to.parent.inlineContent || view.state.selection.$to.parent.type === nodes.codeBlock)) {
    showNotice(picked ? REFUSALS.notYet : REFUSALS.uploads);
    return true;
  }
  if (files.length > MAX_IMAGE_FILES) toast.add({ title: firstOfMessage(files.length) });
  const { taken, refused } = verdicts(files.slice(0, MAX_IMAGE_FILES));
  sayRefusals(refused);
  if (!taken.length) return refused.length > 0;
  const tab = useEditor.getState().tab;
  if (!tab) return false;

  const tr = view.state.tr;
  const pos = suggesting ? tr.selection.to : at === undefined ? inlinePlace(tr) : dropPlace(tr, at);
  const room = view.dom.clientWidth || 640;
  const ids = taken.map(() => nextId());
  for (const id of ids) liveUploads.add(id);
  addPending(tr, ids.map(id => ({ id, pos, box: placeholderBox(null, room) })));
  view.dispatch(tr.scrollIntoView());
  announce('Uploading…');

  // A file the browser can't read is damaged: it is left out before it is uploaded.
  const results = taken.map(async file => {
    const dims = await probeDims(file);
    if (!dims) return { file, dims, record: null };
    return { file, dims, record: await upload(file) };
  });
  // Each is awaited in turn below; this keeps a later one's failure from being reported as unhandled meanwhile.
  for (const result of results) result.catch(() => undefined);
  void (async () => {
    const added: File[] = [];
    const later: { kind: MediaRefusal; name: string }[] = [];
    // What the host itself refused (not a picture after all, no room left), each said once in its words.
    const refusedWords = new Set<string>();
    for (const [index, result] of results.entries()) {
      const id = ids[index]!;
      const name = nameOf(taken[index]!, index);
      try {
        const { file, dims, record } = await result;
        const live = viewOf(tab);
        const place = live ? pendingPos(live.state, id) : null;
        if (!record) {
          later.push({ kind: 'damaged', name });
          if (live && place !== null) live.dispatch(removePending(live.state.tr, [id]));
          continue;
        }
        if (!live || place === null) continue;
        if (!live.editable || suggesting !== suggestingNow()) {
          live.dispatch(removePending(live.state.tr, [id]));
          later.push({ kind: 'failed', name });
          continue;
        }
        const picture = nodes.media!.create(mediaAttrs(record, file, dims));
        // In Suggesting the picture is written as the person's suggestion apart from this transaction: the box goes first.
        if (suggesting) live.dispatch(removePending(live.state.tr, [id]));
        const done = suggesting ? live.state.tr.setMeta(UPLOADED, true) : removePending(live.state.tr, [id]);
        insertMediaAt(done, place, picture);
        live.dispatch(done);
        added.push(file);
      } catch (error) {
        if (isArtifactError(error, 'invalid')) refusedWords.add(error.message);
        else later.push({ kind: 'failed', name });
        const live = viewOf(tab);
        if (live) live.dispatch(removePending(live.state.tr, [id]));
      } finally {
        liveUploads.delete(id);
      }
    }
    sayRefusals(later);
    for (const title of refusedWords) toast.add({ title, type: 'error' });
    if (added.length) announce(addedMessage(added.filter(file => !VIDEO_TYPES.has(file.type.toLowerCase())).length, added.filter(file => VIDEO_TYPES.has(file.type.toLowerCase())).length));
  })();
  return true;
}

/** Asks for picture or video files with the system's file picker; empty when none were chosen. */
function chooseFiles(multiple: boolean, kind: MediaKind): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = PICK_TYPES[kind];
    input.multiple = multiple;
    input.style.display = 'none';
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish([...(input.files ?? [])]));
    input.addEventListener('cancel', () => finish([]));
    document.body.append(input);
    input.click();
  });
}

/** Opens the file picker and puts the pictures (or videos) chosen in at the cursor of the tab shown. */
export async function pickImage(kind: MediaKind = 'image'): Promise<void> {
  if (!canAddImages()) {
    toast.add({ title: 'You can’t add images to this doc' });
    return;
  }
  const view = currentView();
  if (!view) return;
  const tab = useEditor.getState().tab;
  const files = await chooseFiles(true, kind);
  const live = tab ? viewOf(tab) : null;
  if (!files.length || !live) return;
  addImageFiles(live, files, undefined, true);
  live.focus();
}

/** Opens the file picker and puts the picture chosen in place of the one at `pos`, keeping its size. */
export async function replaceImage(pos: number): Promise<void> {
  const view = currentView();
  const tab = useEditor.getState().tab;
  if (!view || !tab || !canAddImages()) return;
  const before = view.state.doc.nodeAt(pos);
  if (before?.type !== nodes.media) return;
  const noun = isVideoType(before.attrs.mime) ? 'video' : 'image';
  const [file] = await chooseFiles(false, noun);
  if (!file) return;
  const verdict = judgeImageFile(file);
  if (verdict !== 'ok') {
    sayRefusals([{ kind: verdict, name: nameOf(file, 0) }]);
    return;
  }
  const live = viewOf(tab);
  const node = live?.state.doc.nodeAt(pos);
  if (!live || node?.type !== nodes.media || node.attrs.blob !== before.attrs.blob) {
    toast.add({ title: `Couldn’t replace the ${noun}. It was changed or deleted.` });
    return;
  }
  const id = nextId();
  liveUploads.add(id);
  live.dispatch(markReplacing(live.state.tr, id, pos));
  announce('Uploading…');
  try {
    const dims = await probeDims(file);
    if (!dims) {
      sayRefusals([{ kind: 'damaged', name: nameOf(file, 0) }]);
      const now = viewOf(tab);
      if (now) now.dispatch(removePending(now.state.tr, [id]));
      return;
    }
    const record = await upload(file);
    const now = viewOf(tab);
    const place = now ? pendingPos(now.state, id) : null;
    const target = place === null ? null : now?.state.doc.nodeAt(place);
    if (!now || place === null || target?.type !== nodes.media) {
      toast.add({ title: `Couldn’t replace the ${noun}. It was deleted.` });
      return;
    }
    const tr = removePending(now.state.tr, [id]);
    tr.setNodeMarkup(place, undefined, { ...target.attrs, ...mediaAttrs(record, file, dims), src: null, url: null, crop: null, alt: null });
    tr.setSelection(NodeSelection.create(tr.doc, place));
    now.dispatch(tr);
    announce(isVideoType(file.type) ? 'Video replaced' : 'Image replaced');
  } catch (error) {
    toast.add({ title: `Couldn’t replace the ${noun}`, description: failMessage(error) });
    const now = viewOf(tab);
    if (now) now.dispatch(removePending(now.state.tr, [id]));
  } finally {
    liveUploads.delete(id);
  }
}

/** The picture files among what was pasted or dropped. */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = [...data.files];
  if (files.length) return files;
  const out: File[] = [];
  for (const item of data.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) out.push(file);
  }
  return out;
}
