/**
 * A list of color swatches to pick from (the Colors tab of the selection
 * bar's color popups): design-system colors by their names, the colors the
 * artboard already uses by plain names ("Blue", "Blue 2") with their codes in
 * the tooltip, and None / Default rows where the property can be cleared. The
 * color in use gets a row of its own when no swatch is it. Long lists can be
 * searched, and a code typed there ("#3b6ef5") adds that color as a row.
 */

import { uiText } from '../i18n/locale.ts';
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { sameColor } from '@openartifactsai/ui/color';
import { cn } from '@openartifactsai/ui';
import { colorCode, colorName, isColorCode, nameColors, typedColor } from '../lib/color-names.ts';

/** One color offered. */
export interface SwatchItem {
  /** Its name (a token name), or its code when it has none. */
  label: string;
  /** What picking it writes. */
  value: string;
  /** The color drawn on the swatch. */
  color: string;
  /** Heading it is listed under. */
  group?: string;
}

/** Above this many swatches, the list can be searched. */
export const SWATCH_SEARCH_FROM = 12;

const ROW = 'flex h-7 w-full items-center gap-2 rounded-[6px] px-1.5 text-left text-[13px] text-chrome-fg outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover disabled:opacity-50';
const CHIP = 'block size-4 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]';

interface Row {
  key: string;
  label: string;
  /** The code the row's tooltip shows, when its label is a plain name. */
  code?: string;
  chip: ReactNode;
  current: boolean;
  pick: () => void;
}

/** Arrow keys move between the rows; Home / End go to the first and last. */
function moveAmongRows(event: KeyboardEvent<HTMLElement>): void {
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-swatch-row]:not(:disabled)')];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  let next = -1;
  if (event.key === 'ArrowDown') next = at < 0 ? 0 : Math.min(rows.length - 1, at + 1);
  else if (event.key === 'ArrowUp') next = at < 0 ? rows.length - 1 : Math.max(0, at - 1);
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = rows.length - 1;
  if (next < 0 || !rows[next]) return;
  event.preventDefault();
  rows[next]!.focus();
}

/** Whether a search matches any of the texts. */
const matches = (query: string, ...texts: (string | undefined)[]): boolean => !query || texts.some((text) => text?.toLowerCase().includes(query));

