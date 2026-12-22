/**
 * Where the focus lands in a menu that opens from the keyboard or a click: on
 * the checked choice when the menu starts with a group of choices, not on the
 * first one, so the menu opens on what is picked now.
 */

/** A menu row as {@link checkedChoiceAfter} reads it. */
export interface MenuRowLike {
  getAttribute(name: string): string | null;
  closest(selector: string): unknown;
}

export const MENU_ROW_SELECTOR = '[role^="menuitem"]';

const enabled = (row: MenuRowLike): boolean => row.getAttribute('aria-disabled') !== 'true';

/**
 * The checked choice of the group `first` starts, when `first` is the first
 * row that can take the focus and a choice; null when there is none, or it is
 * off. Only the rows of that group, from `first` on, count.
 */
export function checkedChoiceAfter<Row extends MenuRowLike>(first: Row, rows: readonly Row[]): Row | null {
  if (rows.find(enabled) !== first || first.getAttribute('role') !== 'menuitemradio') return null;
  const group = first.closest('[role="group"]');
  const fromFirst = rows.slice(rows.indexOf(first));
  const runEnd = fromFirst.findIndex((row) => row.getAttribute('role') !== 'menuitemradio' || row.closest('[role="group"]') !== group);
  const choices = runEnd === -1 ? fromFirst : fromFirst.slice(0, runEnd);
  const picked = choices.find((row) => row.getAttribute('aria-checked') === 'true');
  return picked !== undefined && enabled(picked) ? picked : null;
}

/** How long after a click opened a menu its first focus may still move to the checked choice. */
const CLICK_LANDING_MS = 100;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);

/**
 * Tracks one menu's opening so its first focus can move on to the checked
 * choice: {@link MenuLanding.opened} from the menu's open change,
 * {@link MenuLanding.focused} from the popup's focus.
 */
export interface MenuLanding {
  opened(open: boolean, event: Event | undefined): void;
  focused(popup: HTMLElement, row: EventTarget | null, from: EventTarget | null): void;
}

export function createMenuLanding(): MenuLanding {
  /** Until when the next first focus moves on: a time for a click, 'key' for the keyboard (until a key or pointer moves on). */
  let pending: number | 'key' | null = null;
  let stopWatching: (() => void) | null = null;
  const clear = (): void => {
    pending = null;
    stopWatching?.();
    stopWatching = null;
  };
  return {
    opened(open, event) {
      clear();
      if (!open || event === undefined) return;
      if (event.type.startsWith('key')) {
        pending = 'key';
        const doc = event.target instanceof Node ? event.target.ownerDocument : null;
        if (doc === null) return;
        const controller = new AbortController();
        const options = { capture: true, signal: controller.signal };
        const onKey = (key: KeyboardEvent): void => {
          if (!key.repeat && !MODIFIER_KEYS.has(key.key)) clear();
        };
        doc.addEventListener('keydown', onKey, options);
        for (const type of ['pointerdown', 'mousemove', 'click']) doc.addEventListener(type, clear, options);
        stopWatching = () => controller.abort();
      } else if (event.type === 'mousedown' || event.type === 'click') {
        pending = performance.now() + CLICK_LANDING_MS;
      }
    },
    focused(popup, row, from) {
      if (pending === null || !(row instanceof HTMLElement) || !row.matches(MENU_ROW_SELECTOR) || row.closest('[role="menu"]') !== popup) return;
      const live = pending === 'key' || performance.now() <= pending;
      clear();
      if (!live) return;
      // Focus moving between rows is the person's own, and a menu with a field to type in keeps its first focus.
      if ((from instanceof Node && from !== popup && popup.contains(from)) || popup.querySelector(':read-write') !== null) return;
      const rows = Array.from(popup.querySelectorAll<HTMLElement>(MENU_ROW_SELECTOR)).filter((each) => each.closest('[role="menu"]') === popup);
      const checked = checkedChoiceAfter(row, rows);
      if (checked === null || checked === row) return;
      checked.focus({ preventScroll: true });
      checked.scrollIntoView?.({ block: 'nearest' });
    },
  };
}
