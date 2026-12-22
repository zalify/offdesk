const tabPress = Symbol('tab activation');

export function opensPanel(event: Event): boolean {
  return tabPress in event;
}

export function panelsIn(root: Element): HTMLElement[] {
  const groups = new Map<Element, HTMLElement[]>();
  for (const section of root.querySelectorAll<HTMLElement>('[id]:is(section,[role=tabpanel])')) {
    const parent = section.parentElement;
    if (!parent) continue;
    const sections = groups.get(parent) ?? [];
    sections.push(section);
    groups.set(parent, sections);
  }
  for (const group of groups.values()) {
    if (group.length > 1 && group.filter(item => !item.hidden).length === 1) return group;
  }
  return [];
}

function tabKey(id: string): string {
  const parts = id.replace(/^#/, '').split(/[-_]/);
  const word = /^(tab|page|template|panel|tpl)$/;
  if (parts.length > 1 && word.test(parts[0]!)) parts.shift();
  if (parts.length > 1 && word.test(parts.at(-1)!)) parts.pop();
  return parts.join('-');
}

/** Prefer an explicit tab relationship. For ordinary buttons, require a control for every sibling panel. */
export function controllingTab(root: HTMLElement, panel: Element): HTMLElement | undefined {
  const tab = Array.from(root.querySelectorAll<HTMLElement>('[aria-controls]')).find(control =>
    control.getAttribute('aria-controls')?.split(/\s+/).includes(panel.id) && control.closest('[role="tablist"], [role="tab"]'));
  if (tab) return tab;
  const panels = panelsIn(root);
  if (!panels.some(item => item === panel)) return;
  const keys = new Set(panels.map(item => tabKey(item.id)));
  if (keys.size !== panels.length) return;
  const buttons = [...root.querySelectorAll<HTMLElement>('button, a[href^="#"]')].filter(button => !panels.some(item => item.contains(button)));
  for (const attribute of ['href', 'aria-controls', 'data-page', 'data-tab', 'data-target', 'data-view']) {
    const sets = new Map<Element, Map<string, HTMLElement>>();
    for (const button of buttons) {
      const value = button.getAttribute(attribute);
      const bar = (button.closest('li') ?? button).parentElement;
      if (!value || !bar) continue;
      const key = tabKey(value);
      if (!keys.has(key)) continue;
      const controls = sets.get(bar) ?? new Map<string, HTMLElement>();
      controls.set(key, button);
      sets.set(bar, controls);
      if (controls.size === keys.size) return controls.get(tabKey(panel.id));
    }
  }
}

export function openPanel(root: HTMLElement, panel: Element): void {
  const tab = controllingTab(root, panel);
  const href = tab?.getAttribute('href');
  const before = location.href;
  if (tab) {
    const click = Object.assign(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }), { [tabPress]: true });
    const preventJump = (event: MouseEvent) => { if (event === click) event.preventDefault(); };
    if (href) document.addEventListener('click', preventJump);
    try { tab.dispatchEvent(click); }
    finally { document.removeEventListener('click', preventJump); }
  }
  if (panel.getClientRects().length > 0) return;
  if (location.href === before) {
    const hash = href?.startsWith('#') ? href : '#' + encodeURIComponent(panel.id);
    try { history.replaceState(history.state, '', hash); }
    catch { return; }
  }
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: before, newURL: location.href }));
}

export function showPanelOf(target: Element): void {
  const root = target.closest<HTMLElement>('#dash-root');
  if (!root) return;
  const hidden = panelsIn(root).find(panel => panel.hidden && panel.contains(target));
  if (hidden) openPanel(root, hidden);
}

export function onViewInput(signal: AbortSignal, takeOver: (event: Event) => void): void {
  for (const name of ['wheel', 'pointerdown', 'mousedown', 'touchstart', 'touchmove', 'gesturestart', 'drop'])
    window.addEventListener(name, takeOver, { capture: true, passive: true, signal });
  window.addEventListener('click', event => {
    if (event.isTrusted && event.detail === 0) takeOver(event);
  }, { capture: true, signal });
  window.addEventListener('keydown', event => {
    if (!['Shift', 'Control', 'Meta', 'Alt', 'CapsLock', 'AltGraph'].includes(event.key) && !(event.repeat && event.key === 'Enter')) takeOver(event);
  }, { capture: true, signal });
}
