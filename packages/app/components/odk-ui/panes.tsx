import * as React from "react";

/**
 * The desktop's panes: white panels that stand on the ground side by side, a little apart.
 * Not exported from the barrel: screens take `AppSheet`, `AppMain`, `AppPanes` and `AppPane`
 * (`sidebar.tsx`), `ListPane` and `ListDetailPage` (`layout.tsx`), which use these.
 */

/** One pane. */
export const PANE_LOOK = "rounded-xl border border-border bg-background shadow-xs/5";
/** How far panes stand apart. */
export const PANE_GAP = "gap-1.5";

/** Inside an `AppSheet`: tells it that something brings panes of its own. Returns how to take it back. */
export const PaneGroupContext = React.createContext<(() => () => void) | null>(null);

/**
 * Whether this is rendered in an `AppSheet`. With `own`, also says that it brings its own panes,
 * so the `AppMain` around it is no pane itself.
 */
export function usePaneGroup(own: boolean): boolean {
  const claim = React.useContext(PaneGroupContext);
  React.useLayoutEffect(() => (own && claim ? claim() : undefined), [own, claim]);
  return claim !== null;
}

/**
 * The handle between two panes: as wide as the gap they stand apart, so it takes no room of its
 * own, and a little wider to the pointer.
 */
export const PANE_RESIZER =
  "-mx-1.5 w-1.5 after:absolute after:inset-y-0 after:-inset-x-1 after:content-['']";
