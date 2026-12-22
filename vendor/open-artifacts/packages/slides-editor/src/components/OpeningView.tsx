import { uiText } from '../i18n/locale.ts';
import { useRef } from 'react';
import { CrashBoundary } from '@openartifactsai/ui';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '@openartifactsai/slides-core';
import { useOpening } from '../services/opening.ts';
import { resolveSrc } from '../services/session.ts';
import { SlideView, useElementSize } from '../render/SlideView.tsx';

const placeholder = <div className="h-full w-full animate-pulse rounded-md bg-chrome motion-reduce:animate-none" />;

export function OpeningView({ compact = false }: { compact?: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const size = useElementSize(stage);
  const preview = useOpening(s => s.preview);
  const scale = size ? Math.max(0, Math.min(size.w / SLIDE_WIDTH, size.h / SLIDE_HEIGHT)) : 0;

  return (
    <div data-opening={preview ? 'preview' : 'loading'} className="flex h-full bg-stage" role="status" aria-label={uiText('Opening slides')}>
      {!compact && (
        <div aria-hidden className="hidden w-40 flex-none flex-col gap-4 bg-chrome p-3 md:flex">
          <div className="h-5 w-2/3 rounded bg-chrome-hover" />
          {[1, 2, 3].map(id => <div key={id} className="aspect-video rounded bg-chrome-hover" />)}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col items-center gap-4 px-4 py-5 sm:p-8" inert>
        <div ref={stage} className="grid min-h-0 w-full flex-1 place-items-center">
          {scale > 0 && (
            <div className="overflow-hidden rounded-md shadow-slide" style={{ width: scale * SLIDE_WIDTH, height: scale * SLIDE_HEIGHT }}>
              {preview ? (
                <CrashBoundary fallback={placeholder}>
                  <div className="origin-top-left" style={{ transform: `scale(${scale})`, width: SLIDE_WIDTH, height: SLIDE_HEIGHT }}>
                    <SlideView slide={preview} options={{ mode: 'thumb', resolveSrc }} />
                  </div>
                </CrashBoundary>
              ) : placeholder}
            </div>
          )}
        </div>
        <div className="h-1.5 w-32 overflow-hidden rounded-full bg-chrome-hover">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-chrome-muted motion-reduce:animate-none" />
        </div>
      </div>
    </div>
  );
}
