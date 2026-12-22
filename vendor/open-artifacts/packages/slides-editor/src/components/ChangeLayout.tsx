/**
 * "Change layout": under the first slide made from the start screen, a row
 * of layouts that swaps it (one undo step, in the deck's look), while the deck
 * has only that slide. Blank goes once the person types into its first text box.
 */

import { uiText } from '../i18n/locale.ts';
import type { ReactNode } from 'react';
import { LAYOUT_NAMES, type LayoutId } from '@openartifactsai/slides-core';
import { useDeck } from '../state/deck.ts';
import { useStarted } from '../state/started.ts';
import { changeLayoutChoices, slideInLayout } from '../lib/start-layouts.ts';
import { changeSlide } from '../services/commands.ts';
import { inCurrentLook } from '../services/theme/theme.ts';
import { LayoutPreview } from './Dialogs.tsx';

function changeLayout(layout: LayoutId): void {
  const started = useStarted.getState().started;
  if (!started || started.layout === layout) return;
  const changed = changeSlide(started.slideId, uiText('Change layout'), (slide) => inCurrentLook(slide.id, slideInLayout(slide, started.layout, layout)));
  if (changed) useStarted.setState({ started: { ...started, layout } });
}

/** Room the strip takes under the slide, px. */
export const CHANGE_LAYOUT_ROOM = 88;

/** Whether the strip shows under `slideId`: the deck's only slide, made by the start screen, not Blank. */
export function useChangeLayoutShown(slideId: string | null): boolean {
  const started = useStarted((s) => s.started);
  const only = useDeck((s) => s.index.order.length === 1 && s.index.order[0] === slideId);
  const readOnly = useDeck((s) => s.readOnly);
  return slideId !== null && started?.slideId === slideId && started.layout !== 'blank' && only && !readOnly;
}

/** The strip, while the deck's only slide is the one the start screen made. */
export function ChangeLayout({ slideId }: { slideId: string }): ReactNode {
  const started = useStarted((s) => s.started);
  const slide = useDeck((s) => s.slides[slideId]?.slide);
  const shown = useChangeLayoutShown(slideId);
  if (!shown || !started || !slide) return null;
  return (
    <div role="group" aria-label={uiText('Change layout')} data-change-layout="" className="mt-4 flex max-w-full gap-2 overflow-x-auto px-1 pb-1">
      {changeLayoutChoices(slide, started).map((layout) => (
        <button
          key={layout}
          type="button"
          aria-current={layout === started.layout ? true : undefined}
          className="group flex w-24 shrink-0 flex-col gap-1 rounded-[6px] p-1 text-left text-[12px] text-chrome-muted outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-focus aria-[current]:text-chrome-fg"
          onClick={() => changeLayout(layout)}
        >
          <span aria-hidden="true" className="block overflow-hidden rounded-[4px] ring-1 ring-line group-aria-[current]:ring-2 group-aria-[current]:ring-chrome-accent">
            <LayoutPreview layout={layout} />
          </span>
          <span data-start-name="" title={uiText(LAYOUT_NAMES[layout])} className="block truncate px-0.5">
            {uiText(LAYOUT_NAMES[layout])}
          </span>
        </button>
      ))}
    </div>
  );
}
