/// <reference types="vite/client" />

/**
 * Browser-side PDF importer using `pdfjs-dist`.
 *
 * Renders each PDF page into a crisp full-bleed slide picture matching the
 * PDF's aspect ratio (bounded by `parseDeckSize`) and extracts page text for
 * image alt text so imported slides stay searchable and accessible.
 */

import { importSize } from './import-size.ts';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  LIMITS,
  type ImageNode,
  type Slide,
} from '@openartifactsai/slides-core';
import { DeckImportError, importedSlideId, type ImportedAsset, type ImportedDeck, type ImportSummaryNote } from './import-model.ts';

const MAX_PDF_PAGES = LIMITS.slides;

export async function parsePdfFile(bytes: Uint8Array, filename: string, mark = 'source'): Promise<ImportedDeck> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes.slice(), useWorkerFetch: false, useSystemFonts: true });
  try {
    return await readPages(await task.promise, filename, mark);
  } catch (error) {
    if (error instanceof DeckImportError) throw error;
    if (error instanceof Error && error.name === 'PasswordException') throw new DeckImportError('locked');
    throw new DeckImportError('damaged');
  } finally {
    await task.destroy();
  }
}

async function readPages(doc: import('pdfjs-dist').PDFDocumentProxy, filename: string, mark: string): Promise<ImportedDeck> {
  const totalPages = doc.numPages;
  if (totalPages === 0) throw new DeckImportError('empty');

  const firstPage = await doc.getPage(1);
  const firstVp = firstPage.getViewport({ scale: 1 });
  const { size, width, height, padded } = importSize(firstVp.width, firstVp.height);
  const portraitDoc = firstVp.height > firstVp.width;

  const notes: ImportSummaryNote[] = [];
  if (padded) notes.push({ key: 'size', slides: [] });
  if (portraitDoc) {
    notes.push({ key: 'pdf', slides: [] });
  }
  if (totalPages > MAX_PDF_PAGES) {
    notes.push({
      key: 'end',
      slides: [],
    });
  }

  const slides: Slide[] = [];
  const assets: ImportedAsset[] = [];
  const count = Math.min(totalPages, MAX_PDF_PAGES);

  for (let p = 1; p <= count; p++) {
    const page = p === 1 ? firstPage : await doc.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const renderScale = Math.min(width / baseVp.width, height / baseVp.height);
    const vp = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new DeckImportError('big');
    await page.render({ canvas, canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.9),
    );
    const pngFallback =
      blob ??
      (await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png')));

    let alt = `Page ${p}`;
    try {
      const content = await page.getTextContent();
      const extracted = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (extracted) alt = extracted.slice(0, LIMITS.alt);
    } catch {
      // Text layer is optional.
    }

    const children: ImageNode[] = [];
    if (!pngFallback) throw new DeckImportError('big');
    const token = `__import_pdf_page_${p}__`;
    assets.push({
      token,
      name: `page-${p}.${pngFallback.type === 'image/webp' ? 'webp' : 'png'}`,
      mime: pngFallback.type,
      bytes: new Uint8Array(await pngFallback.arrayBuffer()),
      kind: 'image',
    });
    const imgW = Math.round(vp.width);
    const imgH = Math.round(vp.height);
    children.push({
      kind: 'image',
      src: token,
      alt,
      style: {
        position: 'absolute',
        left: `${Math.round((width - imgW) / 2)}px`,
        top: `${Math.round((height - imgH) / 2)}px`,
        width: `${imgW}px`,
        height: `${imgH}px`,
        'object-fit': 'contain',
      },
    });
    page.cleanup();
    canvas.width = canvas.height = 0;
    slides.push({
      id: importedSlideId(mark, p),
      hidden: false,
      style: { background: '#ffffff' },
      children,
      notes: '',
    });
  }

  return {
    title: filename.replace(/\.[^.]+$/, '') || 'Imported presentation',
    size,
    slides,
    assets,
    notes,
  };
}
