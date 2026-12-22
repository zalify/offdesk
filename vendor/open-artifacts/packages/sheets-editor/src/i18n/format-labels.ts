import type { BorderStyle, Color, Edges, HorizontalAlignment, Hue, VerticalAlignment } from '@openartifactsai/sheets-core';
import type { CellType, CurrencyCode } from '../format/number-format-choices.ts';
import { translateMessage, localeForSheetFormatting, usesBaseMessageLocale } from './messages.ts';
import { sheetMessages } from './sheet-messages.ts';
import { CUSTOM_FORMAT_PLACEHOLDERS, isCurrencyCodeOffered } from '../format/number-format-choices.ts';
import { capitalizeFirst } from '../history/version-history.ts';
import { colorsEqual, WHITE_COLOR, BLACK_COLOR, LIGHT_GRAY_COLOR } from '../model/colors.ts';
import { menuMatchCountChooseRowWords } from '../messages/command-search.ts';
import { isCellPaletteRefreshed } from '../format/cell-colors.ts';
/** The groups of the number format menu. */
export type NumberFormatGroup = 'numbers' | 'percents' | 'currencies' | 'datesAndTimes';
/** A format that can be chosen for cells from the number format menu, or `mixed` when the cells' formats differ. */
export type CellFormatChoiceName =
  | 'general'
  | 'number'
  | 'roundedNumber'
  | 'numberInParentheses'
  | 'currency'
  | 'roundedCurrency'
  | 'percent'
  | 'roundedPercent'
  | 'scientific'
  | 'fraction'
  | 'date'
  | 'mediumDate'
  | 'longDate'
  | 'monthAndDay'
  | 'monthAndYear'
  | 'time'
  | 'dateAndTime'
  | 'duration'
  | 'text'
  | 'dropdown'
  | 'checkbox'
  | 'mixed'
  | CurrencyCode;
/** Why a custom number format typed by the user can't be used yet. */
export type CustomFormatProblem = 'textNeedsQuotationMarks' | 'notPrintedYet' | 'unreadable' | 'notJudged';
/** How text longer than its cell is shown: spilling over the next cells, wrapped onto more lines, or cut at the cell's edge. */
export type TextWrapping = 'overflow' | 'wrap' | 'clip';
/** The format property a color is chosen for. */
export type ColorProperty = 'fillColor' | 'textColor';
export function checkboxCellLabel({ isChecked, isNamedReadOnly }: { isChecked: boolean; isNamedReadOnly: boolean }): string {
  if (!isNamedReadOnly)
    return isChecked
      ? translateMessage({
          defaultMessage: 'Checkbox, checked',
          id: 'Y5mlX5+c30',
        })
      : translateMessage({
          defaultMessage: 'Checkbox, not checked',
          id: 'EmGWYmFwCV',
        });
  return isChecked
    ? translateMessage({
        defaultMessage: 'Checkbox, checked, read-only',
        id: '+zaBi+wAD8',
      })
    : translateMessage({
        defaultMessage: 'Checkbox, not checked, read-only',
        id: 'y9WtkL2seH',
      });
}
export function numberFormatGroupLabel(group: NumberFormatGroup): string {
  switch (group) {
    case 'numbers':
      return translateMessage({
        defaultMessage: 'Number',
        id: '5IZQfK4OKe',
      });
    case 'percents':
      return translateMessage({
        defaultMessage: 'Percent',
        id: 'f9g3Wu/4Qy',
      });
    case 'currencies':
      return translateMessage({
        defaultMessage: 'Currency',
        id: 'uRT0Ww8vqV',
      });
    case 'datesAndTimes':
      return translateMessage({
        defaultMessage: 'Date and time',
        id: 'NrEmBKhems',
      });
  }
}
export function cellTypeLabel(cellType: CellType): string {
  switch (cellType) {
    case 'general':
    case 'text':
    case 'checkbox':
    case 'dropdown':
      return numberFormatChoiceLabel(cellType);
    case 'person':
      return sheetMessages.personCells();
    case 'numbers':
    case 'percents':
    case 'currencies':
    case 'datesAndTimes':
      return numberFormatGroupLabel(cellType);
  }
}
export function currencyName(currency: CurrencyCode): string {
  let locale = localeForSheetFormatting('DisplayNames'),
    names =
      currencyNamesKnown.get(locale) ??
      new Intl.DisplayNames(locale, {
        type: 'currency',
      });
  currencyNamesKnown.set(locale, names);
  let name = names.of(currency) ?? currency;
  return usesBaseMessageLocale() ? name.replace(/ \S+$/u, (lastWord) => lastWord.toLowerCase()) : name;
}

