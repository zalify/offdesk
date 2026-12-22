/** Preview changes against the saved appearance. Clearing a property makes it inherit from the page again. */
import { uiFormat, uiText } from '../i18n/locale.ts';
import { RotateCcw } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { getDesignSystemName, parseDashboardLook, type DashboardLook, type LookTheme } from '@openartifactsai/data-core';
import { announce } from '@openartifactsai/editor-kit';
import { Button, NumberInput, SelectInput } from '@openartifactsai/ui';
import { numberLimitMessage } from '@openartifactsai/ui/number-entry';
import {
  BASE_TEXT_SIZES,
  CHART_PALETTES,
  STYLE_FONTS,
  applyStyleTweaks,
  countStyleTweaks,
  shownStyleTweaks,
  withoutStyleTweaks,
  type StyleTweakChange,
  type StyleTweakKey,
} from '../page/look.ts';
import { useLabelScrub } from './label-scrub.ts';
import { firstFontName, swatchColor } from './look-card.ts';
import { changeStyle, resetStyle, useStyleEditor } from './style.ts';

export const STYLE_PANEL_TITLE = uiText('Style');
const STYLE_DEFAULT_LABEL = uiText('Default');
const STYLE_FROM_LOOK_LABEL = uiText('From this look');
const styleFromSystem = (name: string): string => uiFormat`From ${name}`;
const STYLE_DRAFT_HELD_TEXT = uiText('Finish with the draft to change the style.');
const styleCleared = (count: number): string =>
  count === 1
    ? uiText('The look changed, which cleared a style change. Set it again here if you still want it.')
    : uiText('The look changed, which cleared the style changes. Set them again here if you still want them.');
const RESET_ALL_LABEL = uiText('Reset all');

type SelectKey = 'palette' | 'page' | 'font' | 'size';
type Choice = readonly [value: string, label: string];

const PALETTE_OPTIONS: readonly Choice[] = Object.keys(CHART_PALETTES).map((name) => [name, uiText(name)] as const);
const STANDARD_PALETTE_OPTION: Choice = ['own', uiText('Standard')];
const PAGE_COLOR_OPTIONS: readonly Choice[] = [['white', uiText('White')]];
const FONT_OPTIONS: readonly Choice[] = [
  ['Serif', uiText('Serif')],
  ['Monospace', uiText('Mono')],
];
const TEXT_SIZE_OPTIONS: readonly Choice[] = [
  ['small', uiText('Smaller')],
  ['large', uiText('Larger')],
];
const FROM_LOOK = 'look';

function sample(colors: string[]): ReactNode {
  return (
    <span aria-hidden className="inline-flex shrink-0 gap-0.5">
      {colors.map((background, index) =>
        <span key={index} style={{ background }} className="size-2.5 rounded-[3px] border border-black/10 [forced-color-adjust:none]" />,
      )}
    </span>
  );
}

function option(key: SelectKey, [value, name]: Choice, base: DashboardLook | null, stored: unknown, theme: LookTheme) {
  const pick = value === FROM_LOOK ? base : parseDashboardLook(applyStyleTweaks(stored, { [key]: value }));
  const family = key === 'font' ? pick?.fonts.text ?? STYLE_FONTS[value] : undefined;
  const title = key === 'font' && value === FROM_LOOK ? firstFontName(family) ?? uiText('System UI') : name;
  const hint = key === 'size' ? String(parseFloat(pick?.sizes.body ?? '') || BASE_TEXT_SIZES.body) : value === 'white' ? uiText('Light only') : '';
  const label = (
    <span className="flex min-w-0 items-center gap-1.5">
      {key === 'palette' ? sample((['chart-1', 'chart-2', 'chart-3', 'chart-4'] as const).map(slot => swatchColor(pick, theme, slot))) : null}
      {key === 'page' ? sample([value === 'white' ? '#fff' : swatchColor(pick, theme, 'ground')]) : null}
      <span className="min-w-0 truncate" title={title} style={{ fontFamily: family }}>{title}</span>
      {hint && <span className="ms-auto text-[11px] text-fg-muted">{hint}</span>}
    </span>
  );
  return { value, label, title: hint ? `${title}, ${hint}` : title };
}

export interface StylePanelProps {
  stored: unknown;
  draftOwn: boolean;
  theme: LookTheme;
}

