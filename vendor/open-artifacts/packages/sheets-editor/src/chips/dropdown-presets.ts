import type { Color, Hue } from '@openartifactsai/sheets-core';
import type { DropdownPreset } from '../i18n/chip-labels.ts';
import { DROPDOWN_CHIP_SHADE } from './dropdown-colors.ts';
import { NO_COLOR } from '../model/colors.ts';
import { usesBaseMessageLocale, withBaseMessageLocale, translateMessage } from '../i18n/messages.ts';
export interface LabeledPreset {
  id: string;
  label: string;
  otherWords?: string[];
}
export type PresetInBothLocales<Preset extends LabeledPreset> = Preset & {
  inEnglish: { label: string };
};
export function presetsInBothLocales<Preset>(read: () => Preset[]): Preset[] {
  let inLocale = read();
  return usesBaseMessageLocale() ? inLocale : [...inLocale, ...withBaseMessageLocale(read).filter((preset) => !inLocale.includes(preset))];
}
export function presetLabelsInBothLocales<Preset extends LabeledPreset>(read: () => Preset[]): (Preset | PresetInBothLocales<Preset>)[] {
  let inLocale = read();
  if (usesBaseMessageLocale()) return inLocale;
  let inEnglishById = new Map(withBaseMessageLocale(read).map((preset): [string, Preset] => [preset.id, preset]));
  return inLocale.map((preset) => {
    let labelInEnglish = inEnglishById.get(preset.id)?.label ?? preset.label;
    return Object.assign(
      {},
      preset,
      {
        inEnglish: {
          label: labelInEnglish,
        },
      },
      labelInEnglish !== preset.label && {
        otherWords: [...(preset.otherWords ?? []), labelInEnglish],
      },
    );
  });
}
export const standardHue = (hue: Hue): Color => ({
  kind: 'standard',
  hue,
  shade: DROPDOWN_CHIP_SHADE,
});
export const STATUS_OPTION_SET: DropdownPreset = {
  key: 'status',
  options: [
    {
      key: 'notStarted',
      color: NO_COLOR,
    },
    {
      key: 'inProgress',
      color: standardHue('blue'),
    },
    {
      key: 'blocked',
      color: standardHue('red'),
    },
    {
      key: 'done',
      color: standardHue('green'),
    },
  ],
};
export const DROPDOWN_OPTION_SETS: DropdownPreset[] = [
  STATUS_OPTION_SET,
  {
    key: 'priority',
    options: [
      {
        key: 'low',
        color: standardHue('teal'),
      },
      {
        key: 'medium',
        color: standardHue('yellow'),
      },
      {
        key: 'high',
        color: standardHue('red'),
      },
    ],
  },
  {
    key: 'yesNo',
    options: [
      {
        key: 'yes',
        color: standardHue('green'),
      },
      {
        key: 'no',
        color: standardHue('red'),
      },
    ],
  },
  {
    key: 'approval',
    options: [
      {
        key: 'pending',
        color: standardHue('purple'),
      },
      {
        key: 'approved',
        color: standardHue('green'),
      },
      {
        key: 'rejected',
        color: standardHue('red'),
      },
    ],
  },
  {
    key: 'health',
    options: [
      {
        key: 'onTrack',
        color: standardHue('green'),
      },
      {
        key: 'atRisk',
        color: standardHue('yellow'),
      },
      {
        key: 'offTrack',
        color: standardHue('red'),
      },
    ],
  },
  {
    key: 'size',
    options: [
      {
        key: 'small',
        color: standardHue('blue'),
      },
      {
        key: 'mediumSize',
        color: standardHue('orange'),
      },
      {
        key: 'large',
        color: standardHue('teal'),
      },
      {
        key: 'extraLarge',
        color: standardHue('yellow'),
      },
    ],
  },
];

export const splitPresetsOfList = (readList: () => string): string[] =>
  presetsInBothLocales(() =>
    readList()
      .split(/[,،、，;；]/)
      .map((word) => word.trim())
      .filter((word) => word !== ''),
  );

export const PEOPLE_LIST_GROUP_LABELS = {
  comments: (count: number): string =>
    translateMessage(
      {
        defaultMessage: '{count, plural, =0 {Comment} one {Comment (#)} other {Comment (#)}}',
        id: 'UAqKP0k5te',
      },
      {
        count,
      },
    ),
  openComments: (count: number): string =>
    translateMessage(
      {
        defaultMessage: '{count, plural, one {Comment, # open} other {Comment, # open}}',
        id: 'IoEOsPCMVh',
      },
      {
        count,
      },
    ),
  barOfReader: (): string =>
    translateMessage({
      defaultMessage: 'Comments',
      id: 'rTs6g1aJiG',
    }),
  comment: (): string =>
    translateMessage({
      defaultMessage: 'Comment',
      id: 'Ia2IL+DJ0Q',
    }),
  hasComment: (): string =>
    translateMessage({
      defaultMessage: 'Has a comment',
      id: 'YEwmwvUQcN',
    }),
  commentModeByClick: (): string =>
    translateMessage({
      defaultMessage: 'Click a cell to comment. Press Esc to exit.',
      id: 'E/mXoTcPld',
    }),
  commentModeByTap: (): string =>
    translateMessage({
      defaultMessage: 'Tap a cell to comment.',
      id: 'ZOVxl27AHu',
    }),
  linkHeldByCommentMode: (): string =>
    translateMessage({
      defaultMessage: 'Links don’t open while commenting is on. Turn commenting off, then try again.',
      id: '7r0ilhm8sO',
    }),
};

export const labelWithOpenComments = (name: string, count: number): string | undefined =>
  count === 0
    ? void 0
    : translateMessage(
        {
          defaultMessage: '{count, plural, one {{name}, # open comment} other {{name}, # open comments}}',
          id: '3+Ygmg1M9m',
        },
        {
          name,
          count,
        },
      );

export const openCommentsLabel = (count: number): string =>
  translateMessage(
    {
      defaultMessage: '{count, plural, one {# open comment} other {# open comments}}',
      id: 'etnv2ZvKk5',
    },
    {
      count,
    },
  );