/** The label of a color tool and its color; with the polish on, the fill color is so called and no text color is the default. */
export function colorToolLabel(property: ColorProperty, color: Color | null, isPolishOn = !1): string {
  if (isPolishOn && property === 'fillColor')
    return translateMessage(
      {
        defaultMessage: 'Fill color, {color}',
        id: 'sIMcel/PXO',
      },
      {
        color: cellColorName(property, color),
      },
    );
  return translateMessage(
    {
      defaultMessage: '{property, select, fillColor {Cell color, {color}} other {Text color, {color}}}',
      id: '6jdqajSVqt',
    },
    {
      property,
      color: cellColorName(property, color, isPolishOn),
    },
  );
}
export function numberFormatChoiceLabel(choice: CellFormatChoiceName): string {
  if (isCurrencyCodeOffered(choice)) return capitalizeFirst(currencyName(choice));
  switch (choice) {
    case 'general':
      return translateMessage({
        defaultMessage: 'Automatic',
        id: '5wxJthgJ0T',
      });
    case 'number':
      return translateMessage({
        defaultMessage: 'Number',
        id: 'RgyHdSZFuR',
      });
    case 'roundedNumber':
      return translateMessage({
        defaultMessage: 'Number (rounded)',
        id: 'ObOM+zfvqx',
      });
    case 'numberInParentheses':
      return translateMessage({
        defaultMessage: 'Number (parentheses)',
        id: 'GZPKke7ehd',
      });
    case 'currency':
      return translateMessage({
        defaultMessage: 'Currency',
        id: 'jq1KkNhWpm',
      });
    case 'roundedCurrency':
      return translateMessage({
        defaultMessage: 'Currency (rounded)',
        id: 'daLY3qi3BM',
      });
    case 'percent':
      return translateMessage({
        defaultMessage: 'Percent',
        id: '5A4QNvMCYL',
      });
    case 'roundedPercent':
      return translateMessage({
        defaultMessage: 'Percent (rounded)',
        id: '2DTwPYXjdQ',
      });
    case 'scientific':
      return translateMessage({
        defaultMessage: 'Scientific',
        id: '00PI08DIs7',
      });
    case 'fraction':
      return translateMessage({
        defaultMessage: 'Fraction',
        id: 'sl9dWNWusR',
      });
    case 'date':
      return translateMessage({
        defaultMessage: 'Date',
        id: '3DGETGAT1Q',
      });
    case 'mediumDate':
      return translateMessage({
        defaultMessage: 'Date (short month)',
        id: 's/SzjM09ti',
      });
    case 'longDate':
      return translateMessage({
        defaultMessage: 'Date (full month)',
        id: 'yatid+VCPy',
      });
    case 'monthAndDay':
      return translateMessage({
        defaultMessage: 'Month and day',
        id: 'zxOZXizAFg',
      });
    case 'monthAndYear':
      return translateMessage({
        defaultMessage: 'Month and year',
        id: 'QE+hNORDhD',
      });
    case 'time':
      return translateMessage({
        defaultMessage: 'Time',
        id: 'PmsOvXue8q',
      });
    case 'dateAndTime':
      return translateMessage({
        defaultMessage: 'Date and time',
        id: '9nJEzkx1IY',
      });
    case 'duration':
      return translateMessage({
        defaultMessage: 'Duration',
        id: 'dljaRq9vqi',
      });
    case 'text':
      return translateMessage({
        defaultMessage: 'Plain text',
        id: 'oskFw4qSpV',
      });
    case 'dropdown':
      return dropdownPaneMessages.dropdown();
    case 'checkbox':
      return sheetMessages.checkboxCells();
    case 'mixed':
      return translateMessage({
        defaultMessage: 'Mixed',
        id: 'mq3+CFfuav',
      });
  }
}
export function customFormatProblemText(why: CustomFormatProblem): string {
  switch (why) {
    case 'textNeedsQuotationMarks':
      return translateMessage(
        {
          defaultMessage: 'Put text in quotation marks, as in {pattern}.',
          id: 'isMYGUDOMe',
        },
        {
          pattern: CUSTOM_FORMAT_PLACEHOLDERS.withUnitAndDecimals,
        },
      );
    case 'notPrintedYet':
      return translateMessage(
        {
          defaultMessage: 'Sheets can’t show this format yet. Try one like {pattern}.',
          id: 'Pf6ZURYTHb',
        },
        {
          pattern: CUSTOM_FORMAT_PLACEHOLDERS.withDecimals,
        },
      );
    case 'unreadable':
    case 'notJudged':
      return translateMessage(
        {
          defaultMessage: 'Sheets can’t read this format. Try one like {pattern}.',
          id: 'q0xm8vs0YL',
        },
        {
          pattern: CUSTOM_FORMAT_PLACEHOLDERS.withDecimals,
        },
      );
  }
}
export function horizontalAlignmentLabel(alignment: HorizontalAlignment): string {
  switch (alignment) {
    case 'left':
      return translateMessage({
        defaultMessage: 'Left',
        id: 'UajUQBhWWl',
      });
    case 'center':
      return translateMessage({
        defaultMessage: 'Center',
        id: 'RcJXvowFzy',
      });
    case 'right':
      return translateMessage({
        defaultMessage: 'Right',
        id: 'e4dLDKguD8',
      });
    case 'general':
      return translateMessage({
        defaultMessage: 'Automatic',
        id: '/eprchPQia',
      });
  }
}
export function verticalAlignmentLabel(alignment: VerticalAlignment): string {
  switch (alignment) {
    case 'top':
      return translateMessage({
        defaultMessage: 'Top',
        id: 'DiZjb1Cg/Z',
      });
    case 'center':
      return translateMessage({
        defaultMessage: 'Middle',
        id: 'HLY4PYSNRw',
      });
    case 'bottom':
      return translateMessage({
        defaultMessage: 'Bottom',
        id: 'Rc0b+q96bd',
      });
  }
}
export function textWrappingLabel(wrapping: TextWrapping): string {
  switch (wrapping) {
    case 'overflow':
      return translateMessage({
        defaultMessage: 'Overflow',
        id: 'KYs/qJNmj9',
      });
    case 'wrap':
      return translateMessage({
        defaultMessage: 'Wrap',
        id: '5cGeTxizAm',
      });
    case 'clip':
      return translateMessage({
        defaultMessage: 'Clip',
        id: '4HAjgN3GtE',
      });
  }
}
export function cellColorName(property: ColorProperty, color: Color | null, isPolishOn = false): string {
  if (isPolishOn && property === 'textColor' && color?.kind === 'none')
    return translateMessage({
      defaultMessage: 'Default',
      id: 'jZVfTzPpck',
    });
  if (color === null)
    return translateMessage({
      defaultMessage: 'Mixed',
      id: '9UcaBtZW1U',
    });
  if (colorsEqual(color, WHITE_COLOR))
    return translateMessage({
      defaultMessage: 'White',
      id: 'c4APvFigus',
    });
  if (colorsEqual(color, BLACK_COLOR))
    return translateMessage({
      defaultMessage: 'Black',
      id: 'pNheB07+QR',
    });
  switch (color.kind) {
    case 'none':
      return property === 'fillColor'
        ? translateMessage({
            defaultMessage: 'None',
            id: 'YmnyW2YeVG',
          })
        : translateMessage({
            defaultMessage: 'Automatic',
            id: 'nyk43hnFbe',
          });
    case 'rgb':
      return colorsEqual(color, LIGHT_GRAY_COLOR) ? standardColorName('gray', 40) : color.hex.toUpperCase();
    case 'standard':
      return isPinkHue(color.hue) ? pinkShadeLabel(color.shade) : standardColorName(color.hue, color.shade);
  }
}
export function borderEdgesLabel(edges: Edges | 'clear'): string {
  switch (edges) {
    case 'all':
      return translateMessage({
        defaultMessage: 'All borders',
        id: 'Z/A1wtuCht',
      });
    case 'inner':
      return translateMessage({
        defaultMessage: 'Inner borders',
        id: 'Vp+yWwnqBa',
      });
    case 'innerHorizontal':
      return translateMessage({
        defaultMessage: 'Inner horizontal borders',
        id: 'rVp7oXCG6+',
      });
    case 'innerVertical':
      return translateMessage({
        defaultMessage: 'Inner vertical borders',
        id: '0NJJ0LjqX4',
      });
    case 'outer':
      return translateMessage({
        defaultMessage: 'Outer borders',
        id: 'cxY68kGlHT',
      });
    case 'left':
      return translateMessage({
        defaultMessage: 'Left border',
        id: 'BdO0cByCL6',
      });
    case 'top':
      return translateMessage({
        defaultMessage: 'Top border',
        id: '3l6PecZpDc',
      });
    case 'right':
      return translateMessage({
        defaultMessage: 'Right border',
        id: 'rAnvCEhw/4',
      });
    case 'bottom':
      return translateMessage({
        defaultMessage: 'Bottom border',
        id: 'RTjyBvvb67',
      });
    case 'clear':
      return translateMessage({
        defaultMessage: 'Clear borders',
        id: '3lbXKn5C3K',
      });
  }
}
export function borderStyleLabel(style: BorderStyle): string {
  switch (style) {
    case 'thin':
      return translateMessage({
        defaultMessage: 'Thin',
        id: '4U/uqY09nF',
      });
    case 'medium':
      return translateMessage({
        defaultMessage: 'Medium',
        id: 'O3ZwhFuYdS',
      });
    case 'thick':
      return translateMessage({
        defaultMessage: 'Thick',
        id: 'ks3Zx2NCoh',
      });
    case 'dashed':
      return translateMessage({
        defaultMessage: 'Dashed',
        id: '2upMP0Uhzo',
      });
    case 'dotted':
      return translateMessage({
        defaultMessage: 'Dotted',
        id: 'S8VNnQ2XVE',
      });
    case 'double':
      return translateMessage({
        defaultMessage: 'Double',
        id: 'J1StXApEUC',
      });
  }
}
export const commandMatchCountText = (count: number, takesLabel: string | null): string =>
  takesLabel === null
    ? translateMessage(
        {
          defaultMessage: '{count, plural, =0 {No matches} one {# match} other {# matches}}',
          id: 'ddzYQhP1El',
        },
        {
          count,
        },
      )
    : menuMatchCountChooseRowWords(count, takesLabel);