export function SwatchList({
  swatches,
  value,
  rendered,
  onPick,
  none,
  defaultRow,
  opaque = false,
  label,
}: {
  swatches: readonly SwatchItem[];
  /** The value as written ('' when the property isn't set). */
  value: string;
  /** The color the element shows, for the current-color row when nothing is written. */
  rendered?: string;
  onPick: (value: string | null) => void;
  /** Offer a None row (writes `transparent`). */
  none?: boolean;
  /** Offer a Default row (removes the written value). */
  defaultRow?: boolean;
  /** Typed colors lose their alpha (a text color, say). */
  opaque?: boolean;
  /** The list's accessible name. */
  label: string;
}) {
  const [search, setSearch] = useState('');
  const searchable = swatches.length > SWATCH_SEARCH_FROM;
  const query = searchable ? search.trim().toLowerCase() : '';

  // Swatches named only by their code read by a plain name; a name taken by a named swatch steps on.
  const names = useMemo(() => {
    const coded = swatches.filter((swatch) => isColorCode(swatch.label));
    const taken = swatches.filter((swatch) => !isColorCode(swatch.label)).map((swatch) => swatch.label);
    const plain = nameColors(coded.map((swatch) => swatch.color), taken);
    return new Map(coded.map((swatch, i) => [swatch, plain[i]!]));
  }, [swatches]);

  const written = value.trim();
  const cleared = written === '' || written === 'transparent' || written === 'none';
  const isNone = written === 'transparent' || written === 'none';
  const matchesWritten = (swatch: SwatchItem): boolean => written !== '' && (swatch.value === written || (!written.startsWith('var(') && sameColor(swatch.color, written)));
  const current = swatches.find(matchesWritten);
  const shownColor = cleared ? (defaultRow && written === '' ? undefined : rendered) : written;

  const rows: Row[] = [];
  const typed = query ? typedColor(search, opaque) : null;
  if (typed && !swatches.some((swatch) => sameColor(swatch.color, typed))) {
    rows.push({ key: ':typed', label: typed.toUpperCase(), chip: <span className={CHIP} style={{ background: typed }} />, current: false, pick: () => onPick(typed) });
  }
  // The color in use, when it is none of the swatches: a row on top, marked as current.
  if (!query && !current && !isNone && shownColor && colorName(shownColor) !== null && written !== '') {
    const name = colorName(shownColor)!;
    rows.push({ key: ':current', label: name, code: colorCode(shownColor), chip: <span className={CHIP} style={{ background: shownColor }} />, current: true, pick: () => onPick(written) });
  }
  if (none && matches(query, 'none')) {
    rows.push({
      key: ':none',
      label: uiText('None'),
      chip: (
        <span className={cn(CHIP, 'relative overflow-hidden bg-white')}>
          <span className="absolute left-1/2 top-[-2px] h-5 w-px -translate-x-1/2 rotate-45 bg-red-500" />
        </span>
      ),
      current: isNone,
      pick: () => onPick('transparent'),
    });
  }
  if (defaultRow && matches(query, 'default')) {
    rows.push({ key: ':default', label: uiText('Default'), chip: <span className={cn(CHIP, 'border border-dashed border-chrome-ring-strong shadow-none')} />, current: written === '', pick: () => onPick(null) });
  }
  const groups = [...new Set(swatches.map((swatch) => swatch.group ?? ''))];
  const grouped = groups.map((group) => ({
    group,
    rows: swatches
      .filter((swatch) => (swatch.group ?? '') === group)
      .filter((swatch) => matches(query, names.get(swatch) ?? swatch.label, swatch.label, swatch.group))
      .map<Row>((swatch) => {
        const plain = names.get(swatch);
        return {
          key: `${group}:${swatch.label}:${swatch.value}`,
          label: plain ?? swatch.label,
          ...(plain ? { code: colorCode(swatch.color) } : {}),
          chip: <span className={CHIP} style={{ background: swatch.color }} />,
          current: swatch === current,
          pick: () => onPick(swatch.value),
        };
      }),
  }));

  const button = (row: Row) => (
    <button
      key={row.key}
      type="button"
      data-swatch-row=""
      aria-pressed={row.current}
      title={row.code}
      aria-label={row.code ? `${row.label}, ${row.code}` : undefined}
      className={ROW}
      onClick={row.pick}
    >
      {row.chip}
      <span className="min-w-0 flex-1 truncate">{row.label}</span>
      <Check aria-hidden="true" className={cn('size-3.5 shrink-0', !row.current && 'invisible')} strokeWidth={1.75} />
    </button>
  );

  const empty = !rows.length && grouped.every((g) => !g.rows.length);
  return (
    <div className="flex flex-col gap-1">
      {searchable ? (
        <input
          type="search"
          aria-label={uiText("Search colors")}
          placeholder={uiText("Search colors")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              const first = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[data-swatch-row]');
              first?.click();
            } else if (event.key === 'ArrowDown') {
              event.preventDefault();
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[data-swatch-row]')?.focus();
            }
          }}
          className="h-7 w-full rounded-[6px] bg-chrome-field px-2 text-[13px] text-chrome-fg outline-none placeholder:text-chrome-muted focus-visible:shadow-[0_0_0_1px_var(--dc-field-ring)]"
        />
      ) : null}
      <div role="group" aria-label={label} className="flex max-h-[280px] flex-col overflow-y-auto" onKeyDown={moveAmongRows}>
        {rows.map(button)}
        {grouped.map(({ group, rows: list }) =>
          list.length ? (
            <div key={group} role="group" aria-label={group || undefined} className="flex flex-col">
              {groups.length > 1 && group ? <div className="px-1.5 pb-0.5 pt-1.5 text-[11px] font-medium text-chrome-muted">{group}</div> : null}
              {list.map(button)}
            </div>
          ) : null,
        )}
        {empty ? <p className="px-1.5 py-1 text-[12px] text-chrome-muted">{uiText("No colors match.")}</p> : null}
      </div>
    </div>
  );
}
