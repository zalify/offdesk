import { TextInput } from '../kit/text-input.tsx';
import { Icon } from '../kit/icon.tsx';
import * as React from 'react';
import { isAddressComposing } from '../ui/address-field-values.ts';
import { translateMessage } from '../i18n/messages.ts';
import { PANE_SELECT_HEIGHT_CLASSES } from '../ui/side-pane/side-pane.tsx';
import type { IconName } from '../kit/icon.tsx';
import type { NamesListedWithMore } from './csv-file.tsx';
import type { ImportHow, ImportOfAFile } from '../state/initial-state.ts';
import type { ImportDestinationPick } from '../state/event-reducer.ts';
import { joinAsUnitList } from '../tables/sort-filter-labels.ts';
/** How a file can be imported: as a new sheet, or into a sheet in one of the ways. */
export type ImportHowChoice = 'newSheet' | ImportHow['kind'];
/** The icon of a way to import, and whether it is drawn turned. */
export interface ImportHowIcon {
  icon: IconName;
  isIconTurned?: boolean;
}
/** A name field that keeps a draft until Enter or leaving it, and drops it on Escape. */
export interface RenameFieldSetup {
  name: string;
  onNamed: (name: string) => void;
  onDone?: (field: HTMLInputElement) => void;
}
export interface NewSheetNameFieldProps {
  name: string;
  isOff: boolean;
  onNamed: (name: string) => void;
}
export interface ImportDestinationRowsProps {
  open: ImportOfAFile;
  isRead: boolean;
  onPicked: (picked: ImportDestinationPick) => void;
  onSheetNamed: (name: string) => void;
}
export interface ImportGhostGridProps {
  isGray: boolean;
}
export interface ImportWarningHeadlineProps {
  children: React.ReactNode;
}
export interface ImportCannotShowProps {
  headline: string;
  wayOn: string | null;
}
export let GHOST_GRID_COLUMNS: number;
export let GHOST_GRID_ROWS: number;
export function useRenameField({ name, onNamed, onDone }: RenameFieldSetup) {
  let [draft, setDraft] = React.useState<string | null>(null);
  let isFinishingRef = React.useRef(false);
  let commitName = () => {
    if (isFinishingRef.current) return;
    let trimmed = draft?.trim() ?? '';
    if (trimmed !== '' && trimmed !== name) onNamed(trimmed);
    setDraft(null);
  };
  return {
    value: draft ?? name,
    onChange: ({ currentTarget }: React.ChangeEvent<HTMLInputElement>) => setDraft(currentTarget.value),
    onBlur: commitName,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (isAddressComposing(event.nativeEvent)) return;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      if (event.key === 'Escape') setDraft(null);
      else commitName();
      isFinishingRef.current = true;
      onDone?.(event.currentTarget);
      isFinishingRef.current = false;
    },
  };
}
export function namesListedWithMore(names: string[]): NamesListedWithMore {
  let listed = names.length <= MAX_NAMES_LISTED + 1 ? names : names.slice(0, MAX_NAMES_LISTED);
  return {
    names: formatUnitList(listed.map(quotedLabel)),
    moreCount: names.length - listed.length,
  };
}
export function NewSheetNameField({ name, isOff, onNamed }: NewSheetNameFieldProps) {
  let labelId = React.useId();
  return <><TextInput fullWidth className={PANE_SELECT_HEIGHT_CLASSES.className} aria-labelledby={labelId} disabled={isOff} autoComplete="off" autoCorrect="off" spellCheck={false} {...useRenameField({
          name,
          onNamed,
        })} /><span id={labelId} hidden>{importSettingsLabels.nameOfNewSheet()}</span></>;
}
export function ImportGhostGrid({ isGray = false }: ImportGhostGridProps) {
  return <div aria-hidden className="sheet-import-ghost" data-is-gray={isGray || undefined}>{GHOST_GRID_CELLS}</div>;
}
export function ImportWarningHeadline({ children }: ImportWarningHeadlineProps) {
  return <p className="m-0 text-body font-medium text-balance text-primary"><span className="me-xs inline-flex h-[1lh] items-center align-top"><Icon name="WarningFilled" size="sm" /></span>{children}</p>;
}
export function ImportCannotShow({ headline, wayOn }: ImportCannotShowProps) {
  return <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden"><ImportGhostGrid isGray /><div className="relative m-auto flex flex-col items-center gap-sm px-lg text-center"><ImportWarningHeadline>{headline}</ImportWarningHeadline>{wayOn !== null &&
            <p className="m-0 text-body text-secondary">{wayOn}</p>}</div></div>;
}
export const summaryByAgentLabel = (summary: string) =>
  translateMessage(
    {
      defaultMessage: 'Summary by Agent: {summary}',
      id: 'uveSNKwiRK',
    },
    {
      summary,
    },
  );
