/**
 * The start of an empty deck someone can edit: a heading, one line, and a
 * card per first slide (or, when the deck has design systems, per system and
 * Plain). A card adds that slide, and "Change layout" under it can still swap
 * it for another layout (ChangeLayout.tsx).
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { LAYOUT_NAMES, type LayoutId } from '@openartifactsai/slides-core';
import { cn } from '@openartifactsai/ui';
import { addSlide } from '../services/commands.ts';
import { useDesignSystems, type InstalledSystem } from '../services/design-systems.ts';
import { applyLook, lookId } from '../services/theme/theme.ts';
import { startDeckHeading, startDeckLine } from '../lib/empty-deck.ts';
import { START_LAYOUTS } from '../lib/start-layouts.ts';
import { useStarted } from '../state/started.ts';
import { LayoutPreview } from './Dialogs.tsx';
import { ImportPanel } from '../import/ImportPanel.tsx';

interface StartCard {
  key: string;
  name: string;
  layout: LayoutId;
  swatches?: string[];
  onPick(): void;
}

/** Adds the first slide and remembers it for "Change layout". */
function start(layout: LayoutId): boolean {
  const slideId = addSlide(layout);
  if (!slideId) return false;
  useStarted.setState({
    started: { slideId, layout },
    changedElsewhere: false,
  });
  return true;
}

/** A system's title without a closing "design system" (any case, after a space). */
function withoutSuffix(title: string, suffix: string): string {
  const head = title.slice(0, title.length - suffix.length);
  return title.toLowerCase().endsWith(suffix) && head !== head.trimEnd() ? head.trimEnd() : title;
}

function systemCard(system: InstalledSystem): StartCard {
  const theme = system.look.themes[0];
  return {
    key: `system:${system.namespace}`,
    name: withoutSuffix(system.title, 'design system'),
    layout: 'title',
    swatches: theme ? theme.colors.map((color) => color.value).slice(0, 5) : [],
    onPick: () => {
      if (!start('title')) return;
      if (theme) applyLook(lookId(system.namespace, theme.id));
    },
  };
}

/** The empty deck's start: pick a first slide. `agent`: the agent's name when one can be asked. */
export function StartDeck({ agent }: { agent: string | null }): ReactNode {
  const systems = useDesignSystems((s) => s.systems);
  const first = useRef<HTMLButtonElement>(null);
  const lineId = useId();
  const cards: StartCard[] = systems.length
    ? [
        ...systems.map(systemCard),
        {
          key: 'plain',
          name: uiText('Plain'),
          layout: 'title',
          onPick: () => void start('title'),
        },
      ]
    : START_LAYOUTS.map((layout) => ({
        key: layout,
        name: uiText(LAYOUT_NAMES[layout]),
        layout,
        onPick: () => void start(layout),
      }));

  // Keyboard users land on the first card when nothing else has focus.
  useEffect(() => {
    if (document.hasFocus() && (document.activeElement === document.body || document.activeElement === null)) first.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div data-open-artifacts-empty-deck="" className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="m-auto flex w-full max-w-3xl flex-col gap-4 p-6">
        <div className="flex flex-col gap-1 text-center">
          <h2 className="text-lg font-medium text-chrome-fg">{startDeckHeading(agent)}</h2>
          <p id={lineId} className="text-sm text-chrome-muted">
            {startDeckLine({ systems: systems.length, agent })}
          </p>
        </div>
        <div role="group" aria-labelledby={lineId} className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
          {cards.map((card, i) => (
            <button
              key={card.key}
              ref={i === 0 ? first : undefined}
              type="button"
              data-first-step={i === 0 ? '' : undefined}
              className="group flex w-full flex-col gap-1.5 rounded-[8px] p-1 text-left outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-focus"
              onClick={card.onPick}
            >
              <span aria-hidden="true" className="block overflow-hidden rounded-[4px] ring-1 ring-line group-hover:ring-line-strong">
                <LayoutPreview layout={card.layout} />
              </span>
              <span
                data-start-name=""
                title={card.name}
                className="flex items-center gap-1.5 px-0.5 text-[13px] text-chrome-muted group-hover:text-chrome-fg group-focus-visible:text-chrome-fg"
              >
                {card.swatches?.length ? (
                  <span aria-hidden className="flex">
                    {card.swatches.map((color, n) => (
                      <span key={n} className={cn('size-2.5 rounded-full ring-1 ring-line', n > 0 && '-ml-0.5')} style={{ background: color }} />
                    ))}
                  </span>
                ) : null}
                {card.name}
              </span>
            </button>
          ))}
        </div>
        <ImportPanel />
      </div>
    </div>
  );
}
