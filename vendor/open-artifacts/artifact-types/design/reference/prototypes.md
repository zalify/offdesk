# Prototypes with several screens

Choose the structure before writing `canvas.json`.

| What the person needs | What to write |
|---|---|
| One screen, or two or three tiny steps in one interaction | One file. Switch tiny steps with `<sc-if>`. |
| Static screens to compare | One independent artboard per screen. |
| Click through screens without carrying data | One artboard per screen. Link them with `<a href="Detail.dc.html">`. |
| A selection, cart or draft that travels between screens | One running `Main.dc.html` and a sibling file per screen. |

## Share state during one run

1. Keep the data, shared state and current screen in Main. Its template contains only `<sc-if>` branches
   around `<dc-import>`s and any shared shell such as a tab bar.
2. Put each screen's layout and local interactions in its file. Pass data down as props and actions back as
   callbacks. Supply small examples for missing data (`this.props.item ?? sample`) and guard callbacks with
   `?.()` so the screen renders alone. Declare objects and functions with `"editor": null`.
3. Import screens from Main. Never import Main from a screen. Edit the screen on its own artboard.
4. Navigate within the flow by callback, e.g. `onOpenCart`. Even inside a child, a link to another board leaves
   the run. Play again starts fresh.
5. A false `<sc-if>` unmounts its child. Keep drafts and scroll positions you need on return in Main.
6. Split by what changes together. Extract parts shared by screens. There is no line limit.
7. In `canvas.json`, set `is_interactive: true` only on Main unless a screen also works on its own. Place
   screens beside Main on the same canvas page and shared parts on a Components page. List every file.
8. Write Main first, then one file at a time in `order`. Expect a `hint-size` placeholder while a child is
   missing. After the last file run `open-artifacts check <root>`, preview each board and try the flow from Main.

