import { uiFormat, uiText } from '../i18n/locale.ts';
import { applySplices, escapeAttribute, getAttribute, parseDcDocument, parseTemplate, type Splice } from '@openartifactsai/dc';
import { cleanNoteCss } from '@openartifactsai/design-core';
import type { ClipboardPayload, ElementsPayload } from './clipboard-data.ts';

export const IMAGE_COUNT = 20;
export const IMAGE_LENGTH = 6 * 1024 * 1024;
export const TOTAL_LENGTH = 8 * 1024 * 1024;
export const OUT_OF_ROOM = Symbol('image cache full');
export type CachedPicture = string | null | typeof OUT_OF_ROOM;

const MIME = /^data:image\/(png|jpeg|gif|webp|avif|svg\+xml);base64,/i;

/** Only uploads and relative project images are read from the open work. */
export function imageKey(src: string, file = ''): string | null {
  if (/^\/_blob\/[a-f0-9]{32}$/i.test(src)) return src;
  if (!src || /^[a-z][\w+.-]*:|^[\\/]|[\\{}]/i.test(src)) return null;
  try {
    const address = new URL(src, new URL(file, 'https://local.invalid/project/'));
    if (address.origin !== 'https://local.invalid' || !address.pathname.startsWith('/project/')) return null;
    const name = address.pathname.slice('/project/'.length);
    return /\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(name) ? (file ? 'project/' + name : name) : null;
  } catch {
    return null;
  }
}

type MapSource = (key: string, src: string) => string | null;

/** Visit image attributes only. A script or a text node may contain the same path. */
function mapMarkup(text: string, path: string, visit: MapSource, document = false): string {
  const part = document ? parseDcDocument(text).template : { text, start: 0 };
  if (!part || !/<(?:img|video|image)\b/i.test(part.text)) return text;
  const changes: Splice[] = [];
  for (const element of parseTemplate(part.text).elements) {
    const key = element.tag === 'img' ? 'src' : element.tag === 'video' ? 'poster' : element.tag === 'image' ? 'href' : null;
    if (!key) continue;
    const attr = getAttribute(element, key) ?? (key === 'href' ? getAttribute(element, 'xlink:href') : null);
    if (!attr?.value) continue;
    const image = imageKey(attr.value, path);
    if (!image) continue;
    const next = visit(image, attr.value);
    if (next === attr.value) continue;
    changes.push({ start: part.start + attr.start, end: part.start + attr.end, text: next ? `${attr.name}="${escapeAttribute(next)}"` : '' });
  }
  return applySplices(text, changes);
}

function mapImages(payload: ClipboardPayload, visit: MapSource, moving = false): ClipboardPayload {
  const elements = (part: ElementsPayload): ElementsPayload => ({
    ...part,
    html: part.html.map(html => mapMarkup(html, part.board, visit)),
    ...(part.rendered ? { rendered: part.rendered.map(html => html ? mapMarkup(html, part.board, visit) : html) } : {}),
  });
  if (payload.kind === 'elements') return elements(payload);
  if (payload.kind === 'mixed') return { kind: 'mixed', elements: payload.elements.map(elements) };
  return {
    ...payload,
    boards: payload.boards.map(b => ({ ...b, source: mapMarkup(b.source, b.path, visit, true) })),
    notes: payload.notes.flatMap(note => {
      if (note.kind !== 'image') return [note];
      if (note.video) return moving ? [] : [note];
      const key = typeof note.src === 'string' && imageKey(note.src);
      if (!key || !note.src) return !moving || (typeof note.src === 'string' && note.src.toLowerCase().startsWith('data:image/')) ? [note] : [];
      const src = visit(key, note.src);
      return src ? [{ ...note, src, ...(moving ? { css: cleanNoteCss(note.css), cutout: undefined } : {}) }] : [];
    }),
  };
}

export function imageKeys(payload: ClipboardPayload): string[] {
  const keys = new Set<string>();
  mapImages(payload, (key, src) => { keys.add(key); return src; });
  return [...keys];
}

