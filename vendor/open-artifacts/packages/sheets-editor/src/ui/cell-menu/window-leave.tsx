import * as React from 'react';
import { wordsOfRuleEntry, CONDITIONAL_FORMATTING_WORDS } from '../../messages/conditional-format.ts';
import { SUGGESTED_RULE_COMMAND_PREFIX } from './rule-commands.tsx';
import { joinMessageParts } from '../../i18n/messages.ts';
import { RuleSample } from '../../format/conditional/rule-samples.tsx';
import { areFocusLeftChecksHeld } from '../../grid/focus-left.tsx';
import type { PagePoint } from '../../comments/page-comments.ts';
import type { ShownSuggestion } from '../../format/conditional/pane-state.ts';
import type { RuleMenuItem, RulesAskedFor, SuggestedRuleActions, SuggestedRuleCommand } from './rule-commands.tsx';
/** What is done as the window is left and come back to. */
export interface WindowLeaveWatch {
  /** Draws the menu shut at once, before it closes. */
  drawShut(): void;
  close(): void;
}
export function watchWindowLeave(target: Window, { drawShut, close }: WindowLeaveWatch) {
  let isClosing = false;
  let onBlur = ({ isTrusted }: FocusEvent) => {
    if (!isTrusted || areFocusLeftChecksHeld()) return;
    if (isClosing) return;
    isClosing = true;
    drawShut();
    close();
  };
  let onFocus = ({ isTrusted }: FocusEvent) => {
    if (isTrusted && isClosing) close();
  };
  target.addEventListener('blur', onBlur);
  target.addEventListener('focus', onFocus);
  return {
    stop: () => {
      target.removeEventListener('blur', onBlur);
      target.removeEventListener('focus', onFocus);
    },
  };
}
/** A menu that shuts as the window is left: whether it is open, where it was asked, and how it closes. */
export interface MenuShutOnWindowLeave {
  isOpen: boolean;
  placeAsked: PagePoint | null;
  close(placeAsked: PagePoint): void;
}
export function useShutOnWindowLeave({ isOpen, placeAsked, close }: MenuShutOnWindowLeave) {
  let [isShut, setIsShut] = React.useState(false);
  let [seenPlaceAsked, setSeenPlaceAsked] = React.useState(placeAsked);
  if (placeAsked !== seenPlaceAsked) setSeenPlaceAsked(placeAsked);
  if (isShut && (!isOpen || placeAsked !== seenPlaceAsked)) setIsShut(false);
  let openPlace = isOpen ? placeAsked : null;
  React.useLayoutEffect(() => {
    if (openPlace === null) return;
    return watchWindowLeave(window, {
      drawShut: () => setIsShut(true),
      close: () => close(openPlace),
    }).stop;
  }, [openPlace, close]);
  return {
    isShut: isOpen && isShut,
  };
}
export const suggestedRuleItems = (suggestions: readonly ShownSuggestion[], { onPointedAt, onTaken }: SuggestedRuleActions) =>
  suggestions.map(({ rules, toSay }, index): SuggestedRuleCommand => {
    let { what, where } = wordsOfRuleEntry(toSay);
    return {
      id: `${SUGGESTED_RULE_COMMAND_PREFIX}${index}`,
      label: joinMessageParts(what),
      icon: <RuleSample rules={toSay} isSwatch={!0} />,
      whyNot: null,
      gives: JSON.stringify(rules),
      where,
      tryOnCells: (isOn) => onPointedAt(isOn ? rules : null),
      run: () => onTaken(rules),
    };
  });
export const conditionalFormatItems = (onRulesAsked: (askedFor: RulesAskedFor) => void): RuleMenuItem[] => [
  {
    id: 'rules.create',
    label: CONDITIONAL_FORMATTING_WORDS.createRule(),
    icon: 'Add',
    whyNot: null,
    run: () => onRulesAsked('newRule'),
  },
  {
    id: 'rules.show',
    label: CONDITIONAL_FORMATTING_WORDS.showRules(),
    icon: 'ConditionalFormat',
    whyNot: null,
    run: () => onRulesAsked('list'),
  },
];
