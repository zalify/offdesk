import { uiText } from '../i18n/locale.ts';
import type { ReactElement } from 'react';
import { moveAmongCards } from '@openartifactsai/editor-kit';
import { Card } from '@openartifactsai/editor-kit/react';
import { PLAIN_CARD, PLAIN_PAINT, START_HEADING, START_LINE, START_SYSTEM_LINE, starterLabel, starterSizes, systemPaint, type StarterPaint, type StarterSize } from '../lib/starter.ts';
import { useDesignSystems } from '../services/design-systems.ts';
import { useAgent } from '../services/agent.ts';
import { useView } from '../state/view.ts';
import { addStarter } from '../services/first-artboard.ts';

/** The longer side of a size's page drawing, in px. */
const PAGE = 64;

/** A size's page in small: its shape, with bars where its heading, line and button go. */
function PageShape({ size, paint, blank }: { size: StarterSize; paint?: StarterPaint; blank: boolean }): ReactElement {
  const scale = PAGE / Math.max(size.w, size.h);
  const w = Math.round(size.w * scale);
  const h = Math.round(size.h * scale);
  const justify = size.justify === 'center' ? 'justify-center' : size.justify === 'flex-end' ? 'justify-end' : 'justify-start';
  // Drawn in a design system's colors, the bars take its ink and accent.
  const ink = paint ? { backgroundColor: paint.ink } : undefined;
  const muted = paint ? { backgroundColor: paint.muted } : undefined;
  const accent = paint ? { backgroundColor: paint.accent } : undefined;
  return (
    <span
      aria-hidden="true"
      className={`flex flex-col gap-[3px] rounded-[4px] border border-chrome-line bg-white p-[6px] ${justify}`}
      style={{ width: w, height: h, ...(paint?.ground ? { backgroundColor: paint.ground } : {}) }}
    >
      {!blank && (
        <>
          <span className="h-[5px] w-3/4 rounded-full bg-chrome-fg/60" style={ink} />
          <span className="h-[3px] w-1/2 rounded-full bg-chrome-fg/30" style={muted} />
          {size.button ? <span className={`mt-[2px] h-[6px] rounded-[2px] bg-chrome-fg/60 ${size.button.align === 'stretch' ? 'w-full' : 'w-1/3'}`} style={accent} /> : null}
          {size.body !== undefined ? <span className="mt-[2px] h-[8px] w-full rounded-[2px] bg-chrome-fg/20" style={muted} /> : null}
        </>
      )}
    </span>
  );
}

/** A system's name on its card, without a trailing "design system". */
function cardName(title: string): string {
  const words = title.trim().split(/\s+/);
  const tail = words.slice(-2).map((word) => word.toLowerCase());
  if (words.length < 3 || tail[0] !== 'design' || tail[1] !== 'system') return title.trim();
  const rest = words.slice(0, -2);
  if (['-', '\u2013', '\u2014'].includes(rest.at(-1)!)) rest.pop();
  return rest.join(' ') || title.trim();
}

const CARD_CLASS =
  'flex w-[84px] flex-col items-center gap-1.5 rounded-[8px] px-1 pt-2 pb-1.5 text-[12px] hover:bg-chrome-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chrome-focus';

/** On an empty canvas the viewer can edit: pick a size for the first artboard, or a design system for it. */
export function StartCard(): ReactElement {
  const available = useAgent(s => s.status.available);
  const systems = useDesignSystems((state) => state.systems);
  const painted = systems
    .map((system) => ({ key: system.namespace, name: cardName(system.title), paint: systemPaint(system.look?.style) }))
    .filter((card): card is { key: string; name: string; paint: StarterPaint } => card.paint !== null)
    .slice(0, 4);
  const sizes = starterSizes(available);
  const desktop = sizes[0]!;
  const heading = available ? uiText('Start your design') : START_HEADING;
  return (
    <Card
      className="flex-col items-stretch gap-3 px-5 py-4"
      data-start-card=""
      role="group"
      aria-label={heading}
      // A press here is the card's, not the start of a canvas drag.
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="text-center">
        <div className="text-[14px] font-semibold">{heading}</div>
        <div className="text-[13px] text-chrome-muted">
          {painted.length ? START_SYSTEM_LINE : available ? (
            <button type="button" className="hover:underline" onClick={() => useView.getState().setComposer(true)}>{uiText("Pick a size, or ask the agent.")}</button>
          ) : START_LINE}
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-center gap-2" onKeyDown={moveAmongCards}>
        {painted.length
          ? [...painted, { key: '', name: PLAIN_CARD, paint: PLAIN_PAINT }].map((card, index) => (
              <button
                key={card.key || 'plain'}
                type="button"
                className={CARD_CLASS}
                data-first-system={card.key}
                aria-current={index === 0 ? true : undefined}
                {...(index === 0 ? { 'data-first-step': '' } : {})}
                onClick={() => addStarter(desktop, available, card.paint)}
              >
                <span className="flex h-[64px] items-end">
                  <PageShape size={desktop} blank={available} paint={card.paint === PLAIN_PAINT ? undefined : card.paint} />
                </span>
                {card.name}
              </button>
            ))
          : sizes.map((size, index) => (
              <button
                key={size.id}
                type="button"
                className={CARD_CLASS}
                data-first-size={size.id}
                {...(index === 0 ? { 'data-first-step': '' } : {})}
                onClick={() => addStarter(size, available)}
              >
                <span className="flex h-[64px] items-end">
                  <PageShape size={size} blank={available} />
                </span>
                {starterLabel(size)}
              </button>
            ))}
      </div>
      <div className="text-center text-[12px] text-chrome-muted">{uiText("Drag in an image from your computer.")}</div>
    </Card>
  );
}
