/**
 * Underline and strikethrough as one control: a button for the line last
 * used (or the one the text has, when it has only one) beside a menu with
 * both. On a touch screen the menu is the whole control.
 */

import { uiText } from '../i18n/locale.ts';
import { CaretFace, SelectionCaret, SelectionIcon } from './SelectionIcon.tsx';
import type { ReactNode } from 'react';
import { isApplePlatform } from '../lib/tools.ts';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ToolButton, type ChromeSide } from './chrome.tsx';
import { useCoarsePointer } from './hooks.ts';

/** The two lines the control puts on words. */
export type LineChoice = 'underline' | 'strike';

/** One of the two lines: whether the words have it, and what a press does. */
export interface LineChoiceProps {
  pressed: boolean;
  onClick: () => void;
}

export interface LineMarksControlProps {
  underline: LineChoiceProps;
  strike: LineChoiceProps;
  /** Which shortcuts to show: both (⌘U and ⇧⌘X), underline's only, or none. */
  keys?: 'both' | 'underline';
  side: ChromeSide;
  /** Prefix of the `data-wb-lines` names the parts carry. */
  name?: string;
  /** Called once the menu has closed and given focus back (to put it back in the text being typed). */
  onMenuClosed?: () => void;
}

/** The name of the whole control. */
export const LINE_MARKS_LABEL = uiText('Underline or strikethrough');

const NAMES: Readonly<Record<LineChoice, string>> = { underline: uiText('Underline'), strike: uiText('Strikethrough') };
const ICONS: Readonly<Record<LineChoice, ReactNode>> = { underline: <SelectionIcon name="underline" />, strike: <SelectionIcon name="strike" /> };

/** The line the button shows when the text has both or neither: the one pressed last. */
let lastChosen: LineChoice = 'underline';

/** A line's shortcut as the platform writes it, when the control shows it. */
function shortcutOf(choice: LineChoice, keys: LineMarksControlProps['keys'], coarse: boolean): string | undefined {
  if (coarse || keys === undefined || (choice === 'strike' && keys !== 'both')) return undefined;
  const apple = isApplePlatform();
  if (choice === 'underline') return apple ? '⌘U' : 'Ctrl+U';
  return apple ? '⇧⌘X' : 'Ctrl+Shift+X';
}

export function LineMarksControl({ underline, strike, keys, side, name = 'lines', onMenuClosed }: LineMarksControlProps): ReactNode {
  const coarse = useCoarsePointer();
  const lines: Readonly<Record<LineChoice, LineChoiceProps>> = { underline, strike };
  const shown: LineChoice = underline.pressed === strike.pressed ? lastChosen : underline.pressed ? 'underline' : 'strike';
  const press = (choice: LineChoice): void => {
    lastChosen = choice;
    lines[choice].onClick();
  };
  const current = lines[shown];
  const menu = (
    <ChromeMenu
      side={side}
      align="start"
      tip={{ label: LINE_MARKS_LABEL, side }}
      {...(onMenuClosed !== undefined ? { onOpenChange: (open: boolean) => void (open || requestAnimationFrame(onMenuClosed)) } : {})}
      trigger={
        coarse ? (
          <ChromeButton size="xl" aria-label={LINE_MARKS_LABEL} aria-pressed={underline.pressed || strike.pressed} data-wb-lines={`${name}-menu`} className="wb-caret-button">
            <CaretFace>{ICONS[shown]}</CaretFace>
          </ChromeButton>
        ) : (
          <ChromeButton size="xl" aria-label={LINE_MARKS_LABEL} data-wb-lines={`${name}-menu`} className="wb-lines-caret mx-0.5 px-0!">
            <SelectionCaret />
          </ChromeButton>
        )
      }
    >
      {(['underline', 'strike'] as const).map((choice) => {
        const shortcut = shortcutOf(choice, keys, coarse);
        return (
          <ChromeMenuItem
            key={choice}
            icon={ICONS[choice]}
            checked={lines[choice].pressed}
            {...(shortcut !== undefined ? { shortcut } : {})}
            onSelect={() => press(choice)}
          >
            {NAMES[choice]}
          </ChromeMenuItem>
        );
      })}
    </ChromeMenu>
  );
  if (coarse) return menu;
  const shownShortcut = shown === 'underline' ? shortcutOf('underline', keys, coarse) : undefined;
  return (
    <span className="relative inline-flex" data-wb-lines={name}>
      <ToolButton
        label={NAMES[shown]}
        tip={NAMES[shown]}
        tipSide={side}
        {...(shownShortcut !== undefined ? { shortcut: shownShortcut } : {})}
        icon={ICONS[shown]}
        pressed={current.pressed}
        data-wb-lines={`${name}-${shown}`}
        onClick={() => press(shown)}
      />
      {menu}
    </span>
  );
}