export const commandSearchStopWords = (): string =>
  translateMessage({
    defaultMessage: 'a an the and as format formats formatted formatting please',
    id: 'zs1LWZOMWE',
  });
/** Other words the checkbox and dropdown formats are found by. */
export const customFormatOfferLabel = (): string =>
  translateMessage({
    defaultMessage:
      'todo, to do, todos, task, tasks, task list, checklist, check list, done, complete, completed, checked, yes no, true false, boolean, list, options, choices, multiple choice, data validation, validation, status, category, categories, tags, labels',
    id: '/u71wIqI1a',
  });
/** The row that offers what was typed as a custom format. */
export const customFormatTypedLabel = (typed: string): string =>
  translateMessage(
    {
      defaultMessage: 'Custom format: {typed}',
      id: 'GiIx7b7X8a',
    },
    {
      typed,
    },
  );
export const numberFormatGroupHeardAs = (group: NumberFormatGroup, choice: CellFormatChoiceName): string =>
  translateMessage(
    {
      defaultMessage: '{list}, {format}',
      id: 'vk1duNnGcN',
    },
    {
      list: numberFormatGroupLabel(group),
      format: numberFormatChoiceLabel(choice),
    },
  );
export const chosenCellTypeHeardAs = (cellType: string): string =>
  translateMessage(
    {
      defaultMessage: '{type}, chosen',
      id: 'Bm/u7L44Fd',
    },
    {
      type: cellType,
    },
  );
