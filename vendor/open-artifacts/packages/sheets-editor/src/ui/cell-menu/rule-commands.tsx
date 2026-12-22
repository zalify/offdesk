import type { RuleInIds } from '@openartifactsai/sheets-core';
import type { MenuCommand } from '../search-menu/matching.ts';
/** A row of the rules part of the cell menu: what it shows, and what taking it does. */
export type RuleMenuItem = Pick<MenuCommand, 'id' | 'label' | 'icon' | 'whyNot' | 'run'>;
/** A rule the menu suggests for the selected cells, offered as a row. */
export interface SuggestedRuleCommand extends RuleMenuItem {
  /** The suggested rules as JSON, to tell one suggestion from another. */
  gives: string;
  /** Which cells the rule is for, in words. */
  where: string;
  /** Shows the rule on the cells while the row is pointed at, or stops showing it. */
  tryOnCells(isOn: boolean): void;
}
/** What happens when a suggested rule is pointed at or taken. */
export interface SuggestedRuleActions {
  onPointedAt(rules: RuleInIds[] | null): void;
  onTaken(rules: RuleInIds[]): void;
}
/** How the rules are opened from the menu: to write a new one, or to list them in the pane. */
export type RulesAskedFor = 'newRule' | 'list';
export const SUGGESTED_RULE_COMMAND_PREFIX = 'rules.suggested.';