export const importSettingsLabels = {
  name: () =>
    translateMessage({
      defaultMessage: 'Name',
      id: '4pND26YoAZ',
    }),
  headings: () =>
    translateMessage({
      defaultMessage: 'Headings',
      id: 'i4RCq6UwPt',
    }),
  noHeadings: () =>
    translateMessage({
      defaultMessage: 'No headings',
      id: 'C0bcU/r2RV',
    }),
  leftOut: () =>
    translateMessage({
      defaultMessage: 'Left out',
      id: 'ifkuBfOpqJ',
    }),
  nameOfNewSheet: () =>
    translateMessage({
      defaultMessage: 'Name of the new sheet',
      id: '0Xqu6C19NA',
    }),
  summary: () =>
    translateMessage({
      defaultMessage: 'Summary',
      id: 'lBe/xOYlTv',
    }),
  summaryByAgent: () =>
    translateMessage({
      defaultMessage: 'Summary by Agent',
      id: 'tt67oQyMwo',
    }),
  byAgent: () =>
    translateMessage({
      defaultMessage: 'By Agent',
      id: 'q725UmuovD',
    }),
  notCertain: () =>
    translateMessage({
      defaultMessage: 'Agent wasn’t certain of this one',
      id: 'oISmIkm6Yc',
    }),
  commaDecimal: () =>
    translateMessage({
      defaultMessage: 'Comma decimal',
      id: 'd8rDqVcaiq',
    }),
  periodDecimal: () =>
    translateMessage({
      defaultMessage: 'Period decimal',
      id: 'ImqFStOwMH',
    }),
  aboveTheHeadings: () =>
    translateMessage({
      defaultMessage: 'Above the headings, so it can’t be a row',
      id: 'pTrmByLX3R',
    }),
};
export const labelAndChosen = (label: string, chosen: string) =>
  translateMessage(
    {
      defaultMessage: '{label}: {chosen}',
      id: 'UQE+W02iZS',
    },
    {
      label,
      chosen,
    },
  );
export const labelAndExample = (label: string, example: string) =>
  translateMessage(
    {
      defaultMessage: '{label}, {example}',
      id: '7kha9HJI+B',
    },
    {
      label,
      example,
    },
  );
export const MAX_NAMES_LISTED = 3;
export const quotedLabel = (label: string) =>
  translateMessage(
    {
      defaultMessage: '“{label}”',
      id: '7jUVxZKdHl',
    },
    {
      label,
    },
  );
export const notCheckedYetLabel = (setting: string) =>
  translateMessage(
    {
      defaultMessage: '{setting} (not checked yet)',
      id: '8qxk+tj/BV',
    },
    {
      setting,
    },
  );
export const formatUnitList = (units: string[]) =>
  joinAsUnitList(units);
export const importLineLabel = (line: number) =>
  translateMessage(
    {
      defaultMessage: 'Line {line, number, ::group-off}',
      id: 'B2IQKVKbaZ',
    },
    {
      line,
    },
  );
export const lineCountLabel = (count: number) =>
  translateMessage(
    {
      defaultMessage: '{count, plural, one {# line} other {# lines}}',
      id: '4Y+RMqG/Ze',
    },
    {
      count,
    },
  );
export const moreLinesLeftOutLabel = (count: number) =>
  translateMessage(
    {
      defaultMessage: '{count, plural, one {# more line left out} other {# more lines left out}}',
      id: 'f76zj1g3AG',
    },
    {
      count,
    },
  );
export const plusCountLabel = (count: number) =>
  translateMessage(
    {
      defaultMessage: '+{count, number}',
      id: 'eBy7HukaxC',
    },
    {
      count,
    },
  );
export const optionNthLabel = (nth: number) =>
  translateMessage(
    {
      defaultMessage: 'Option {nth, number, ::group-off}',
      id: '1GjLqGdE7u',
    },
    {
      nth,
    },
  );
[GHOST_GRID_COLUMNS, GHOST_GRID_ROWS] = [12, 32];
export const GHOST_BAR_WIDTHS = [62, 40, 78, 52, 34, 70, 46];
export const GHOST_GRID_CELLS = Array.from(
  {
    length: GHOST_GRID_ROWS * GHOST_GRID_COLUMNS,
  },
  (unused, cellIndex) =>
    <div key={cellIndex} className="sheet-import-ghost-cell" {...(cellIndex < GHOST_GRID_COLUMNS && {
          'data-is-name': true,
        })}><span className="sheet-import-ghost-bar" style={{
            width: `${cellIndex % GHOST_GRID_COLUMNS === 0 ? 40 : GHOST_BAR_WIDTHS[cellIndex % GHOST_BAR_WIDTHS.length]}%`,
          }} /></div>,
);