/** The names of currencies by the locale they are named in. */
export const currencyNamesKnown = new Map<string, Intl.DisplayNames>();
export const formatPreviewText = (example: string): string =>
  translateMessage(
    {
      defaultMessage: 'Preview: {example}',
      id: 'hyYXjbj84A',
    },
    {
      example,
    },
  );
export const textWrappingButtonLabel = (wrapping: TextWrapping | null): string =>
  wrapping === null
    ? translateMessage({
        defaultMessage: 'Text wrapping, Mixed',
        id: 'QmxhwQs6gv',
      })
    : translateMessage(
        {
          defaultMessage: 'Text wrapping, {choice}',
          id: 'f5zkTL/6TG',
        },
        {
          choice: textWrappingLabel(wrapping),
        },
      );

/** With the refreshed palette, magenta is named pink. */
export const isPinkHue = (hue: Hue): boolean => hue === 'magenta' && isCellPaletteRefreshed();

export const pinkLabel = (): string =>
  translateMessage({
    defaultMessage: 'Pink',
    id: 'CM+UMjZGfO',
  });

export const pinkShadeLabel = (shade: number): string =>
  translateMessage(
    {
      defaultMessage: 'Pink {shade}',
      id: '7PoXw/w7Ge',
    },
    {
      shade: String(shade),
    },
  );
