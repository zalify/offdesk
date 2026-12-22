# Charts and drawings in a doc

Readers in Editing mode can select and edit the `caption` below a chart or diagram without changing the widget.

Choose the question before picking a chart. Show the measure, the unit and the comparison that answers it. Keep the reader’s original table unless they ask you to remove it. A caption can name the file and the date range. Use the surrounding paragraph to explain the consequence of the finding.

Read `reference/chart-definition.md` for charts, tables and single numbers. For a diagram with individually editable labels, read `reference/diagram.md`. Both use a widget node under the tab and a separate embed block in the text. The node holds JSON data or an SVG drawing. Docs does not run code from it.

## Place a chart

Read the tab to get its file id. In this `open-artifacts batch <root> <call>` example, replace both occurrences of `TAB` with that id. On a host use the `batch` call with this object in `args.call`. The second member places the chart and its takeaway together at the end of the tab.

```json
{
  "batch": [
    {
      "verb": "create", "object": "node", "engine": "widget", "$lid": "hours",
      "payload": {
        "parent": {"object": "file", "id": "TAB"},
        "description": "Review hours by team",
        "visual": {
          "sources": {"teams": {"kind": "data", "data": [
            {"team": "East", "hours": 12},
            {"team": "West", "hours": 8}
          ]}},
          "definition": {
            "kind": "chart", "source": "teams", "title": "East spent four more hours on reviews",
            "axes": {"x": [{"type": "band", "column": "team"}], "y": [{"title": "Hours"}]},
            "marks": [{"type": "bar", "y": "hours"}]
          }
        }
      }
    },
    {
      "verb": "update", "ref": {"object": "node", "id": "TAB"},
      "payload": {
        "ops": [{
          "op": "insert", "target": {"kind": "root"}, "side": "end",
          "source": {
            "markdown": "<?oa block hours?>\n\nWest can take the next review.",
            "blocks": {"hours": {"type": "embed", "ref": "node/$lid:hours", "caption": "Review log · May"}}
          }
        }]
      }
    }
  ]
}
```

The first answer names the node in `minted`. You can also read it from `lids.hours` or the tab’s `<embed ref='node/…'>`. An `outcome` of `published` means the visual is live. For `staged-with-errors`, inspect `report.errors` and correct the draft. A failed batch rolls both members back. To place the drawing at birth, include only the widget creation in the birth’s `batch`, set the parent id to `$lid:f`, and put the embed in the birth’s `doc.markdown` and `doc.blocks`.

## Use an uploaded CSV

Upload the file first with the `upload` action or `open-artifacts upload <root> <file>`. For the example above, a sheet headed `team,hours` can replace the `teams` entry with this source. Use the upload id in place of `ID`.

```json
{
  "kind": "ref", "ref": "blob/ID",
  "adapter": {"kind": "csv", "hasHeader": true, "columns": [
    {"type": {"kind": "literal", "type": "string"}},
    {"type": {"kind": "literal", "type": "number"}}
  ]}
}
```

Use distinct column names, with one adapter entry in file order for each header. Types include `number`, `string`, `boolean`, `date` and `datetime`. Empty fields become null. Each upload may hold up to 1 MiB of UTF-8 CSV and 100,000 data cells. Across all sources use up to 5,000 rows. Publish once the data is final. The picture keeps the values it used, and a file named by a visible chart is in use. Check that everyone with the document may see what you include.

## Inspect and revise

Use `open-artifacts read <root> <call>` with a call like this. For a host put the same object in `args.call` for `read`. Use the node id without the `node/` prefix.

```json
{"engine":"widget","ref":{"object":"node","id":"ID"}}
```

Read the returned `pub` and `code` before updating. The latter is the JSON text of this publication. Only the owner has the working draft in `draft.code`. To inspect a kept version, include `"payload":{"tab":"TAB","atRev":7}`. A standalone read with `"payload":{"kind":"screenshot"}` returns a base64 PNG of the draft when present, otherwise the publication. This requires Chrome or Chromium. Check units, contrast, clipped edges and label collisions. If a screenshot is unavailable, look at the open doc or tell the person that the rendering is unverified.

Use the same engine and ref with `open-artifacts update <root> <call>` or the host’s `update`. Add a `payload` from the following table. Numbers in `basePub` are examples. Supply the current publication number. If a guard fails, read again and preserve the other person’s changes.

| Purpose | Payload |
| --- | --- |
| Revise a diagram label by id or a chart title | `{"kind":"text","id":"title","value":"East leads by four hours","basePub":1}` |
| Change a display string on the definition | `{"kind":"definition","path":["axes","y",0,"title"],"value":"Review time (hours)","basePub":1}` |
| Change the current definition or replace an entire named source | `{"kind":"spec-patch","patches":[{"op":"set","path":"definition.marks.0.type","value":"point"}]}` |
| Update an inline source at a known publication | `{"kind":"data","basePub":1,"source":"teams","rows":[{"team":"East","hours":12}]}` |
| Stage a precise change to the stored text | `{"kind":"draft-edit","edits":[{"quote":{"exact":"\"hours\":12"},"replacement":"\"hours\":14"}]}` |
| Publish a staged edit or abandon it | `{"kind":"publish"}` or `{"kind":"discard"}` |
| Redraw the whole visual | `{"kind":"draft","basePub":1,"visual":{…}}` |

- A `data` edit replaces all rows of the named inline source. Include every row and column you want to keep. For several sources, pass `"changes":[{"source":"teams","rows":[…]},{"source":"plan","rows":[…]}]` in place of `source` and `rows`. The owner can apply the changes together when there is no draft. A stale `basePub` or one invalid change leaves all sources intact.
- For CSV charts, `visual` contains rows loaded for drawing. Use `code` to preserve the `ref` and its adapter. To change the CSV itself, upload a replacement and revise the source.
- A definition path may address the title, note or an axis or mark title. A null value removes the field. A spec patch uses one to 32 ordered changes with `set` or `remove`. Omit `basePub` for this operation. Replace rows by setting `sources.teams` to the complete source. Validation covers the entire result.
- `draft-edit` starts from the current draft, falling back to the published text. Give up to 64 replacements. Each quote must match once. Use adjacent `prefix` and `suffix` in the quote to distinguish repeated text. The result stays staged until `publish`. A broken draft leaves the live drawing intact. If someone edits a label meanwhile, reconcile that edit with your draft before redrawing.
- A redraw or creation can take `code` as JSON text in place of `visual`, up to 512 KiB. A valid redraw publishes at once. An invalid one becomes a draft whose errors you can inspect.

## Propose a drawing

Read `reference/suggestions.md` first. In the placement batch put `"suggest":true` beside `ops` on the update. Use inline data. To propose a replacement, create a new widget in the same batch, then replace just the existing embed by block id with a new embed pointing to it. Retain the caption, alignment and width as needed. The answer reports `proposed_not_created`. The person can review the source and decide. Until acceptance the embed shows a placeholder, the document keeps the previous picture and a screenshot of the proposed one is unavailable.