Already have one large Main? Follow [Split an existing Main](revising.md#split-an-existing-main).

## Example · A print shop

Put these five files together in `project/`. Play Main, open the second print, type a gift note and add it
to the bag. The count changes. Open the same print again to see the note.

`canvas.json`

```json
{
  "v": 3, "createdOnFiles": {"v": 1, "at": "2026-12-12T18:00:00Z"}, "title": "Saturday Press",
  "launch": {"view": "canvas"}, "pages": [{"id":"shop","name":"Shop"},{"id":"parts","name":"Components"}],
  "boards": {
    "Main.dc.html": {"x":0,"y":0,"w":390,"h":844,"page":"shop","title":"Play shop","is_interactive":true},
    "List.dc.html": {"x":480,"y":0,"w":390,"h":844,"page":"shop"},
    "Detail.dc.html": {"x":960,"y":0,"w":390,"h":844,"page":"shop"},
    "Card.dc.html": {"x":0,"y":0,"w":342,"h":112,"page":"parts"}
  },
  "order": ["Main.dc.html","List.dc.html","Detail.dc.html","Card.dc.html"], "notes": {}, "designSystems": []
}
```

`Main.dc.html`

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Play shop</title><script src="./support.js"></script></head>
<body><x-dc>
<helmet><style>body{margin:0}</style></helmet>
<sc-if value="{{ isList }}" hint-placeholder-val="{{ true }}">
  <dc-import name="List" items="{{ items }}" count="{{ count }}" on-open="{{ open }}" hint-size="390px,844px"></dc-import>
</sc-if>
<sc-if value="{{ isDetail }}" hint-placeholder-val="{{ false }}">
  <dc-import name="Detail" item="{{ item }}" note="{{ note }}" on-note="{{ edit }}" on-back="{{ back }}"
    on-add="{{ add }}" hint-size="390px,844px"></dc-import>
</sc-if>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":390,"height":844}}'>
class Component extends DCLogic {
  items = [{ id: 1, title: 'High Tide', price: 42 }, { id: 2, title: 'After Rain', price: 36 }];
  state = { item: null, notes: {}, bag: [] };
  renderVals() {
    const { item, notes, bag } = this.state;
    return {
      isList: !item, isDetail: !!item, items: this.items, item, count: bag.length, note: notes[item?.id] ?? '',
      open: item => this.setState({ item }), back: () => this.setState({ item: null }),
      edit: text => this.setState({ notes: { ...notes, [item.id]: text } }),
      add: () => this.setState({ bag: [...bag, { item, note: notes[item.id] }], item: null })
    };
  }
}
</script></body></html>
```

`List.dc.html`

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Prints</title><script src="./support.js"></script></head>
<body><x-dc>
<helmet><style>body{margin:0}</style></helmet>
<main style="font:16px system-ui;color:#213f36;padding:24px;background:#f9f6ef;min-height:796px">
  <header style="display:flex;justify-content:space-between"><b>Saturday Press</b><span>Bag ({{ count }})</span></header>
  <h1 style="font:48px Georgia;margin:64px 0 24px">Studio prints</h1>
  <sc-for list="{{ rows }}" as="row" hint-placeholder-count="2">
    <button onClick="{{ row.open }}" style="width:100%;border:0;background:none;padding:0;margin-bottom:12px;cursor:pointer">
      <dc-import name="Card" item="{{ row.item }}" hint-size="100%,112px"></dc-import>
    </button>
  </sc-for>
</main>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":390,"height":844},"items":{"editor":null},"count":{"editor":null},"onOpen":{"editor":null}}'>
class Component extends DCLogic {
  renderVals() {
    const items = this.props.items ?? [{ title: 'High Tide', price: 42 }, { title: 'After Rain', price: 36 }];
    return { count: this.props.count ?? 0, rows: items.map(item => ({ item, open: () => this.props.onOpen?.(item) })) };
  }
}
</script></body></html>
```

`Detail.dc.html`

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Print details</title><script src="./support.js"></script></head>
<body><x-dc>
<helmet><style>body{margin:0}</style></helmet>
<main style="font:16px system-ui;color:#213f36;padding:24px;background:#f9f6ef;min-height:796px">
  <button onClick="{{ back }}" style="font:inherit;color:inherit;background:none;border:0;padding:0;min-height:44px">← Prints</button>
  <div data-picture-slot style="width:100%;aspect-ratio:4 / 3;background:#e2dfd6;margin:32px 0 12px">Studio photo</div>
  <dc-import name="Card" item="{{ item }}" hint-size="100%,112px"></dc-import>
  <label style="display:grid;gap:8px;margin:24px 0">Gift note
    <input value="{{ note }}" onChange="{{ edit }}" style="font:inherit;padding:12px;border:1px solid #928f85">
  </label>
  <button onClick="{{ add }}" style="width:100%;padding:16px;background:#213f36;color:white;font:inherit;border:0">Add to bag</button>
</main>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":390,"height":844},"item":{"editor":null},"note":{"editor":null},"onNote":{"editor":null},"onBack":{"editor":null},"onAdd":{"editor":null}}'>
class Component extends DCLogic {
  renderVals() {
    const item = this.props.item ?? { title: 'High Tide', price: 42 };
    return { item, note: this.props.note ?? '', edit: e => this.props.onNote?.(e.target.value),
      back: () => this.props.onBack?.(), add: () => this.props.onAdd?.() };
  }
}
</script></body></html>
```

`Card.dc.html`

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Print card</title><script src="./support.js"></script></head>
<body><x-dc>
<helmet><style>body{margin:0}</style></helmet>
<span style="display:flex;align-items:center;justify-content:space-between;padding:0 20px;height:112px;background:#e5eede;color:#213f36;font:26px Georgia">
  <span>{{ item.title }}</span><span style="font:16px system-ui">${{ item.price }}</span>
</span>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":342,"height":112},"item":{"editor":null}}'>
class Component extends DCLogic {
  renderVals() { return { item: this.props.item ?? { title: 'Quiet Shore', price: 40 } }; }
}
</script></body></html>
```
