## Sheets: defaults and limits

Any cell can carry a default value, a minimum and a maximum. Use them on a model's inputs, the cells people
are meant to play with. The four calls below go in an `applyEdits`, like the edits core.md lists.

```
update <root> '{"kind":"applyEdits","base":7,"edits":[
  {"kind":"saveAsDefaults","sheet":"Plan","ranges":["C2:C3"]},
  {"kind":"setLimits","sheet":"Plan","ranges":["C2"],"minimum":0,"maximum":0.2}]}'  → {"revision":8}
update <root> '{"kind":"applyEdits","base":8,"edits":[
  {"kind":"writeCells","sheet":"Plan","topLeft":"C2","rows":[["12%"]]}]}'  → {"revision":9}
read <root> '{"kind":"readCells","sheet":"Plan","range":"C2:C3"}'
  → {"revision":9,"sheet":"Plan","range":"C2:C3","rows":{"2":[{"number":0.12,"shown":"12%"}],"3":[40.0]},"defaults":[{"address":"C2","default":{"number":0.08,"shown":"8%"},"isChanged":true},{"address":"C3","default":40.0}],"limits":[{"ranges":["C2"],"minimum":0.0,"maximum":0.2}]}
update <root> '{"kind":"applyEdits","base":9,"edits":[
  {"kind":"resetToDefaults","sheet":"Plan","ranges":["C2:C3"]},
  {"kind":"removeDefaults","sheet":"Plan","ranges":["C3"]}]}'  → {"revision":10}
```
- IN THE PAGE, A CELL THAT NO LONGER HOLDS ITS DEFAULT IS MARKED, with a way to restore it, and a list gathers
  every such cell. So when a model is done, save its inputs as defaults. For each cell, ask whether its old value
  would still be worth going back to once someone changes it. An assumed growth rate or a target price: yes. A
  status, an owner, a due date, money already spent: no, the old value is just stale, so leave those without a
  default, and labels and results too.
- `saveAsDefaults` takes each cell's current content as its default when that is a number, a boolean, a
  dropdown option, or text no longer than 255 characters. Formulas, people and `{markdown}` text are skipped, and
  so are empty cells, except when every cell of the range is empty. A Sheet has at most 1,000 cells with a default (`tooManyCellsWithADefaultValue`).
- A VALUE TO TRY IS NOT A CHANGE TO THE MODEL. When the person says "try 12%", only write the cell. When they
  say "make 12% the model's rate", write it and then save it as the cell's default.
- `readSheets` lists, for each sheet, its `cellsChangedFromDefaults`. When there are any, the results you read
  come from changed inputs, which the person may have forgotten. `resetToDefaults` puts the defaults back, for
  everyone.
- `setLimits` always takes both bounds, written in the cells' own numbers (0.08 for 8%) or as `{"date":…}`;
  `null` leaves a side open, and `null` on both sides clears the limits. After that, whatever a person types or
  you write is refused (`valueOutsideLimits`) unless it is a number inside the bounds, a formula, or `null`.
  Setting limits leaves the cells as they are, and ignores what formulas work out to, dropdowns and checkboxes.
  Use them only where a value outside makes no sense.
- A default has to lie within its cell's limits (`defaultValueOutsideLimits`). To move both, `removeDefaults`
  first.
- Writing, pasting or copying onto a cell keeps its default; moving or sorting carries the default along with
  the cell. Cells that `copyCells` lands on take the copied limits when they had none, never the defaults.
- An interactive panel's Save as default and Reset buttons in the page work on these same defaults.
