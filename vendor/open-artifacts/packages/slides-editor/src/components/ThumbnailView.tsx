/** A static preview reads the outline, stylesheet and just one slide. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createLoadReader } from '@openartifactsai/editor-kit';
import { DECK_PATH, DECK_STYLESHEET_PATH, SLIDE_HEIGHT, SLIDE_WIDTH, parseDeckIndex, resolveOrder, slideIdFromPath, slidePath, type Slide } from '@openartifactsai/slides-core';
import { startSession, resolveSrc } from '../services/session.ts';
import { configureDeck, deckFaces, readSlide } from '../state/deck.ts';
import { linkedSlide, readSlideLink } from '../lib/slide-link.ts';
import { fontsReady, syncDeckFonts } from '../render/fonts.ts';
import { useElementSize } from '../render/SlideView.tsx';
import { ViewedSlide } from './InlineView.tsx';

async function loadPreview(): Promise<Slide | null> {
  const { artifact } = await startSession();
  const reader = createLoadReader();
  const listing = await reader.run('list', () => artifact.list());
  const read = (path: string) => reader.run(path, () => artifact.readText(path));
  const [outline, css] = await Promise.all([
    listing[DECK_PATH] ? read(DECK_PATH) : undefined,
    listing[DECK_STYLESHEET_PATH] ? read(DECK_STYLESHEET_PATH) : undefined,
  ]);
  const { index } = parseDeckIndex(outline);
  const ids = Object.keys(listing).map(slideIdFromPath).filter((id): id is string => !!id);
  const order = resolveOrder(index.order, ids);
  const requested = readSlideLink(location.hash);
  const id = (requested && linkedSlide(requested, order)) || (index.cover && order.includes(index.cover) ? index.cover : order[0]);
  if (!id) return null;
  configureDeck(index, css, ids);
  syncDeckFonts(index.faces, resolveSrc);
  const result = readSlide(id, await read(slidePath(id)), deckFaces(index));
  return result.held ? null : result.slide;
}

function waitForImage(image: HTMLImageElement, signal: AbortSignal): Promise<void> {
  image.loading = 'eager';
  if (!image.hasAttribute('data-skip-decode') && image.decode) return image.decode().catch(() => undefined);
  if (image.complete) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => resolve();
    image.addEventListener('load', done, { signal, once: true });
    image.addEventListener('error', done, { signal, once: true });
  });
}

let preview: Promise<Slide | null> | undefined;
export function ThumbnailView(): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const size = useElementSize(box);
  const [slide, setSlide] = useState<Slide | null>();
  const scale = size ? Math.min(size.w / SLIDE_WIDTH, size.h / SLIDE_HEIGHT) : 0;
  useEffect(() => {
    let live = true;
    preview ??= loadPreview().catch(() => null);
    void preview.then(result => { if (live) setSlide(result); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const parent = box.current;
    if (!parent || slide === undefined || scale <= 0) return;
    const controller = new AbortController();
    const root = document.documentElement;
    const finish = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      root.toggleAttribute('data-thumb-blank', !slide);
      if (slide) root.dataset.thumbPlace = JSON.stringify({ slide: slide.id });
      root.setAttribute('data-thumb-ready', '');
    };
    const timeout = setTimeout(finish, 6000);
    const frame = requestAnimationFrame(() => {
      const pictures = Array.from(parent.querySelectorAll('img'), item => waitForImage(item, controller.signal));
      void Promise.allSettled([fontsReady(), ...pictures]).then(() => {
        clearTimeout(timeout);
        requestAnimationFrame(finish);
      });
    });
    return () => {
      controller.abort();
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
    };
  }, [scale, slide]);
  return (
    <div ref={box} data-open-artifacts-thumbnail="" className="relative h-full overflow-hidden" inert>
      {slide && scale > 0 ? <ViewedSlide slide={slide} scale={scale} capture /> : null}
    </div>
  );
}
