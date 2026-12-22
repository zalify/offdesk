/**
 * High-level orchestration for importing a `.pptx` or `.pdf` file into the
 * open deck: reading/parsing, uploading media blobs, writing `project/sound/*`,
 * `project/slides/*.html`, and `project/deck.json`, resuming interrupted
 * imports, and formatting user-facing import summary notes.
 */

import {
  DECK_PATH,
  SOUND_DIR,
  serializeDeckIndex,
  serializeSlide,
  slideIdFromPath,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { isArtifactError, type PublishBatch } from '@openartifactsai/runtime';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { applyRemote, flush } from '../services/sync.ts';
import { importMessages } from './import-messages.ts';
import { fileMark, importBatches, planImport } from './import-plan.ts';
import { session, type Session } from '../services/session.ts';
import { isDirty, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { parsePdfFile } from './pdf-import.ts';
import { parsePptxFile } from './pptx-import.ts';
import { DeckImportError, type ImportedAsset, type ImportSummaryNote } from './import-model.ts';

export type ImportStage =
  | { phase: 'reading' }
  | { phase: 'uploading'; done: number; total: number }
  | { phase: 'saving' };

export interface ImportOutcome {
  slideCount: number;
  notes: string[];
}

export function isKeynoteFile(file: File): boolean {
  return /\.key$/i.test(file.name);
}

export function importErrorWords(why: DeckImportError['why']): string {
  switch (why) {
    case 'other-file':
      return uiText('That isn\u2019t the file these slides came from. Choose the same file.');
    case 'locked':
      return uiText('That file has a password. Remove it and try again.');
    case 'old':
      return uiText('That file is in an older format. Save it as .pptx and try again.');
    case 'empty':
      return uiText('That file has no slides. Try another file.');
    case 'big':
      return uiText('That file is too large or complex to import. Split it and try again.');
    default:
      return uiText('Couldn\u2019t read that file. It may be damaged. Try another file.');
  }
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function safeSoundName(name: string, idx: number): string {
  const ext = name.toLowerCase().endsWith('.wav') ? 'wav' : 'mp3';
  const base = name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || `sound-${idx}`}.${ext}`;
}

async function storeAsset(
  host: Session, asset: ImportedAsset, mark: string, existing: ReadonlySet<string>,
): Promise<string | null> {
  if (asset.kind === 'sound') {
    const number = Number(asset.token.replace(/\D/g, ''));
    const path = `${SOUND_DIR}${mark.slice(0, 12)}-${number}-${safeSoundName(asset.name, number)}`;
    if (!existing.has(path)) {
      await host.artifact.publish({ [path]: { content: toBase64(asset.bytes), encoding: 'base64', ifMatch: null } });
    }
    return path;
  }
  if (!host.assets) return null;
  const blob = new Blob([Uint8Array.from(asset.bytes)], { type: asset.mime });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return (await host.assets.upload(blob, { name: asset.name })).url;
    } catch (error) {
      if (!isArtifactError(error, 'unavailable') || attempt === 2) break;
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  return null;
}

function resolveMedia(node: SlideNode, urls: ReadonlyMap<string, string>): SlideNode[] {
  if (node.kind === 'image') {
    const { video, ...picture } = node;
    const src = node.src && urls.get(node.src);
    if (!src) return [];
    const media = video?.src && urls.get(video.src);
    return [{ ...picture, src, ...(media ? { video: { ...video, src: media } } : {}) }];
  }
  if (node.kind === 'box') {
    return [{ ...node, children: node.children.flatMap(c => resolveMedia(c, urls)) }];
  }
  return [node];
}

function formatSummaryNote(note: ImportSummaryNote): string {
  if (note.key === 'comment') {
    const slide = uiFormat`Slide ${note.slide}`;
    const label = note.author ? `${slide}, ${note.author}` : slide;
    return `${label}: \u201c${note.text}\u201d`;
  }
  const what = note.key === 'substitution'
    ? uiFormat`The font \u201c${note.from}\u201d is replaced by ${note.to}`
    : importMessages[note.key]();
  if (note.slides.length === 0) return what;
  if (note.slides.length <= 4) {
    const slides = note.slides.join(', ');
    return note.slides.length === 1
      ? uiFormat`${what} (slide ${slides})`
      : uiFormat`${what} (slides ${slides})`;
  }
  return uiFormat`${what} (${note.slides.length} slides)`;
}

export async function runDeckImport(
  file: File,
  onProgress: (stage: ImportStage) => void,
  options: { resume?: boolean } = {},
): Promise<ImportOutcome> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.ppt')) throw new DeckImportError('old');
  if (!lower.endsWith('.pptx') && !lower.endsWith('.pdf')) {
    throw new DeckImportError('damaged');
  }

  onProgress({ phase: 'reading' });
  const buffer = await file.arrayBuffer();
  const mark = await fileMark(buffer);
  const resume = options.resume === true;
  if (resume && useDeck.getState().index.importing?.mark !== mark) throw new DeckImportError('other-file');
  const kind = lower.endsWith('.pdf') ? 'pdf' : 'pptx';
  const parse = kind === 'pdf' ? parsePdfFile : parsePptxFile;
  const parsed = await parse(new Uint8Array(buffer), file.name, mark);
  const host = session();
  await flush();
  const listing = await host.artifact.list();
  const existing = new Set(Object.keys(listing));
  if (!resume && [...existing].some(path => slideIdFromPath(path))) throw new Error('This deck already contains slides.');
  const state = useDeck.getState();
  const plan = planImport(state.index, parsed, mark, existing, resume);
  // Schedule each asset with the first unsaved page that uses it. Later
  // uploads may fail, but completed batches can already be reopened.
  const pending = new Map(parsed.assets.map(asset => [asset.token, asset]));
  const encoder = new TextEncoder();
  let total = 0;
  const files = plan.pages.map(page => {
    const uploads: ImportedAsset[] = [];
    const take = (token?: string): void => {
      const asset = token && pending.get(token);
      if (!asset) return;
      uploads.push(asset);
      pending.delete(asset.token);
      total++;
    };
    const collect = (node: SlideNode): void => {
      if (node.kind === 'box') node.children.forEach(collect);
      if (node.kind === 'image') {
        take(node.src);
        take(node.video?.src);
      }
    };
    page.slide.children.forEach(collect);
    return { ...page, uploads, bytes: encoder.encode(serializeSlide(page.slide)).length };
  });
  const batches = importBatches(files);
  if (!batches.length) batches.push([]);
  const urls = new Map<string, string>();
  let done = 0;
  let uploadFailures = 0;
  let remaining = plan.count;
  let expectedHash = state.indexHash;
  const started = state.index.importing?.at ?? new Date().toISOString();
  for (const [i, group] of batches.entries()) {
    for (const asset of group.flatMap(entry => entry.uploads)) {
      onProgress({ phase: 'uploading', done: ++done, total });
      const url = await storeAsset(host, asset, mark, existing);
      if (url) urls.set(asset.token, url);
      else if (kind === 'pdf') throw new Error('Failed to store a PDF page.');
      else uploadFailures++;
    }
    onProgress({ phase: 'saving' });
    const current = useDeck.getState();
    if (current.readOnly || isDirty(current) || current.indexHash !== expectedHash) {
      throw new Error('The deck changed during import.');
    }
    remaining -= group.filter(entry => !entry.layout).length;
    const index = { ...plan.index };
    if (i === batches.length - 1) delete index.importing;
    else {
      index.importing = {
        mark, last: state.index.importing?.last ?? index.order.at(-1), kind, total: parsed.slides.length,
        done: parsed.slides.length - remaining, at: started,
      };
    }
    const batch: PublishBatch = {
      [DECK_PATH]: { content: serializeDeckIndex(index), ifMatch: expectedHash },
    };
    for (const { path, slide } of group) {
      const children = slide.children.flatMap(node => resolveMedia(node, urls));
      batch[path] = { content: serializeSlide({ ...slide, children }), ifMatch: null };
    }
    const contents = new Map(Object.entries(batch).map(([path, file]) => [path, file!.content]));
    const { hashes } = await host.artifact.publish(batch);
    expectedHash = hashes[DECK_PATH] ?? null;
    await applyRemote(hashes, { contents });
    if (!resume && !i && index.order[0]) useView.getState().showSlide(index.order[0]);
  }

  const formattedNotes = parsed.notes.map(formatSummaryNote);
  if (plan.layoutsOmitted && !parsed.notes.some(note => note.key === 'layouts')) formattedNotes.push(importMessages.layouts());
  if (uploadFailures > 0) {
    formattedNotes.push(
      uploadFailures === 1
        ? uiText('1 image, video, or font couldn\u2019t be uploaded')
        : uiFormat`${uploadFailures} images, videos, or fonts couldn\u2019t be uploaded`,
    );
  }

  return { slideCount: plan.count, notes: formattedNotes };
}
