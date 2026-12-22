import type { DecimalSignName, SheetId } from '@openartifactsai/sheets-core';
import { referencedTableColumns } from './references.ts';
import { tokenizeFormulaText } from './tokenizer.ts';
import { cleanTextForAgent, isPromptDataTooLong } from '../agent/prompt-text.ts';
import type { AgentPrompt } from '../format/conditional/agent-prompts.ts';
import { isNonNullObject } from '../utils/objects.ts';
import { ODD_FORMULA_CHAR_PATTERN } from './agent-answer-checks.ts';
import type { AggregateColumnWordOrder } from '../tables/connected-table-messages.ts';

type ReadsOfTableColumns = Parameters<typeof referencedTableColumns>[2];
/** A formula with each column of a table it names put as `[x]`, and the names of those columns in order. */
export function splitFormulaColumnReferences(
  formula: string,
  sheetId: SheetId,
  reads: ReadsOfTableColumns,
): { names: string[]; rest: string } {
  let columns = referencedTableColumns(formula, sheetId, reads);
  let rest = columns.reduceRight((text, { start, end }) => `${text.slice(0, start)}[x]${text.slice(end)}`, formula);
  return {
    names: columns.map(({ name }) => name),
    rest,
  };
}
/** "Units × Price" for `=[x]*[x]`: the names and numbers with the signs between them in words. */
export function nameForArithmeticFormula(names: readonly string[], rest: string, decimalSign: DecimalSignName): string | null {
  let { tokens } = tokenizeFormulaText(rest, decimalSign);
  let namesLeft = [...names];
  let words = tokens.map(({ kind, text }, index) => {
    if (index % 2 === 1) return kind === 'sign' ? COLUMN_NAME_OPERATOR_LABELS[text] : undefined;
    return kind === 'number' ? text : text === '[x]' ? namesLeft.shift() : undefined;
  });
  return tokens.length % 2 === 1 &&
    tokens.length > 1 &&
    tokens.length < 2 * MAX_COLUMN_NAME_ARGUMENTS &&
    names.length > 0 &&
    !words.includes(undefined)
    ? words.join(' ')
    : null;
}
/** "Sum of Net" for `=SUM([x])`; a lookup takes the name of the column it returns. */
export function nameForFunctionFormula(
  names: readonly string[],
  rest: string,
  decimalSign: DecimalSignName,
  { isFunctionFirst, before, between, after }: AggregateColumnWordOrder,
): string | null {
  let [first, second] = tokenizeFormulaText(rest, decimalSign).tokens;
  let [firstName, lastName] = [names[0], names.at(-1)];
  if (first?.kind !== 'name' || second?.kind !== 'open' || firstName === undefined) return null;
  let functionName = first.text.toUpperCase();
  if (COLUMN_NAME_LOOKUP_FUNCTION.test(functionName) && names.length > 1) return lastName ?? null;
  if (functionName === 'INDEX' && names.length > 1) return firstName;
  return isFunctionFirst
    ? `${before}${functionName}${between}${firstName}${after}`
    : `${before}${firstName}${between}${functionName}${after}`;
}
/** A name for a formula column worked out from its formula alone, or `null` when the formula is not one of the simple kinds. */
export function formulaColumnNameFromExpression(
  formula: string,
  sheetId: SheetId,
  reads: ReadsOfTableColumns,
  wordOrder: AggregateColumnWordOrder,
): string | null {
  let { names, rest } = splitFormulaColumnReferences(formula, sheetId, reads);
  let name =
    nameForArithmeticFormula(names, rest, reads.decimalSign) ??
    nameForFunctionFormula(names, rest, reads.decimalSign, wordOrder);
  return name !== null && name.length <= MAX_FORMULA_COLUMN_NAME ? cleanFormulaColumnName(name) : null;
}
/** The name, or the name with the first free number after it. */
export function uniqueFormulaColumnName(name: string, namesTaken: readonly string[]): string {
  let [number, unique] = [1, name];
  while (isFormulaColumnNameTaken(unique, namesTaken)) {
    number += 1;
    unique = `${name} ${number}`;
  }
  return unique;
}
export function makeFormulaColumnNameRequest(
  formula: string,
  tableName: string,
  otherColumns: readonly string[],
): AgentPrompt | null {
  let data = JSON.stringify({
    formula: cleanTextForAgent(formula),
    table: cleanTextForAgent(tableName),
    columns: otherColumns.map((name) => cleanTextForAgent(name)),
  });
  let prompt = {
    words: FORMULA_COLUMN_NAME_PROMPT,
    data,
  };
  return isPromptDataTooLong(prompt) ? null : prompt;
}
/** The name in the agent's answer, if it is one a column can have. */
export function checkedFormulaColumnName(answer: unknown): string | null {
  let named = isNonNullObject(answer) ? answer.name : null;
  if (typeof named !== 'string') return null;
  let name = cleanFormulaColumnName(named);
  return name.length <= MAX_FORMULA_COLUMN_NAME &&
    name.split(/ +/u).length <= MAX_COLUMN_NAME_WORDS &&
    VALID_FORMULA_COLUMN_NAME.test(name) &&
    !ODD_FORMULA_CHAR_PATTERN.test(name)
    ? name
    : null;
}
export const MAX_FORMULA_COLUMN_NAME = 40;
export const MAX_COLUMN_NAME_ARGUMENTS = 3;
export const MAX_COLUMN_NAME_WORDS = 4;
export const COLUMN_NAME_OPERATOR_LABELS: Partial<Record<string, string>> = {
  '*': '×',
  '/': '÷',
  '+': '+',
  '-': '−',
  '&': '&',
};
export const COLUMN_NAME_LOOKUP_FUNCTION = /^[XVH]?LOOKUP$/;
export const cleanFormulaColumnName = (name: string): string => name.replaceAll(/\p{Cc}/gu, ' ').trim();
export const isFormulaColumnNameTaken = (name: string, namesTaken: readonly string[]): boolean =>
  namesTaken.some((taken) => taken.toLowerCase() === name.toLowerCase());
export const FORMULA_COLUMN_NAME_PROMPT = `A person has added a column to a table in a spreadsheet. One formula fills every row of it. Give the column a name.

The data is JSON. formula: the column's formula, in which [@Units] is the row's value in the column Units, and Orders[Units] is all of that column of the table Orders. table: the table's name. columns: the names of its other columns.

- Say what the values are, as someone who reads the table would call them: "Total price" for =[@Units]*[@Price], "Order size" for =IF([@Units]>=50,"Large","Small").
- One to three words, and ${MAX_FORMULA_COLUMN_NAME} characters at most.
- Write it in the language and the capitalization of the other columns' names.
- It differs from each of them.
- Words alone: no formula, no brackets, no quotation marks and no web address.

Answer with JSON and nothing else: {"name": "…"}, or {"name": null} if the formula doesn't tell.`;
export const VALID_FORMULA_COLUMN_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} %&'’()+×÷−-]*$/u;
