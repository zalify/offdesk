import { Button } from '../../kit/button.tsx';
import type { IconName } from '../../kit/icon.tsx';
import type { DecimalPlaceChange, DecimalPlaceChanges } from '../../format/decimal-places.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import * as React from 'react';
import { areWaysInShown, subscribeWaysInShown } from './ways-in-shown.ts';
import { subscribeBottomInsets, getBottomSafeAreaInset } from '../../shell/bottom-insets.ts';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { MAX_DECIMAL_PLACES } from '../../format/number-format-choices.ts';
import { decimalPlacesLimitText } from '../../i18n/grid-action-labels.ts';
import { useBarIcon } from '../bar-buttons.tsx';
import { ToolbarTooltip } from '../toolbar-tooltip.tsx';
import { describeWhyNot } from '../why-not.tsx';
import { isRepeatedEnterOrSpace } from '../repeated-key-guards.tsx';
import { translateMessage } from '../../i18n/messages.ts';
import { splitPresetsOfList } from '../../chips/dropdown-presets.ts';
export function useBarTooltipSide() {
  let [side, setSide] = React.useState(barTooltipSide);
  React.useEffect(() => {
    let update = () => React.startTransition(() => setSide(barTooltipSide()));
    update();
    let stopWaysIn = subscribeWaysInShown(update);
    let stopListening = subscribeBottomInsets(update);
    return () => {
      stopWaysIn();
      stopListening();
    };
  }, []);
  return side;
}
export function whyNoDecimalStep(step: DecimalPlaceChange, { more, fewer, whyNeither }: DecimalPlaceChanges) {
  switch (whyNeither) {
    case 'noNumbers':
      return sheetMessages.decimalPlacesOfNoNumbers();
    case 'formatsDiffer':
      return sheetMessages.decimalPlacesOfFormatsThatDiffer();
    case 'dropdownOrCheckbox':
      return sheetMessages.decimalPlacesOfDropdownsAndCheckboxes();
    case 'formatHasNone':
      return sheetMessages.decimalPlacesOfFormatWithNone();
    case null:
  }
  if (more === null && fewer === null) return null;
  if (step === 'fewer' && more?.count === 1) return sheetMessages.noDecimalPlacesToRemove();
  if (step === 'more' && fewer !== null && fewer.count >= MAX_DECIMAL_PLACES - 1) return decimalPlacesLimitText(MAX_DECIMAL_PLACES);
  return sheetMessages.decimalPlacesOfFormatWithNone();
}
export interface DecimalPlacesButtonProps {
  step: DecimalPlaceChange;
  decimalPlaces: DecimalPlaceChanges;
  whyNoToolForCells: string | null;
  onChosen: (command: FormatCommand) => void;
}
export function DecimalPlacesButton({
  step,
  decimalPlaces,
  whyNoToolForCells,
  onChosen,
}: DecimalPlacesButtonProps) {
  let side = useBarTooltipSide();
  let barIcon = useBarIcon();
  let name = step === 'more' ? sheetMessages.increaseDecimalPlaces() : sheetMessages.decreaseDecimalPlaces();
  let isShut = whyNoToolForCells !== null || decimalPlaces[step] === null;
  return <ToolbarTooltip name={name} side={side} isShut={isShut}><Button variant="ghost" iconOnly icon={barIcon(DECIMAL_STEP_ICONS[step])} aria-label={name} tooltip={false} disabled={isShut} disabledReason={describeWhyNot(name, whyNoToolForCells ?? whyNoDecimalStep(step, decimalPlaces)) ?? name} disabledReasonSide={side} onKeyDown={(event) => {
        if (isRepeatedEnterOrSpace(event)) event.preventDefault();
      }} onClick={() =>
        onChosen({
          stepOfDecimalPlaces: step,
        })} /></ToolbarTooltip>;
}
export const barTooltipSide = (): 'bottom' | 'top' => (getBottomSafeAreaInset() > 0 || areWaysInShown() ? 'bottom' : 'top');
export const DECIMAL_STEP_ICONS: Record<DecimalPlaceChange, IconName> = {
  fewer: 'DecimalsFewer',
  more: 'DecimalsMore',
};

