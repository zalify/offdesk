# Chart definitions

Use this form for a visual whose positions come from numbers or dates. Keep source names, row order and column names stable when editing an existing chart. A mark points to its source cell by those three coordinates, so a reader can discuss the number they see. See `reference/charts.md` for placing and revising a visual.

## A weekly series

```json
{
  "sources": {
    "weeks": {
      "kind": "data",
      "data": [
        {"week": "2026-05-04", "hours": 12},
        {"week": "2026-05-11", "hours": 9},
        {"week": "2026-05-18", "hours": 7}
      ]
    },
    "goal": {"kind": "data", "data": [{"hours": 8}]}
  },
  "definition": {
    "kind": "chart",
    "source": "weeks",
    "title": "Weekly review time fell below 8 hours",
    "axes": {
      "x": [{"type": "time", "column": "week", "period": "week", "format": {"kind": "time", "spec": "%b %d"}}],
      "y": [{"title": "Hours", "min": 0}]
    },
    "marks": [{"type": "line", "y": "hours"}],
    "annotations": [
      {"kind": "rule", "axis": "y", "source": "goal", "value": "hours", "labels": [{"kind": "text", "text": "Target"}]}
    ]
  }
}
```

Start with the decision the reader has to make. Give the finding in the title (40 characters maximum) and qualify it in `note` if needed. Keep each source rectangular and use the same units along an axis. Prepare any totals, ratios, sorting and filters in the data. The chart reads literal column names. The visual accepts up to 5,000 rows across its sources and up to 128 columns per row. Use strings, finite numbers, booleans or nulls. A null measure leaves a gap.

## Scales and series

- `axes.x` is an array containing a single axis with a `column`. Use `type` of `band` for categories, `time` for ISO calendar dates or timestamps with a time zone, `linear` for a number, or `log` for positive values. On a time scale, `period` reserves a slot even when the row is missing. Use `hour`, `day`, `week`, `month`, `quarter` or `year` with consistent period starts. An x axis can take a `title` or `"side":"before"`.
- `axes.y` defaults to one linear scale. A scale may also have `type` of `log` for points or lines, a `title`, a `format` and numeric `min` or `max` limits that cover all values. For two scales, name each, use distinct formats, give the second one `"side":"after"` and assign its marks `"axis":1`.
- Each of the 1–8 `marks` takes a `type` and a `y` column. An optional `source` picks another set of rows with the same x column. Use `title` for a series name, or a split when a column supplies those names.

| Mark | Use |
| --- | --- |
| `bar` | A value, or two y columns for the ends of a floating bar. Use bands or time periods. |
| `area` | A filled series or a band between two y columns. |
| `line` | Ordered samples, optionally with a `dash` split to separate actuals and projections. |
| `point` | A scatterplot. Use a nonnegative `size` column on one point mark to vary area. |
| `tile` | One grid with a category on each axis and a numeric `shade` column. Allow up to 60 slots across and 40 down. |

A split has the form `{"by":"region"}`. Use `group` for side-by-side bars or separate series, `stack` to accumulate a bar or area series by sign, or `hatch` on bars. Pattern splits support up to three values. A categorical axis or split follows input order unless you supply `"order":{"kind":"natural"}` or `"order":{"kind":"list","values":["East","West"]}`. List every category in an explicit order. Values missing from the rows still get a slot.

Put `"columns":[{"by":"office"}]` on a chart for a panel per office, and `wrap` for the number of panels per line (1–6). The y range is shared unless a scale has `"free":true`, which precludes explicit limits. For long category labels, use `"orient":"horizontal"` with a single panel of bars or points over a band axis.

## Readouts and context

- `whisker` on bars, lines or points is a pair of columns holding lower and upper endpoints.
- `labels` on a mark holds one or two entries such as `{"kind":"column","column":"hours"}` or `{"kind":"text","text":"Target"}`. A tile gets one column label at most.
- A numeric `format` such as `{"kind":"number","spec":".1%"}` shows a fraction as a percentage. Use `~s` for short units, `,d` for grouped integers, `.2f` for two decimals, and `+.1%` to include a sign. Optional `prefix` and `suffix` take up to four characters each. Time formats support `%Y`, `%y`, `%m`, `%b`, `%d`, `%H`, `%M` and `%S` in UTC.
- `tone` on an unsplit mark or column label compares the value (or its named `column`) with one or two increasing `cutoffs`. Values under the first are red, the middle is grey, and values at or above the last are green. Set `reverse` to true when a lower figure is better.
- `annotations` holds up to eight references. A `rule` names a `value` column. A `span` names two columns in `range`. Each row in the referenced `source` draws one line or band along `axis` (`x` or `y`), with optional `labels`. Use up to eight rows.

## Single figures and tables

For one number, use a one-row source with `{"kind":"stat","source":"totals","title":"Orders","column":"orders","deltas":[{"column":"change"}]}`. Each of up to three changes takes its own format, tone and labels.

For a compact table, use `{"kind":"table","source":"weeks","rows":[{"by":"week"}],"cells":[{"kind":"column","column":"hours","title":"Hours"}]}`. Group by one or two `rows` splits, one `columns` split, or both. Supply one record per position. A table accepts 1–10 column cells with optional `format` and `tone`, up to 50 rows, 12 column groups and 24 values across. Place a chart or a stat alongside the table as a separate visual.
