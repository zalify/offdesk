/**
 * The deck framed read only by another page (`#view-inline`): one slide
 * fitted to the frame with every build shown, and, when there is more than
 * one slide, a pager under it. ← and → page from anywhere in the view.
 * Skipped slides are left out unless every slide is skipped.
 */

import { uiText } from '../i18n/locale.ts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ChevronLeft, ChevronRight, Presentation, TriangleAlert } from 'lucide-react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide } from '@openartifactsai/slides-core';
import { Button, CrashBoundary, EmptyState, IconButton } from '@openartifactsai/ui';
import { useDeck } from '../state/deck.ts';
import { useInlineView } from '../state/inline.ts';
import { pagerStep, pagerText, slideAfterChange, takesTyping } from '../lib/inline-view.ts';
import { openWithRetry } from '../services/open-retry.ts';
import { startInlineView, viewedSlides, viewedTitle } from '../services/inline.ts';
import { buildPhases, buildSteps } from '../services/present.ts';
import { resolveSrc } from '../services/session.ts';
import { syncDeckFonts } from '../render/fonts.ts';
import { SlideView, useElementSize, type RenderOptions } from '../render/SlideView.tsx';
import { OpeningView } from './OpeningView.tsx';
import { CrashCard } from './CrashCard.tsx';

const openInline = openWithRetry(startInlineView);

/** A slide as it looks once all its builds have played, scaled to `scale`. */
export function ViewedSlide({ slide, scale, capture = false }: { slide: Slide; scale: number; capture?: boolean }): ReactNode {
  const builds = useMemo(() => {
    const steps = buildSteps(slide);
    return buildPhases(slide, steps, steps.length, false);
  }, [slide]);
  const [startedClips, setStartedClips] = useState<ReadonlySet<string>>(() => new Set());
  const onStartClip = useCallback((key: string) => setStartedClips((keys) => new Set(keys).add(key)), []);
  const options = useMemo<RenderOptions>(() => ({ mode: capture ? 'thumb' : 'present', resolveSrc, builds, startedClips, onStartClip }), [capture, builds, startedClips, onStartClip]);
  return (
    <div className="absolute left-1/2 top-1/2 overflow-hidden" style={{ width: SLIDE_WIDTH * scale, height: SLIDE_HEIGHT * scale, translate: '-50% -50%' }}>
      <div className="origin-top-left" style={{ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, transform: `scale(${scale})` }}>
        <SlideView slide={slide} options={options} />
      </div>
    </div>
  );
}

function Pager({ index, count, title, go }: { index: number; count: number; title: string | undefined; go: (index: number) => void }): ReactNode {
  const { counter, announcement } = pagerText(index, count, title);
  // Filled after mounting: a live region that already holds its text when it appears is not read out.
  const [spoken, setSpoken] = useState('');
  useEffect(() => setSpoken(announcement), [announcement]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const next = index + pagerStep(event, takesTyping(target));
      if (next === index) return;
      event.preventDefault();
      if (next >= 0 && next < count) go(next);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, count, go]);

  const button = '!size-10';
  return (
    <nav aria-label={uiText('Slide navigation')} className="flex h-12 shrink-0 items-center justify-center gap-2 border-t border-chrome-sep bg-chrome text-chrome-fg">
      <IconButton
        label={uiText('Previous slide')}
        noTooltip
        aria-keyshortcuts="ArrowLeft"
        className={button}
        icon={<ChevronLeft className="size-5" />}
        disabled={index === 0}
        onClick={() => go(index - 1)}
      />
      <span className="min-w-14 text-center text-xs tabular-nums text-chrome-muted">{counter}</span>
      <IconButton
        label={uiText('Next slide')}
        noTooltip
        aria-keyshortcuts="ArrowRight"
        className={button}
        icon={<ChevronRight className="size-5" />}
        disabled={index >= count - 1}
        onClick={() => go(index + 1)}
      />
      <span className="sr-only" role="status" aria-live="polite">
        {spoken}
      </span>
    </nav>
  );
}

export function InlineView(): ReactNode {
  const status = useDeck((s) => s.status);
  const error = useDeck((s) => s.error);
  const faces = useDeck((s) => s.index.faces);
  const slides = useDeck(useShallow(() => viewedSlides()));
  const current = useInlineView((s) => s.current);
  const slide = useDeck((s) => (current ? s.slides[current]?.slide : undefined));
  const held = useDeck((s) => (current ? s.slides[current]?.held : undefined));
  const box = useRef<HTMLDivElement>(null);
  const size = useElementSize(box);
  const lastIndex = useRef(0);

  useEffect(() => {
    openInline();
  }, []);

  useEffect(() => {
    if (status === 'ready') syncDeckFonts(faces, resolveSrc);
  }, [status, faces]);

  // Slides added, removed or skipped elsewhere: stay on this slide, or take the one now in its place.
  useEffect(() => {
    if (status !== 'ready') return;
    const next = slideAfterChange(slides, current, lastIndex.current);
    if (next !== current) useInlineView.getState().show(next);
    else if (current) lastIndex.current = slides.indexOf(current);
  }, [status, slides, current]);

  const go = useCallback((index: number) => {
    const id = slides[index];
    if (id) useInlineView.getState().show(id);
  }, [slides]);

  if (status === 'loading') return <OpeningView compact />;
  if (status === 'error') {
    return (
      <div className="h-full bg-canvas">
        <EmptyState icon={<TriangleAlert className="size-6" />} title={uiText('This presentation could not be opened')}>
          <p role="alert">{error}</p>
          <Button className="mt-3" onClick={openInline}>{uiText('Try again')}</Button>
        </EmptyState>
      </div>
    );
  }
  if (slides.length === 0) {
    return (
      <div className="h-full bg-canvas">
        <EmptyState icon={<Presentation className="size-6" />} title={uiText('This presentation has no slides yet')}>
          <p>{uiText('Slides will show here once they are added.')}</p>
        </EmptyState>
      </div>
    );
  }

  const index = current ? Math.max(0, slides.indexOf(current)) : 0;
  const scale = size ? Math.min(size.w / SLIDE_WIDTH, size.h / SLIDE_HEIGHT) : 0;
  return (
    <CrashBoundary fallback={<CrashCard viewing />}>
      <div data-open-artifacts-inline-view="" className="flex h-full flex-col bg-stage">
        <div ref={box} className="relative min-h-0 flex-1 overflow-hidden" data-open-artifacts-slide={current ?? undefined}>
          {slide && scale > 0 ? <ViewedSlide key={slide.id} slide={slide} scale={scale} /> : null}
        </div>
        {held ? (
          <p role="note" className="flex shrink-0 items-center gap-1.5 border-t border-chrome-sep bg-chrome px-3 py-1.5 text-xs text-chrome-muted">
            <TriangleAlert className="size-3.5 shrink-0" />
            {uiText('This slide\'s file has errors, so it may not show as written:')} {held}
          </p>
        ) : null}
        {slides.length > 1 ? <Pager index={index} count={slides.length} title={current ? viewedTitle(current) : undefined} go={go} /> : null}
      </div>
    </CrashBoundary>
  );
}