/** More words a number format, or a choice beside the formats, is found by in the search, keyed by the format. */
export const NUMBER_FORMAT_SEARCH_WORDS: Partial<Record<string, () => string>> = {
  time: () =>
    translateMessage({
      defaultMessage: 'hours, clock, times, time of day, hour, minutes, hh mm, am pm, 12 hour, time only',
      id: 'UypxR6RyIa',
    }),
  general: () =>
    translateMessage({
      defaultMessage: 'general, default, auto, clear number format',
      id: '77DgQRcnvt',
    }),
  currency: () =>
    translateMessage({
      defaultMessage:
        'money, dollar, price, currency symbol, dollars, prices, usd, cents, monetary, dollar sign, curency',
      id: 'pd1owLtnJ0',
    }),
  percent: () =>
    translateMessage({
      defaultMessage:
        'percentage, percentages, percents, per cent, pct, ratio, proportion, precent, persent, percent sign, growth rate, interest rate, percantage',
      id: 'yDdSdK/6ZO',
    }),
  roundedPercent: () =>
    translateMessage({
      defaultMessage: 'whole percent, round percent, nearest percent, percent no decimals',
      id: 'e/x1GBhHGK',
    }),
  scientific: () =>
    translateMessage({
      defaultMessage:
        'exponent, scientific notation, notation, exponential, exponents, e notation, powers of ten, power of 10, sci, mantissa',
      id: 'notT1jiJPU',
    }),
  duration: () =>
    translateMessage({
      defaultMessage:
        'elapsed, hours, minutes, seconds, time spent, time taken, length of time, hours worked, timesheet, hh mm ss, runtime, running time, interval, durations, hours and minutes',
      id: 'htMrYlGZJf',
    }),
  number: () =>
    translateMessage({
      defaultMessage:
        'comma, thousands, delimiter, separator, digits, numbers, numeric, decimals, two decimals, 2 decimals, 2 dp, thousands separator, thousand separator, commas, comma style, figures, separators, delimiters, comma separators, plain number, two decimal places, 2 decimal places, places after the point',
      id: 'o4kzPjyrOk',
    }),
  numberInParentheses: () =>
    translateMessage({
      defaultMessage:
        'negative, accounting, brackets, negatives, negative numbers, parenthesis, parens, bracketed, bracket, round brackets, negatives in brackets',
      id: 'R+W9hdqB3/',
    }),
  insertCheckbox: () =>
    translateMessage({
      defaultMessage:
        'tick box, tickbox, check box, todo, checkboxes, check boxes, tick boxes, checkmark, check mark, tick, ticks, checklist, check list, to do, todos, task, tasks, done, complete, completed, yes no, true false, boolean, chekbox, task list, checked',
      id: 'ud+Bb+ta2d',
    }),
  insertDropdown: () =>
    translateMessage({
      defaultMessage:
        'drop down, list, options, choices, pick list, dropdowns, drop downs, picker, picklist, selector, pull down, combo box, data validation, validation, multiple choice, status, category, categories, tags, labels, dropdwon, dropdown list, choice list, options list, dropdown menu, choose from list',
      id: 'ektCNn9c/O',
    }),
  insertPerson: () =>
    translateMessage({
      defaultMessage:
        'people, mention, assign, assignee, persons, contact, member, teammate, colleague, collaborator, assigned to, assignees, tag someone, at mention, staff, add person, tag person, people chip',
      id: 'pjMEHZ6JXy',
    }),
  insertDate: () =>
    translateMessage({
      defaultMessage:
        'calendar, day, date picker, dates, datepicker, today, deadline, due date, due, schedule, calender, choose date, add date, calendar picker',
      id: 'QvML3NqEzh',
    }),
  roundedNumber: () =>
    translateMessage({
      defaultMessage:
        'whole, whole number, whole numbers, integer, integers, no decimals, no decimal places, zero decimals, 0 decimals, round, rounding, round off, nearest whole, without decimals, drop decimals, nothing after the point',
      id: 'jikji3oZGm',
    }),
  roundedCurrency: () =>
    translateMessage({
      defaultMessage:
        'whole dollars, no cents, round dollars, whole amounts, nearest dollar, money, dollars, without cents, round money, drop cents',
      id: 'vviirkAR4z',
    }),
  text: () =>
    translateMessage({
      defaultMessage: 'text, keep zeros, string',
      id: 'uCNuULe68I',
    }),
  date: () =>
    translateMessage({
      defaultMessage: 'dates, short date, numeric date, mm dd yyyy, dd mm yyyy, slashes, daet, slash date',
      id: '/Plsd5QPDW',
    }),
  mediumDate: () =>
    translateMessage({
      defaultMessage:
        'medium date, abbreviated month, month abbreviation, abbreviated date, three letter month, short month name, mar 15 2026',
      id: 'qOI35+Mbbh',
    }),
  longDate: () =>
    translateMessage({
      defaultMessage:
        'long date, full date, month name, written out, full month name, month spelled out, formal date, march 15 2026',
      id: '84ga77gQLb',
    }),
  monthAndDay: () =>
    translateMessage({
      defaultMessage: 'date, day and month, month day, day month, mar 15',
      id: 'd4IYgSVjNa',
    }),
  monthAndYear: () =>
    translateMessage({
      defaultMessage: 'date, monthly, month year, year month, billing month, mar 2026',
      id: '5MjribPi/C',
    }),
  dateAndTime: () =>
    translateMessage({
      defaultMessage: 'datetime, timestamp, time stamp, date with time, day and hour, timestamps, with time, time too',
      id: 'tNu4+HD3jX',
    }),
  phoneNumber: () =>
    translateMessage({
      defaultMessage: 'phone number, telephone, tel, mobile, fax',
      id: 'S92heMvjeU',
    }),
  locale: () =>
    translateMessage({
      defaultMessage:
        'language, region, country, regional settings, regional format, decimal point, international, localization, localisation, locales, decimal separator',
      id: 'lOfZMJlUHj',
    }),
  timeZone: () =>
    translateMessage({
      defaultMessage:
        'timezone, clock, UTC, time zones, gmt, local time, offset, daylight saving, tz, world time, hour offset, greenwich',
      id: 'kmVjZQe1po',
    }),
};

export const searchWordsOfFormats = (...formats: string[]): string[] =>
  formats.flatMap((format) => splitPresetsOfList(() => NUMBER_FORMAT_SEARCH_WORDS[format]?.() ?? ''));
