import { ContextMenu } from '../../kit/context-menu.tsx';
import { Menu } from '../../kit/menu.tsx';
import { graphemesOf } from '../../chips/people-list.ts';
import { usesBaseMessageLocale } from '../../i18n/messages.ts';
import { HANDYMAN_SPARK_SIZE } from './handyman.tsx';
import { likelyHasKeyboard } from '../../kit/platform.ts';
import * as React from 'react';
import { CommandRows } from '../menu-with-field.tsx';
import type { ReactNode } from 'react';
import type { IconName } from '../../kit/icon.tsx';
import type { SearchableCommand } from '../search-menu/matching.ts';
import type { RuleMenuItem, SuggestedRuleCommand } from './rule-commands.tsx';
import type { ChosenIn } from '../../state/event-reducer.ts';
interface SuggestedRulesWantedProps {
  onAsked(): void;
}
export function SuggestedRulesWanted({ onAsked }: SuggestedRulesWantedProps) {
  React.useLayoutEffect(onAsked, [onAsked]);
  return null;
}
/** Shows a suggested rule on the cells while its row is pointed at, and stops when it is no longer offered. */
export interface RuleTryOn {
  tryOnCells(command: Pick<SearchableCommand, 'id'>, isOn: boolean): void;
  noteTaken(): void;
}
export function useRuleTryOn(suggestions: readonly SuggestedRuleCommand[]): RuleTryOn {
  const triedRef = React.useRef<SuggestedRuleCommand | null>(null);
  React.useEffect(() => () => triedRef.current?.tryOnCells(false), []);
  React.useEffect(() => {
    const tried = triedRef.current;
    if (tried === null || suggestions.some(({ id, gives }) => id === tried.id && gives === tried.gives)) return;
    triedRef.current = null;
    tried.tryOnCells(false);
  });
  return {
    tryOnCells(command, isOn) {
      const suggestion = suggestions.find(({ id }) => id === command.id) ?? null;
      if ((triedRef.current?.id === suggestion?.id) === isOn) return;
      triedRef.current = isOn ? suggestion : null;
      suggestion?.tryOnCells(isOn);
    },
    noteTaken() {
      triedRef.current = null;
    },
  };
}
interface SuggestedRuleRowsProps {
  heading: string | null;
  suggestions: readonly SuggestedRuleCommand[];
  openers: readonly RuleMenuItem[];
  isPointerCoarse: boolean;
  onTaken(command: RuleMenuItem, isByKey: boolean): void;
}
export function SuggestedRuleRows({
  heading,
  suggestions,
  openers,
  isPointerCoarse,
  onTaken,
}: SuggestedRuleRowsProps) {
  const ruleTryOn = useRuleTryOn(suggestions);
  if (suggestions.length === 0 && openers.length === 0) return null;
  const suggestionRows = <CommandRows commands={suggestions} isPointerCoarse={isPointerCoarse} describe={({ id }: RuleMenuItem) => suggestions.find((suggestion) => suggestion.id === id)?.where ?? null} onPointedAt={ruleTryOn.tryOnCells} onTaken={(command: RuleMenuItem, isByKey: boolean) => {
      ruleTryOn.noteTaken();
      onTaken(command, isByKey);
    }} />;
  const openerRows = <CommandRows commands={openers} isPointerCoarse={isPointerCoarse} describe={() => null} onTaken={onTaken} />;
  return <>{suggestions.length > 0 &&
        (<ContextMenu.Group>{heading !== null &&
              <Menu.GroupLabel>{heading}</Menu.GroupLabel>}{suggestionRows}</ContextMenu.Group>)}{suggestions.length > 0 && openers.length > 0 && <ContextMenu.Separator />}{openerRows}</>;
}
/** A cell's value as a menu row shows it, cut short in languages other than the base one. */
export function shortCellValue(value: string) {
  let graphemes = Array.from(graphemesOf(value));
  return usesBaseMessageLocale() || graphemes.length <= HANDYMAN_SPARK_SIZE
    ? value
    : `${graphemes.slice(0, HANDYMAN_SPARK_SIZE).join('').trimEnd()}…`;
}
interface SuggestedRulesSubmenuProps extends Omit<SuggestedRuleRowsProps, 'heading'> {
  icon: IconName;
  label: ReactNode;
  headingOfSuggestions: string;
}
export const SuggestedRulesSubmenu = ({
  icon,
  label,
  headingOfSuggestions,
  ...rowsProps
}: SuggestedRulesSubmenuProps) =>
  <ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon={icon}>{label}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup><SuggestedRuleRows {...rowsProps} heading={rowsProps.suggestions.length > 0 ? headingOfSuggestions : null} /></ContextMenu.SubmenuPopup></ContextMenu.Submenu>;
export const EXPAND_ROWS_ITEM: { icon: IconName } = {
  icon: 'Eye',
};
export const CHOSEN_IN_CELL_MENU: { chosenIn: ChosenIn & 'menu' } = {
  chosenIn: 'menu',
};
export const keyboardlessFlags = (): { isWithNoKeyboard?: true } =>
  likelyHasKeyboard()
    ? {}
    : {
        isWithNoKeyboard: !0,
      };
