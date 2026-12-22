/**
 * A host may mark a dashboard frame as a viewer or ask to edit in place. A viewing frame
 * never gains write access, and editing still depends on the connected viewer's abilities.
 */
export function frameMode(win: Window): string | null {
  if (win === win.parent) return null;
  const mode = win.document.documentElement.dataset.embedMode;
  if (mode !== undefined) return mode;
  try {
    return win.frameElement?.getAttribute('data-embed-mode') ?? null;
  } catch {
    return null;
  }
}

export function editingFrame(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute('data-embed-editor');
}

/** A host which owns the tab title can still expose the dashboard name to assistive technology. */
export function nameDashboard(title: string): void {
  if (document.head.querySelector('meta[name="open-artifacts:title"][content="page"]')) document.documentElement.setAttribute('aria-label', title);
  else document.title = title;
}

/** Keep editor tab history separate from the parent even on a shared origin. */
function frameStorage(tab: Storage): Storage {
  const prefix = 'open-artifacts:editing/';
  function entries(): string[] {
    const names: string[] = [];
    for (let i = 0; i < tab.length; i++) {
      const name = tab.key(i);
      if (name?.startsWith(prefix)) names.push(name.slice(prefix.length));
    }
    return names;
  }
  return {
    get length() { return entries().length; },
    key(index) { return entries()[index] ?? null; },
    clear() { for (const name of entries()) tab.removeItem(prefix + name); },
    getItem(name) { return tab.getItem(prefix + name); },
    setItem(name, value) { tab.setItem(prefix + name, value); },
    removeItem(name) { tab.removeItem(prefix + name); },
  };
}

/** Called before any per-tab editor state is read. */
export function prepareFrame(win: Window): void {
  const mode = frameMode(win);
  if (mode !== 'view' && mode !== 'edit') return;
  const doc = win.document;
  const root = doc.documentElement;
  root.dataset.embedMode = mode;
  if (mode !== 'edit' || win.location.hash || root.hasAttribute('data-embed-editor')) return;
  try {
    Object.defineProperty(win, 'sessionStorage', { configurable: true, value: frameStorage(win.sessionStorage) });
  } catch {
    // The browser can deny tab storage in a private or sandboxed frame.
  }

  let inside = false;
  let pending = 0;
  const refresh = (): void => {
    const focused = doc.hasFocus();
    root.dataset.embedEditor = inside || focused ? '' : 'away';
    win.clearTimeout(pending);
    // When a child frame has focus we may miss its blur.
    if (focused && doc.activeElement?.localName === 'iframe') pending = win.setTimeout(refresh, 300);
  };
  const afterFocus = (): void => {
    win.clearTimeout(pending);
    pending = win.setTimeout(refresh);
  };
  win.addEventListener('focus', afterFocus);
  win.addEventListener('blur', afterFocus);
  root.addEventListener('pointerenter', (event) => { inside = event.pointerType !== 'touch'; refresh(); });
  root.addEventListener('pointerleave', () => { inside = false; refresh(); });
  refresh();
}
