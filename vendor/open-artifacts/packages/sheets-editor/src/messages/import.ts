import type { ParagraphList } from '@openartifactsai/sheets-core';
import type { InteractiveDefaultsSavedOffer } from '../state/initial-state.ts';
import type { DuplicateRefusedNotice } from '../state/sheet-tabs.ts';
import { translateMessage } from '../i18n/messages.ts';

/** A column of a sheet as import notes name it: its letters, and its heading when it has one. */
export interface ImportColumnLabel {
  letters: string;
  name: string | null;
}

/** New dropdown options an import adds to one column. */
export interface DropdownOptionsAdded {
  column: ImportColumnLabel;
  labels: string[];
}

/** What importing a file into a sheet would change. */
export interface ImportIntoSheetChanges {
  isReplaced: boolean;
  addedCount: number;
  changedCount: number;
  sameCount: number;
  goneCount: number;
  untouchedCount: number;
  /** The rows previewed; only their number is read here. */
  rows: readonly unknown[];
  optionsAdded: DropdownOptionsAdded[];
  columnsCleared: ImportColumnLabel[];
  formulasWrittenOver: { count: number; columns: ImportColumnLabel[] };
}

/** A kind of list a cell's lines can be. */
export type ParagraphListKind = Exclude<ParagraphList['kind'], 'none'>;

/** Why an interactive sheet shows a problem in place of its panel. */
export type InteractiveTroubleWhy = 'cantBeShown' | 'tooMuchData' | 'notLoaded' | 'stopped';

/** What was last done in an interactive sheet: its changes undone, one control reset, or its values saved as defaults. */
export type LastDoneInInteractive =
  | { what: 'interactiveChangesUndone' }
  | { what: 'changeInInteractiveReset'; label: string }
  | { what: 'interactiveDefaultsSaved' };

/** Why a sheet that shows an interactive was not duplicated. */
export type InteractiveNotDuplicatedWhy = Exclude<DuplicateRefusedNotice['why'], 'chartsNotCopied'>;
export function listKindName(kind: ParagraphListKind): string {
  switch (kind) {
    case 'bullet':
      return translateMessage({
        defaultMessage: 'Bulleted list',
        id: '3cPsFM4vaz',
      });
    case 'numbered':
      return translateMessage({
        defaultMessage: 'Numbered list',
        id: 'Q8Yu8zRwwm',
      });
    case 'checkbox':
      return translateMessage({
        defaultMessage: 'Checklist',
        id: 'fGEcnqeBe8',
      });
  }
}
export function listKindOnOffWords(kind: ParagraphListKind, isOn: boolean): string {
  switch (kind) {
    case 'bullet':
      return translateMessage(
        {
          defaultMessage: '{isOn, select, true {Bulleted list on} other {Bulleted list off}}',
          id: 'NVvCzIKwD9',
        },
        {
          isOn: String(isOn),
        },
      );
    case 'numbered':
      return translateMessage(
        {
          defaultMessage: '{isOn, select, true {Numbered list on} other {Numbered list off}}',
          id: 'S8rD6WgwrV',
        },
        {
          isOn: String(isOn),
        },
      );
    case 'checkbox':
      return translateMessage(
        {
          defaultMessage: '{isOn, select, true {Checklist on} other {Checklist off}}',
          id: 'VggFzlOIrF',
        },
        {
          isOn: String(isOn),
        },
      );
  }
}

export function lastDoneInInteractiveText(done: LastDoneInInteractive): string {
  switch (done.what) {
    case 'interactiveChangesUndone':
      return interactiveChangesUndoneText();
    case 'changeInInteractiveReset':
      return translateMessage(
        {
          defaultMessage: '{label} was reset',
          id: 'ffYzeLaIDi',
        },
        {
          label: done.label,
        },
      );
    case 'interactiveDefaultsSaved':
      return savedAsDefaultLabel();
  }
}
export function interactiveFixAsk(why: InteractiveTroubleWhy): string | null {
  if (why === 'cantBeShown')
    return translateMessage({
      defaultMessage: 'Fix this interactive sheet. It can’t be shown.',
      id: 'LcfPjmY4X7',
    });
  if (why === 'tooMuchData')
    return translateMessage({
      defaultMessage: 'Fix this interactive sheet. It has too much data.',
      id: 'bLQwFxbtpn',
    });
  return null;
}
export const checkedStateWords = (isChecked: boolean): string =>
  translateMessage(
    {
      defaultMessage: '{isChecked, select, true {Checked} other {Not checked}}',
      id: 'mjCtbKVuni',
    },
    {
      isChecked: String(isChecked),
    },
  );
export const goToAddressLabel = (address: string): string =>
  translateMessage(
    {
      defaultMessage: 'Go to {address}',
      id: 'YxmtNXjXZ8',
    },
    {
      address,
    },
  );
export const formulaBarCellAnnouncement = (address: string, text: string): string =>
  text === ''
    ? translateMessage(
        {
          defaultMessage: 'Formula bar shows {address}, empty',
          id: '787xzbVr61',
        },
        {
          address,
        },
      )
    : translateMessage(
        {
          defaultMessage: 'Formula bar shows {address}, {text}',
          id: 'fPPO8K6/NS',
        },
        {
          address,
          text,
        },
      );
export const interactiveNotWritableText = (): string =>
  translateMessage({
    defaultMessage: 'This control can’t change its cell. Ask Agent to fix the interactive sheet.',
    id: 'HeJ32Pn9qA',
  });
export const interactiveWritesTooLargeText = (): string =>
  translateMessage({
    defaultMessage: 'Nothing was saved, because this interactive sheet changes too much data. You can ask Agent to fix it.',
    id: 'eqIGp0VArQ',
  });
export const interactiveNotDuplicatedText = (why: InteractiveNotDuplicatedWhy): string =>
  why === 'interactiveNotCopied'
    ? translateMessage({
        defaultMessage: 'Nothing was duplicated, because that interactive sheet couldn’t be copied. Try again.',
        id: '+UxE9FqS0t',
      })
    : translateMessage({
        defaultMessage: 'Nothing was duplicated, because that interactive sheet can’t be copied. You can ask Agent to make a new one.',
        id: '5ORD0glPds',
      });
export const interactiveChangesUndoneText = (): string =>
  translateMessage({
    defaultMessage: 'Your changes were undone',
    id: 'bQFCxaC0rN',
  });

export const savedAsDefaultLabel = (): string =>
  translateMessage({
    defaultMessage: 'Saved as default',
    id: 'g+fA0i/reu',
  });

export const savedAsDefaultUndoWords = ({ isSaved }: Pick<InteractiveDefaultsSavedOffer, 'isSaved'>): { title: string; undoLabel: string } => ({
  title: isSaved
    ? savedAsDefaultLabel()
    : translateMessage({
        defaultMessage: 'Saving as default…',
        id: 'nIba4ArFAg',
      }),
  undoLabel: translateMessage({
    defaultMessage: 'Undo save',
    id: 'K5cwVlK3TJ',
  }),
});
export const compareLabelsByCodePoint = (label: string, other: string): number => (label < other ? -1 : label > other ? 1 : 0);
