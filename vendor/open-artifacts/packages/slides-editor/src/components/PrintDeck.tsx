/** The slides as they print: each at full size on a page of its own. */

import type { ReactNode } from 'react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide } from '@openartifactsai/slides-core';
import { SlideView, type RenderOptions } from '../render/SlideView.tsx';
import { resolveSrc } from '../services/session.ts';

const OPTIONS: RenderOptions = { mode: 'thumb', resolveSrc };

export function PrintDeck({ slides }: { slides: readonly { id: string; slide: Slide }[] }): ReactNode {
  return (
    <>
      {slides.map(({ id, slide }) => (
        <div key={id} data-print-slide="" style={{ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, position: 'relative', overflow: 'hidden', breakAfter: 'page' }}>
          <SlideView slide={slide} options={OPTIONS} />
        </div>
      ))}
    </>
  );
}