export function StylePanel({ stored, draftOwn, theme }: StylePanelProps): ReactNode {
  const group = useRef<HTMLElement>(null);
  const { pending, cleared } = useStyleEditor();
  const tweaks = shownStyleTweaks(stored, pending);
  const look = parseDashboardLook(withoutStyleTweaks(stored));
  const system = getDesignSystemName(stored);
  const inherited = system ? styleFromSystem(system) : STYLE_FROM_LOOK_LABEL;
  const supplied = {
    font: Boolean(look?.fonts.text),
    page: !!look,
    palette: Object.values(look?.tones ?? {}).some(tone => tone.charts.some(Boolean)),
    size: !!look?.sizes.body,
    corners: look?.corners !== undefined,
  };
  const corners = Number.parseFloat(look?.corners ?? '8');
  const cornersField = useRef<HTMLFieldSetElement>(null);
  const scrub = useLabelScrub(
    { from: tweaks.corners ?? corners, step: 1, min: 0, max: 32, onValue: (value) => changeStyle({ corners: value }) },
    () => cornersField.current?.querySelector('input') ?? null,
    draftOwn,
  );
  const row = (key: StyleTweakKey, label: string, field: ReactNode): ReactNode => {
    const changed = tweaks[key] !== undefined;
    const hint = !changed && supplied[key] ? inherited : undefined;
    const drag = key === 'corners' ? scrub : undefined;
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] items-center gap-1" title={hint}>
        <div className="flex min-w-0 items-center">
          <span aria-hidden className={`min-w-0 [overflow-wrap:anywhere] text-[13px] text-chrome-muted ${drag?.className ?? ''}`}
            onPointerDown={drag?.onPointerDown} onClick={drag?.onClick}>
            {label}
          </span>
          {changed && !draftOwn && (
            <button
              type="button"
              className="ms-auto inline-flex size-6 shrink-0 items-center justify-center rounded text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
              aria-label={uiFormat`Reset ${label}`}
              title={uiFormat`Reset ${label}`}
              onClick={(event) => {
                event.currentTarget.closest('.grid')?.querySelector<HTMLElement>('input, [role="combobox"]')?.focus({ preventScroll: true });
                changeStyle({ [key]: null });
              }}
            >
              <RotateCcw aria-hidden className="size-3.5" />
            </button>
          )}
        </div>
        <fieldset ref={key === 'corners' ? cornersField : null} aria-description={hint} disabled={draftOwn} className="m-0 min-w-0 border-0 p-0">
          {field}
        </fieldset>
      </div>
    );
  };
  const select = (key: SelectKey, label: string, choices: readonly Choice[]) =>
    row(key, label, <SelectInput
      aria-label={label}
      value={tweaks[key] ?? FROM_LOOK}
      options={([[FROM_LOOK, STYLE_DEFAULT_LABEL], ...choices] as Choice[]).map(choice => option(key, choice, look, stored, theme))}
      onChange={(value) => changeStyle({ [key]: value === FROM_LOOK ? null : value } as StyleTweakChange)}
      className="w-full [&>span:first-child]:min-w-0 [&>span:first-child]:flex-1"
    />);
  return (
    <section ref={group} tabIndex={-1} data-dash-style="" className="flex flex-col gap-2 outline-none" aria-label={STYLE_PANEL_TITLE}>
      <div className="flex h-7 items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-chrome-fg">{STYLE_PANEL_TITLE}</h3>
        {!draftOwn && countStyleTweaks(tweaks) > 0 && (
          <Button variant="ghost" size="sm" onClick={() => {
            resetStyle();
            group.current?.focus({ preventScroll: true });
          }}>{RESET_ALL_LABEL}</Button>
        )}
      </div>
      {select('palette', uiText('Chart colors'), look === null ? PALETTE_OPTIONS : [...PALETTE_OPTIONS, STANDARD_PALETTE_OPTION])}
      {select('page', uiText('Page color'), PAGE_COLOR_OPTIONS)}
      {select('font', uiText('Font'), FONT_OPTIONS)}
      {row('corners', uiText('Corners'), <NumberInput
        aria-label={uiText('Corners')}
        value={tweaks.corners ?? null}
        emptyStepFrom={corners}
        placeholder={String(corners)}
        min={0}
        max={32}
        step={1}
        onCommit={(value) => changeStyle({ corners: value })}
        onLimit={(limits) => announce(numberLimitMessage(limits, { name: uiText('Corners'), labels: { uiText, uiFormat } }))}
      />)}
      {select('size', uiText('Text size'), TEXT_SIZE_OPTIONS)}
      {draftOwn && <p className="mt-1 text-[12px] text-chrome-muted">{STYLE_DRAFT_HELD_TEXT}</p>}
      {cleared > 0 && <p className="mt-1 text-[12px] text-chrome-muted">{styleCleared(cleared)}</p>}
    </section>
  );
}
