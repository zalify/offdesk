import { getToolbarKeyTarget } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui';

/** Forms get their usual Tab sequence. Popup sentinels are managed by their own focus scope. */
const skip = 'form, [inert], [hidden], [aria-hidden="true"], [data-focus-guard], [data-base-ui-focus-guard], [data-floating-ui-focus-guard]';

function visible(button: HTMLButtonElement): boolean {
  return !button.disabled && !button.closest(skip) && button.getClientRects().length !== 0 && getComputedStyle(button).visibility === 'visible';
}

/** A toolbar has one Tab stop, even after a tool changes, disappears or opens its menu. */
export function toolKeys(bar: HTMLDivElement | null): (() => void) | undefined {
  if (!bar) return;
  const controller = new AbortController();
  const { signal } = controller;
  let last: HTMLButtonElement | undefined;
  let position = 0;
  let engaged = false;

  const buttons = (): HTMLButtonElement[] => [...bar.querySelectorAll('button')].filter((item) =>
    item.closest('[role="toolbar"]') === bar && !item.closest('form, [data-focus-guard], [data-base-ui-focus-guard], [data-floating-ui-focus-guard]'),
  );
  const refresh = (): HTMLButtonElement[] => {
    const all = buttons();
    const shown = all.filter(visible);
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && shown.includes(active)) last = active;
    if (shown.length && (!last || !shown.includes(last))) {
      const wasFocused = engaged && last && (active === last || (!last.isConnected && active === document.body));
      last = shown[Math.min(position, shown.length - 1)];
      if (wasFocused) last?.focus({ preventScroll: true });
    }
    if (last && shown.length) position = shown.indexOf(last);
    for (const item of all) {
      const desired = item === last ? 0 : -1;
      if (item.tabIndex !== desired) item.tabIndex = desired;
    }
    return shown;
  };
  bar.addEventListener('focusin', (e) => {
    engaged = e.target instanceof HTMLButtonElement && !e.target.closest(skip);
    refresh();
  }, { signal });
  bar.addEventListener('focusout', () => {
    if (last?.isConnected && visible(last)) engaged = false;
  }, { signal });
  bar.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isComposingKey(e)) return;
    if (!(e.target instanceof HTMLButtonElement) || e.target.getAttribute('aria-expanded') === 'true') return;
    const options = refresh();
    let arrow = e.key;
    if (getComputedStyle(bar).direction === 'rtl') {
      if (e.key === 'ArrowLeft') arrow = 'ArrowRight';
      if (e.key === 'ArrowRight') arrow = 'ArrowLeft';
    }
    const next = getToolbarKeyTarget(arrow, options.indexOf(e.target), options.length);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    const button = options[next]!;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, { signal });
  const watch = new MutationObserver(refresh);
  watch.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'disabled', 'hidden', 'aria-hidden', 'inert'] });
  const size = new ResizeObserver(refresh);
  size.observe(bar);
  refresh();
  return () => {
    controller.abort();
    size.disconnect();
    watch.disconnect();
  };
}
