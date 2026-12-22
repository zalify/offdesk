# Sharing, publishing and exports

Read this before the dashboard is shared or published, before you add or change a query on a connector whose access
the owner shares, before you show the dashboard inside another page, and when the person asks who will see what or
what the Export menu saves. Sharing is the person's to turn on, never yours. The `open-artifacts` commands named
here are the type's own command line, in `reference/cli.md`.

## On the local network

The person can open the dashboard to people on the same Wi-Fi or LAN, one link per role: `editor` changes it,
`commenter` comments and saves rows in their own `data/users/me/`, `viewer` looks. Whoever opens a link types a name
and is in as that role; their page goes read-only (or comment-only) by itself and the server refuses the rest. Only the owner's page runs the dashboard's
live queries: a guest's page shows "Live data isn't available in this view." in their place, while every attached
file, and what is worked out from files, shows to every guest. A guest editor's change to a query or the page's code
runs in the owner's page, with the owner's access. Say so before it is shared. Only the owner, the person at this
computer, sends requests to you, saves downloads here and changes the sharing; on this computer they stay the owner
even when they open a link.

- **Under a host**, sharing is the person's: `Artifact {action: "open", url, panel: "share"}` opens the Share panel
  for them, `Artifact {action: "share", url}` tells you how it is shared. Never turn it on yourself.
- **Standalone**, when the person asks: `open-artifacts share <root>` shares it and prints a link per role
  (`open-artifacts open <root> --lan` shares as it opens); `--off` stops. `--disable <role>` / `--enable <role>` turn
  links off or on (`<role>`: one, `editor,viewer`, or `all`; off holds whoever came by it until it is on again),
  `--reset <role>` gives a role a new link (the old one stops working and whoever came by it is out), `--role
  <guest>=<role>` and `--remove <guest>` change who joined (`<guest>`: an id it prints). The link options leave it
  shared or not as it was. `--json` prints the state as JSON.
- Tell the person plainly: the links are plain HTTP on the local network, so others there can read what passes, and
  a link is the permission: send each only to whom it is meant for, and reset one that went further. Links keep
  working after a restart while the server gets its port back; otherwise `share` prints new ones to give out again.
- The links and the people who joined are in `<root>/.sharing.json`: leave it, and keep it out of git.

## A connector's access

**A connector's access.** Each connector's group in Sources has *Load data using*. *Their access* (shown as *Each viewer*), the default, is where
only the owner's page loads its queries. Only the owner can pick *Your access* on their own page. With Your
access their computer approves the exact calls the dashboard's datasets on that connector make, as written, and runs
them for anyone who opens the dashboard; a filter's `{{blank}}` stays open to the values its `rules` allow. An answer
is kept and handed out again for at least five minutes. A loader's further `call(...)` is not approved, so its reader
sees no data there. The pick is `shared.<connector>` in `dash/settings` (who shared, and when): read it, never write
it, since the approval itself lives on the owner's computer, beside `connectors.json`. When the owner saves a query from Sources, an existing approval can follow that edit alone.
If the approval changed meanwhile, sharing stopped, or another query changed outside Sources, saving the
document still works. Review the pending calls in Sources. Only Share approves new or externally edited
calls. Choosing Their access removes the owner's shared access. Before you add or change a query on a shared connector,
tell the person that everyone with a link will see its answers once they share it.

The Share panel calls out a visible unpublished draft first. Its Publish button uses the same checks as the
editor, including confirmation when another person's work is in the draft. Otherwise, the panel names people
sharing query results and can take the owner to Sources for a connector readers may lack. In Sources, open
a query to see which parameter values viewers can vary. Review the full rules before sharing.

## Published to a cloud host

**Published to a cloud host** (the Share panel's publish section, or `open-artifacts publish`), the page there has no
connectors either, shared or not. Publishing a dashboard publishes its data: once the person confirms it, which they do on publishing
it themselves, the owner's linked computer runs the live queries at the stored filters and saves what they answered
beside the dashboard, so every reader sees real figures under "Data as of <time>, from <owner>'s computer". Until they
confirm, it is published without its rows. It refreshes on publish, when the owner (or an editor the owner lets ask
the agent) presses Refresh on the page, and on a timer while linked: `cloud.dataRefresh` in the settings, in minutes,
360 when unset, 0 for never. A refresh asked while the computer is off waits for it. A failed refresh keeps the rows it
had and only the owner sees why. The saved answers are `data/live` (when, whose computer, the last failure) and
`data/live/answers/<dataset id>`: read them, never write them. Each query's answer must fit in one document (256 KB);
a larger one fails by name and is never cut, so aggregate it in the query. A dataset with `"snapshot": false` beside
`source` never leaves the owner's computer: readers of the published page see "Live data isn't available in this
view." for it. Tell the person before they publish which queries' answers will be shared, and offer the opt-out for
any they would rather keep. Only the answers to the stored filters are saved, so a reader who picks another filter
value, or a loader's further call, sees no data there.

## Inside another page

To link directly to a chart, add its wrapper id to the browser link, for example `#traffic`. Use the
reader's authorized URL. A fragment grants no additional access. In a supporting iframe the viewer isolates
the card marked `data-embeddable`, including its caption and key. A normal tab shows the dashboard at the card.
Use `#view-inline` in an iframe for the whole page. Reserve `#view-pieces` for a host displaying pieces.

Readers can still load data and change filters in these read-only views. Saves are rejected and the viewer
keeps the original link. It omits editing tools, comments and requests. A host can also request this mode
on its own same-origin iframe with `data-embed-mode="view"`. To edit in a frame instead, start at the plain URL
with `data-embed-mode="edit"`. This keeps each user's existing permissions. The toolbar appears on hover or
focus and stays visible for pending changes. Editing in a frame leaves comments off and uses separate tab storage.

## Showing someone a view

In the people menu, choose a reader to see their current tab and scroll position. An editor can choose
**Follow me** to invite the room. People who are typing can accept when ready. Scrolling, touching the page
or pressing Escape ends following. A person can also watch the agent's edits while it works. Following changes
the view only. It doesn't give anyone the other person's connector access.

## Exports

From the page's Export menu (`Artifact {action: "open", url, panel: "export"}` under a host) the person saves a
copy: a PDF file of the page (made in the page, on paper-size sheets, with text that can be selected), JSON with
every source's call, and a static HTML copy of the page whose numbers no longer change. Print… in the same menu
opens the browser's print dialog instead. The PDF, Print… and the browser's own Print all use the page's print
styles ("Printing" in `reference/design-defaults.md`) and end with a line under the page saying when its data was
loaded and whether some of it is missing, so nothing on the page needs to say it for print. From Sources
they download a source's rows as CSV. To rebuild it in another product, read `reference/exporting.md`.