export function packImages(payload: ClipboardPayload, tab: string, read: (key: string) => CachedPicture | undefined) {
  const keys = imageKeys(payload);
  const skipped = { waiting: 0, invalid: 0, full: 0, over: 0 };
  if (!keys.length && payload.kind !== 'objects') return { payload, skipped };
  const images: [string, string][] = [];
  let room = TOTAL_LENGTH - new TextEncoder().encode(JSON.stringify(payload)).length;
  for (const [index, key] of keys.entries()) {
    if (index >= IMAGE_COUNT) { skipped.over++; continue; }
    const data = read(key);
    if (data === undefined) skipped.waiting++;
    else if (data === OUT_OF_ROOM) skipped.full++;
    else if (!data || data.length > IMAGE_LENGTH || !MIME.test(data)) skipped.invalid++;
    else if (data.length > room) skipped.full++;
    else {
      images.push([key, data]);
      room -= data.length;
    }
  }
  return { payload: { ...payload, transfer: { tab, images } }, skipped };
}

export function pastedFromCanvas(payload: ClipboardPayload): string {
  if (payload.kind !== 'objects') {
    const count = payload.kind === 'elements' ? payload.html.length : payload.elements.reduce((n, part) => n + part.html.length, 0);
    const label = count === 1 ? uiText('1 element') : uiFormat`${count} elements`;
    return uiFormat`Pasted ${label} from another canvas`;
  }
  const { boards, notes } = payload;
  const n = notes.length;
  const labels: string[] = [];
  if (boards.length) labels.push(boards.length === 1 ? uiText('1 artboard') : uiFormat`${boards.length} artboards`);
  if (n) {
    if (notes.every(item => item.kind === 'image')) labels.push(n === 1 ? uiText('1 image') : uiFormat`${n} images`);
    else if (notes.every(item => item.kind === 'section')) labels.push(n === 1 ? uiText('1 section') : uiFormat`${n} sections`);
    else if (notes.every(item => !item.kind || item.kind === 'title1' || item.kind === 'sticky')) labels.push(n === 1 ? uiText('1 note') : uiFormat`${n} notes`);
    else if (notes.every(item => ['line', 'arrow', 'rect', 'pen', 'oval'].includes(item.kind ?? ''))) labels.push(n === 1 ? uiText('1 shape') : uiFormat`${n} shapes`);
    else labels.push(n === 1 ? uiText('1 canvas object') : uiFormat`${n} canvas objects`);
  }
  const label = labels.length === 2 ? uiFormat`${labels[0]} and ${labels[1]}` : labels[0];
  return uiFormat`Pasted ${label} from another canvas`;
}

function asFile(data: string): File | null {
  const match = MIME.exec(data);
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  const raw = atob(data.slice(match[0].length));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  return new File([bytes], `Image.${kind === 'svg+xml' ? 'svg' : kind}`, { type: 'image/' + kind });
}

/** Reuse a new upload for every occurrence of the image. Missing pictures never resolve to an unrelated local file. */
export async function unpackImages(payload: ClipboardPayload, upload: (file: File) => Promise<string>) {
  const { transfer, ...local } = payload;
  const wanted = new Set(imageKeys(local));
  const placed = new Map<string, string>();
  let room = TOTAL_LENGTH;
  const images = Array.isArray(transfer?.images) ? transfer.images : [];
  for (const pair of images.slice(0, IMAGE_COUNT)) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [key, data] = pair;
    if (!wanted.has(key) || placed.has(key) || typeof data !== 'string' || data.length > IMAGE_LENGTH || data.length > room) continue;
    room -= data.length;
    try {
      const file = asFile(data);
      if (file) placed.set(key, await upload(file));
    } catch {
      // Other pictures and text can still be pasted.
    }
  }
  let lostEffects = 0;
  if (local.kind === 'objects') for (const note of local.notes) {
    if (note.kind !== 'image' || !note.css || !note.src || !placed.has(imageKey(note.src) ?? '')) continue;
    if (Object.keys(cleanNoteCss(note.css) ?? {}).length !== Object.keys(note.css).length) lostEffects++;
  }
  return {
    payload: mapImages(local, key => placed.get(key) ?? null, true),
    missing: wanted.size - placed.size,
    videos: local.kind === 'objects' ? local.notes.filter(n => n.video).length : 0,
    lostEffects,
  };
}
