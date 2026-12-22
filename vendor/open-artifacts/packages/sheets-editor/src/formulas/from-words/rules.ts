/** A formula read from words, with the other formula that may be offered beside it. */
export interface FormulaReadFromWords {
  formula: string;
  other: OtherFormulaOfWords | null;
}
/** Another formula the words may mean, and whether it is offered only beside the first one. */
export interface OtherFormulaOfWords {
  formula: string;
  mustStandToo: boolean;
}