export const standardColorName = (hue: Hue, shade: number): string =>
  translateMessage(
    {
      defaultMessage:
        '{hue, select, gray {Gray {shade}} red {Red {shade}} orange {Orange {shade}} yellow {Yellow {shade}} green {Green {shade}} teal {Teal {shade}} blue {Blue {shade}} purple {Purple {shade}} other {Magenta {shade}}}',
      id: '9f78KhXUcW',
    },
    {
      hue,
      shade: String(shade),
    },
  );

export const fillOrCellColorLabel = (isPolishOn: boolean): string =>
  isPolishOn ? sheetMessages.fillColor() : sheetMessages.cellColor();
export const sampleNumberText = (): string =>
  translateMessage({
    defaultMessage: '1,200',
    id: 'ZmomhS4XmP',
  });

export const toolMixedLabel = (tool: string): string =>
  translateMessage(
    {
      defaultMessage: '{tool}: mixed',
      id: 'MbvjSCEIIS',
    },
    {
      tool,
    },
  );

/** What sets the color the cells show over their own: a color rule, a dropdown, or the header's ground. */
export type ColorSetBy = 'rule' | 'dropdown' | 'header';
export const toolSetByLabel = (tool: string, by: ColorSetBy): string =>
  translateMessage(
    {
      defaultMessage:
        '{by, select, rule {{tool}: set by a color rule} dropdown {{tool}: set by the dropdown} other {{tool}: default}}',
      id: '9N8qFv1WKi',
    },
    {
      tool,
      by,
    },
  );

export const setByLabel = (by: Exclude<ColorSetBy, 'header'>): string =>
  by === 'rule'
    ? translateMessage({
        defaultMessage: 'Set by a color rule',
        id: 'g+c2Y0mX3F',
      })
    : translateMessage({
        defaultMessage: 'Set by the dropdown',
        id: '3mHeUNEBvp',
      });
export const borderMenuMessages = {
  style: () =>
    translateMessage({
      defaultMessage: 'Thickness',
      id: 'tYCF4a4Ux0',
    }),
  color: () =>
    translateMessage({
      defaultMessage: 'Color',
      id: 'e5zS3c+8zN',
    }),
  borderStyle: () =>
    translateMessage({
      defaultMessage: 'Border thickness',
      id: 'MJOxIEukT+',
    }),
  borderColor: () =>
    translateMessage({
      defaultMessage: 'Border color',
      id: 'DvblvVEUZ4',
    }),
  showGridlines: () =>
    translateMessage({
      defaultMessage: 'Show gridlines',
      id: '8QSaLG0zPm',
    }),
};
export const bordersButtonLabel = (which: string): string =>
  translateMessage(
    {
      defaultMessage:
        '{which, select, none {Borders, none} all {Borders, all} outer {Borders, outer} inner {Borders, inner} top {Borders, top} bottom {Borders, bottom} left {Borders, left} right {Borders, right} horizontal {Borders, inner horizontal} vertical {Borders, inner vertical} unsure {Borders} other {Borders, some}}',
      id: 'IkSDLcg4tk',
    },
    {
      which,
    },
  );
