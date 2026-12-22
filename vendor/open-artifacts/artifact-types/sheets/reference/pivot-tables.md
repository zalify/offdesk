## Sheets: pivot tables

A pivot table groups a table's records and totals each group. It is a single `PIVOT` formula in one cell: it
fills the cells below and to the right of that cell and keeps up as the table changes. Write it with
`setPivotTable`, which checks it before it lands; after that, people can change it in a pane in the page.

```
update <root> '{"kind":"applyEdits","base":5,"edits":[
  {"kind":"addSheet","name":"By team"},
  {"kind":"setPivotTable","sheet":"By team","topLeft":"A1","source":{"sheet":"Orders","headerRow":1},"rows":[{"column":"A"}],"values":[{"column":"C","total":"sum"}],"filters":[{"kind":"isOneOf","column":"B","values":["Paid"]}]}]}'  → {"revision":6}
read <root> '{"kind":"readCells","sheet":"By team","range":"A1:B9"}'
  → {"revision":6,"sheet":"By team","range":"A1:B4","rows":{"1":[{"formula":"=PIVOT(,\"rows\",Orders!$A$1:$A,\"sum\",Orders!$C$1:$C,\"where\",Orders!$B$1:$B,\"is one of\",{\"Paid\"})","value":"Team","spill":{"kind":"fills","to":"B4"}},{"spilledFrom":"A1","value":"Sum of Amount"}],"2":[{"spilledFrom":"A1","value":"Total"},{"spilledFrom":"A1","value":45.0}],"3":[{"spilledFrom":"A1","value":"North"},{"spilledFrom":"A1","value":30.0}],"4":[{"spilledFrom":"A1","value":"South"},{"spilledFrom":"A1","value":15.0}]},"pivotTables":[{"sheet":"By team","topLeft":"A1","source":{"sheet":"Orders","headerRow":1},"rows":[{"column":"A"}],"values":[{"column":"C","total":"sum"}],"filters":[{"kind":"isOneOf","column":"B","values":["Paid"]}]}]}
```
- THE LAYOUT, top down: headings, the grand-total row, then a row for every group. Left to right: the group
  labels of `rows`, a column for each entry of `values`, and a column for each group of `columns`. Because the
  totals lead, they stay put as groups come and go. Subtotals are not shown. Words the table writes itself,
  such as Total, are in the Sheet's locale.
- `source` names the sheet that holds the table and the row number of its headers. The records are found for
  you, and a totals row at the foot is skipped, unless it was typed in and is not bold, so make such a row bold
  first. Columns are named by their letters, such as `"C"`.
- `rows` can list several fields; `columns` is a single field, and when it is given, `values` has exactly one
  entry. A date field can be grouped with `"by"`: `day`, `month`, `quarter` or `year`. Any field can also take
  `"order"`, and `"name"` to set its heading.
- Each entry of `values` picks its `total` from `sum`, `count`, `distinctCount`, `average`, `min`, `max` and
  `shareOfTotal`. Give one `"order":"descending"` to rank the groups by that figure, biggest first.
- FILTERS: a record is counted only when every filter lets it through. For `isOneOf` and `isNoneOf`, write the
  values the way a cell holds them: `5` as a number rather than `"5"`, a date as `{"date":"2026-01-05"}`, an
  empty cell as `null`. Times have to be equal to the second.
  `{"kind":"matchesCell","column":"B","sheet":"By team","cell":"B1"}` keeps what equals a cell's value, and
  keeps everything while that cell is blank. Such a cell lies above or to the left of the pivot table, so this
  one would start at A3.
- GIVE IT A SHEET TO ITSELF. It reserves the cells under it down as far as the source sheet has rows, and,
  when it has `columns`, the cells to its right as well, so there is no room left for anything else
  (functions.md, spilling).
- TO CHANGE ONE, resend all of it with the same `topLeft`: copy its entry from the `pivotTables` that a read of
  its cell returns, and add `"kind":"setPivotTable"`. A read that touches any of its cells lists it. A pivot table
  whose formula goes beyond what this call can express is left out of that list. To delete one, write `null`
  into its top-left cell.
- New records typed under the table are picked up straight away, except when something already sits under the
  table in a column the pivot table uses, such as a total row; then only rows inserted above that row are picked
  up. When records are missing, resend the pivot table; when that is refused, extend the total's formula over
  them first. Each call bolds its headings and totals and widens any column too narrow for them; it freezes no
  rows or columns.
