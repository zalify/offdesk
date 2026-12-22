import type { Color, Shade } from '@openartifactsai/sheets-core';
import { isCellPaletteRefreshed } from '../cell-colors.ts';
import { NO_COLOR, STANDARD_HUE_COLORS, GRAYSCALE_COLORS } from '../../model/colors.ts';
import { DROPDOWN_CHIP_SHADE } from '../../chips/dropdown-colors.ts';
export const dropdownChipColorChoices = (): Color[] => ruleColorChoicesOfShade(DROPDOWN_CHIP_SHADE);
export const ruleColorChoicesOfShade = (shade: Shade): Color[] => [
  NO_COLOR,
  ...[...(isCellPaletteRefreshed() ? GRAYSCALE_COLORS : []), ...STANDARD_HUE_COLORS].filter(
    (hueColor) => hueColor.kind === 'standard' && hueColor.shade === shade,
  ),
];