export const borderThicknessButtonLabel = (style: BorderStyle): string =>
  translateMessage(
    {
      defaultMessage: 'Border thickness, {style}',
      id: '9IJPT2SXvh',
    },
    {
      style: borderStyleLabel(style),
    },
  );
export const borderColorButtonLabel = (color: Color | null, isPolishOn = false): string =>
  translateMessage(
    {
      defaultMessage: 'Border color, {color}',
      id: 'q7kvj6Npe2',
    },
    {
      color: cellColorName('textColor', color, isPolishOn),
    },
  );
export const dropdownPaneMessages = {
  dropdown: () =>
    translateMessage({
      defaultMessage: 'Dropdown',
      id: '0HohQBiRC5',
    }),
  paneTitle: () =>
    translateMessage({
      defaultMessage: 'Dropdown',
      id: 'J9pHkuyZ/k',
    }),
  selectCellWithDropdown: () =>
    translateMessage({
      defaultMessage: 'Select a cell with a dropdown',
      id: 'l0zVNJHJq3',
    }),
  optionsWillAppearHere: () =>
    translateMessage({
      defaultMessage: 'The dropdown’s options will appear here.',
      id: '3+CaPO/lGk',
    }),
  colors: () =>
    translateMessage({
      defaultMessage: 'Colors',
      id: '/qsHSE5X8Y',
    }),
  optionColors: () =>
    translateMessage({
      defaultMessage: 'Option colors',
      id: 'eLb5RFNXoQ',
    }),
  moreColors: () =>
    translateMessage({
      defaultMessage: 'More colors',
      id: '7DgU77PuUQ',
    }),
  options: () =>
    translateMessage({
      defaultMessage: 'Options',
      id: 'n54Lrm9U5P',
    }),
  appliesTo: () =>
    translateMessage({
      defaultMessage: 'Applies to',
      id: '2p1vHpvoXy',
    }),
  cells: () =>
    translateMessage({
      defaultMessage: 'Cells',
      id: '8xHzouB02c',
    }),
  useSelection: () =>
    translateMessage({
      defaultMessage: 'Use selection',
      id: 'E7kK7gRK+f',
    }),
  headerRow: () =>
    translateMessage({
      defaultMessage: 'Header row',
      id: 'fp4+096hL1',
    }),
  multipleOptions: () =>
    translateMessage({
      defaultMessage: 'Multiple options',
      id: 'l7afVDuuV8',
    }),
  optionName: () =>
    translateMessage({
      defaultMessage: 'Option name',
      id: 'XclmYgLTmP',
    }),
  moreForDropdown: () =>
    translateMessage({
      defaultMessage: 'Dropdown actions',
      id: 'a1t9aarnNq',
    }),
  deleteOption: () =>
    translateMessage({
      defaultMessage: 'Delete',
      id: 'hSuqBu8Kee',
    }),
  presets: () =>
    translateMessage({
      defaultMessage: 'Presets',
      id: '8Jcmo9e+DE',
    }),
  editOptions: () =>
    translateMessage({
      defaultMessage: 'Edit options',
      id: '9tHE/iNdG0',
    }),
  option: () =>
    translateMessage({
      defaultMessage: 'Option',
      id: 'vDRZXMICLT',
    }),
  addOption: () =>
    translateMessage({
      defaultMessage: 'Add option',
      id: '6XCAV3cGCj',
    }),
  everywhere: () =>
    translateMessage({
      defaultMessage: 'Everywhere',
      id: 'TIX/qcGhMR',
    }),
  startFrom: () =>
    translateMessage({
      defaultMessage: 'Presets',
      id: 'd0dlL8goA1',
    }),
  customOptions: () =>
    translateMessage({
      defaultMessage: 'Custom',
      id: 'lik0YVSJ0/',
    }),
  mostOptionsReached: () =>
    translateMessage({
      defaultMessage: 'A dropdown can have up to 100 options.',
      id: '+T38pAp823',
    }),
  keysThatMoveOption: () =>
    translateMessage({
      defaultMessage: 'Use the up and down arrow keys to move it.',
      id: 'jF/6Zvx5FC',
    }),
};
