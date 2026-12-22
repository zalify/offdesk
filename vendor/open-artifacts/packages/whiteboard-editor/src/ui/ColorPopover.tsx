/**
 * The board's color popover: a chip that opens a column of named colors
 * (None first when offered) and, when a custom color can be set, a Custom
 * page with a picker. Both pages share one cell, so switching between them
 * keeps the popover's size.
 */

import { uiText } from '../i18n/locale.ts';
import { Tabs } from '@base-ui/react/tabs';
import { Check } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { ColorPickerPanel, cn } from '@openartifactsai/ui';
import { themedInkColor } from '@openartifactsai/whiteboard-core';
import { colorName } from '../lib/color-names.ts';
import { NONE_LABEL, chipStyle, currentColorText, hexOf, inkSwatches, shownColorNames, type ColorRow } from '../lib/color-rows.ts';
import { useBoard } from '../state/board.ts';
import { useColorScheme } from '../state/theme.ts';
import { ChromePopover, ToolButton, type ChromeSide } from './chrome.tsx';

export { hexOf, type ColorRow } from '../lib/color-rows.ts';

type Page = 'colors' | 'custom';

/** The ink rows around the current ink (the board's own inks after the palette), each painted by `drawn` (themed when left out). */
export function useInkSwatches(current: string | undefined, drawn?: (ink: string) => string): ColorRow[] {
  const scheme = useColorScheme();
  const added = useBoard((state) => state.board.content.inks);
  return useMemo(() => inkSwatches(current, added, drawn ?? ((ink) => themedInkColor(ink, scheme))), [current, added, drawn, scheme]);
}

/** A slash across a chip: no color. */
function Slash() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="absolute inset-0 size-full text-[#e5484d]">
      <path d="M3 13L13 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A small rounded chip of a color (two halves when mixed, slashed for none). */
export function ColorChip({ paint, mixed, none = false, mark }: { paint: string | undefined; mixed?: readonly (string | null)[] | undefined; none?: boolean; mark?: ReactNode }) {
  const { style, dashed } = none ? { style: {}, dashed: false } : chipStyle(paint, mixed);
  return (
    <span
      aria-hidden="true"
      data-swatch-chip=""
      className={cn('relative inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-black/25 dark:border-white/30', dashed && 'border-dashed')}
      style={style}
    >
      {none ? <Slash /> : mark}
    </span>
  );
}

