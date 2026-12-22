import { open, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  compileSlide, createSourceDeck, deckFormatKind, DECK_PATH, DECK_STYLESHEET_PATH, isFlatSlideHtml, LIMITS,
  parseDeckIndex, readSourceSlide, resolveOrder, slideIdFromPath, slidePath, slideTitle, SLIDES_DIR,
} from '@openartifactsai/slides-core';
import { HttpError } from './http.ts';
import type { ArtifactStore } from './store.ts';

async function optionalText(store: ArtifactStore, path: string): Promise<string | undefined> {
  try {
    if (store.resolve(path) !== resolve(store.resolve('.'), path)) return undefined;
    return (await store.read(path)).bytes.toString('utf8');
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return undefined;
    throw error;
  }
}

async function slideIds(store: ArtifactStore): Promise<string[]> {
  const ids: string[] = [];
  try {
    // As in ArtifactStore.list, skip links even if they lead to a private file inside the artifact.
    const dir = store.resolve(SLIDES_DIR);
    if (dir !== resolve(store.resolve('.'), SLIDES_DIR)) return [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const id = entry.isFile() && slideIdFromPath(SLIDES_DIR + entry.name);
      if (id) ids.push(id);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return ids;
}

// Only the root section controls skipping. Let the editor's parser handle its attributes,
// falling back to the whole slide if a long tag or a leading comment defeats the fast path.
async function slideText(store: ArtifactStore, id: string, headerOnly: boolean): Promise<string> {
  const file = await open(store.resolve(slidePath(id)), 'r');
  try {
    if ((await file.stat()).size > LIMITS.slideFileBytes) return `<section id="${id}"></section>`;
    if (headerOnly) {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(1024), 0, 1024, 0);
      const start = /^\s*<section\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(buffer.toString('utf8', 0, bytesRead));
      if (start) return start[0] + '</section>';
    }
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}

/** Resolve a one-based page just like the inline viewer, including all slides if every one is skipped. */
export async function previewSlide(store: ArtifactStore, page: number): Promise<{ id: string; count: number; title?: string }> {
  if (!Number.isSafeInteger(page) || page < 1) throw new HttpError(400, 'invalid_argument', 'Slide page must be a positive integer.');
  const { index } = parseDeckIndex(await optionalText(store, DECK_PATH));
  const order = resolveOrder(index.order, await slideIds(store));
  const source = deckFormatKind(index) === 'source'
    ? createSourceDeck(await optionalText(store, DECK_STYLESHEET_PATH), index.size)
    : undefined;
  const parse = (id: string, html: string, position: number) => source && !isFlatSlideHtml(html)
    ? readSourceSlide(html, source, { id, index: position, lints: false }).slide
    : compileSlide(html, { id, lints: false }).slide;

  const visible: string[] = [];
  for (const [position, id] of order.entries()) {
    const header = await slideText(store, id, true);
    if (!/hidden|data-deck-skip/i.test(header) || !parse(id, header, position).hidden) visible.push(id);
  }
  const pages = visible.length ? visible : order;
  const id = pages[page - 1];
  if (!id) throw new HttpError(400, 'invalid_argument', `No page ${page} in a deck with ${pages.length} pages.`);
  const title = slideTitle(parse(id, await slideText(store, id, false), order.indexOf(id)));
  return { id, count: pages.length, ...(title ? { title } : {}) };
}