/** A box with an "A" in a text color (dashed when mixed). */
export function TextColorChip({ paint }: { paint: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      data-swatch-chip=""
      className={cn('inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-black/25 dark:border-white/30', paint === undefined && 'border-dashed')}
      style={paint === undefined ? undefined : { color: paint }}
    >
      <svg viewBox="3 3 14 14" className="block size-full" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 13.5L10 6.5L13 13.5M7.9 11.4L12.1 11.4" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  );
}

/** One row of the color column: chip, name, a check on the current one. */
function ColorRowButton({
  name,
  label,
  said,
  paint,
  none = false,
  current,
  tip,
  onPick,
}: {
  name: string;
  label: string;
  said: string;
  paint: string | undefined;
  none?: boolean;
  current: boolean;
  tip?: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      data-swatch={name}
      aria-label={said}
      aria-pressed={current}
      title={tip ?? label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
      className="flex h-8 w-full shrink-0 cursor-default items-center gap-2 rounded-[8px] px-2.5 text-left outline-none hover:bg-chrome-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chrome-focus"
    >
      <ColorChip paint={paint} none={none} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {current ? <Check aria-hidden="true" className="size-4 shrink-0 text-chrome-accent" strokeWidth={2.25} /> : <span aria-hidden="true" className="size-4 shrink-0" />}
    </button>
  );
}

/** The color panel's planned height: the Colors and Custom tabs over the color column (at most 22.5rem) or the picker. */
const COLOR_PANEL_HEIGHT = 440;

/** Props of {@link ColorPopover}. */
export interface ColorPopoverProps {
  /** The control's name (the popover's title). */
  label: string;
  side: ChromeSide;
  rows: readonly ColorRow[];
  /** The row every item shares. */
  current: string | undefined;
  /** The shared color as drawn (`undefined`: mixed). */
  paint: string | undefined;
  /** The shared color's code, for one that is no row and for the picker to start from. */
  code?: string | undefined;
  /** The items' colors as drawn, for a mixed chip. */
  mixed?: readonly (string | null)[];
  /** "None" first: whether it is current and what picking it does. */
  none?: { on: boolean; onPick: () => void } | undefined;
  /** A Custom page: where it starts without a shared color, and what a picked color (`#rrggbb`) does (`live`: as it is dragged, not only once it is let go). */
  custom?: { start: string; onPick: (hex: string) => void; live?: boolean } | undefined;
  onPick: (name: string) => void;
  /** The trigger's glyph in place of the chip. */
  glyph?: ReactNode;
  /** More rows after the colors. */
  below?: ReactNode;
  /** A full-width row (in another popover) instead of a toolbar button. */
  row?: boolean;
  testid?: string;
  /** Told when the popover opens or closes. */
  onOpenChange?: (open: boolean) => void;
}

/** A color control: a chip that opens the color column and, when custom colors can be set, a Custom page. */
export function ColorPopover({ label, side, rows, current, paint, code, mixed, none, custom, onPick, glyph, below, row = false, testid, onOpenChange }: ColorPopoverProps) {
  const [open, setShown] = useState(false);
  const setOpen = (next: boolean): void => {
    setShown(next);
    onOpenChange?.(next);
  };
  const [page, setPage] = useState<Page>('colors');
  const names = useMemo(() => shownColorNames(rows), [rows]);
  const tabbed = custom !== undefined && rows.length > 0;
  const shownPage: Page = tabbed ? page : custom !== undefined ? 'custom' : 'colors';
  const noneOn = none?.on === true;
  const now = currentColorText(rows, current, paint, code, noneOn);
  const listed = rows.some((entry) => entry.name === current);
  const offList = !noneOn && !listed && paint !== undefined && code !== undefined ? colorName(code) : undefined;
  const pick = (name: string): void => {
    setOpen(false);
    // A row in another popover takes its current color again (a border on shapes that have none).
    if (row || name !== current) onPick(name);
  };
  const triggerChip = glyph ?? <ColorChip paint={paint} mixed={mixed} none={noneOn} />;
  const trigger = row ? (
    <button
      type="button"
      data-testid={testid}
      aria-label={now === undefined ? label : `${label}: ${now}`}
      className="flex h-8 w-full min-w-40 cursor-default items-center gap-2 rounded-[8px] px-2.5 text-left outline-none hover:bg-chrome-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chrome-focus data-[popup-open]:bg-chrome-hover"
    >
      {triggerChip}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {now !== undefined ? <span className="shrink-0 text-chrome-muted">{now}</span> : null}
    </button>
  ) : (
    <ToolButton label={label} tipSide={side} data-testid={testid} {...(now !== undefined ? { 'aria-description': now } : {})} icon={triggerChip} />
  );

  const colors = (
    <div role="group" aria-label={label} className="flex max-h-[min(22.5rem,calc(var(--available-height,100vh)-4rem))] flex-col overflow-y-auto">
      {offList !== undefined && code !== undefined ? (
        <>
          <ColorRowButton name=":own" label={offList} said={`${offList}, ${code.toUpperCase()}`} tip={code.toUpperCase()} paint={paint} current onPick={() => setOpen(false)} />
          <div aria-hidden="true" className="mx-2.5 my-1 shrink-0 border-t border-chrome-line" />
        </>
      ) : null}
      {none ? (
        <ColorRowButton
          name="none"
          label={NONE_LABEL}
          said={NONE_LABEL}
          paint={undefined}
          none
          current={noneOn}
          onPick={() => {
            setOpen(false);
            if (!noneOn) none.onPick();
          }}
        />
      ) : null}
      {rows.map((entry) => {
        const shown = names.get(entry.name) ?? entry.label;
        return (
          <ColorRowButton
            key={entry.name}
            name={entry.name}
            label={shown}
            said={entry.code === undefined ? shown : `${shown}, ${entry.code.toUpperCase()}`}
            tip={entry.code?.toUpperCase()}
            paint={entry.value}
            current={!noneOn && entry.name === current}
            onPick={() => pick(entry.name)}
          />
        );
      })}
    </div>
  );
  const picker =
    custom !== undefined ? (
      <ColorPickerPanel
        value={code ?? null}
        fallback={custom.start}
        format="hex"
        alpha={false}
        recent={false}
        onChange={(value) => {
          const hex = custom.live === true ? hexOf(value) : undefined;
          if (hex !== undefined && hex !== code?.toLowerCase()) custom.onPick(hex);
        }}
        onCommit={(value) => {
          const hex = hexOf(value);
          setPage('custom');
          if (hex !== undefined && hex !== code?.toLowerCase()) custom.onPick(hex);
        }}
        className="w-full p-1"
      />
    ) : null;
  const pageCell = (which: Page, content: ReactNode) => (
    <Tabs.Panel
      value={which}
      keepMounted
      inert={shownPage !== which}
      className={cn('col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col outline-none [&[hidden]]:!flex', shownPage !== which && 'invisible')}
    >
      {content}
    </Tabs.Panel>
  );

  return (
    <ChromePopover
      open={open}
      onOpenChange={(next) => setOpen(next)}
      side={row ? 'right' : side}
      label={label}
      className="w-60 p-1.5"
      planHeight={COLOR_PANEL_HEIGHT}
      trigger={trigger}
    >
      {tabbed ? (
        <Tabs.Root value={shownPage} onValueChange={(next: Page) => setPage(next)} className="flex flex-col">
          <Tabs.List aria-label={uiText("Source")} className="mb-1 flex items-center gap-1" onMouseDown={(event) => event.preventDefault()}>
            {(['colors', 'custom'] as const).map((which) => (
              <Tabs.Tab
                key={which}
                value={which}
                className="h-7 cursor-default rounded-[8px] px-2.5 text-[13px] text-chrome-muted outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-focus data-[active]:bg-chrome-hover data-[active]:text-chrome-fg"
              >
                {which === 'colors' ? uiText('Colors') : uiText('Custom')}
              </Tabs.Tab>
            ))}
            <span className="sr-only">{label}</span>
          </Tabs.List>
          <div className="grid min-h-0">
            {pageCell('colors', colors)}
            {pageCell('custom', picker)}
          </div>
        </Tabs.Root>
      ) : shownPage === 'custom' ? (
        picker
      ) : (
        colors
      )}
      {below}
    </ChromePopover>
  );
}
