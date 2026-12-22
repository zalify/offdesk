/** Keyboard navigation between the visible parts of the design system. */
import { focusAnnotateToolbar } from '@openartifactsai/editor-kit';
import { flushSync } from 'react-dom';
import { isComposingKey, isTabbable, tabbableElements } from '@openartifactsai/ui';
import { useView } from '../state/view.ts';

const panel = '[role="menu"], [role="listbox"], [role="dialog"]:not([data-link-card])';
const area = '[data-system-tools], nav, main, aside, [data-annotate-toolbar], [data-system-notice], [data-toast-viewport]';
const field = '[data-link-card] input, [data-link-field] input';

function sendKey(node: Element, key: 'Escape' | 'Enter'): void {
  flushSync(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
  });
}

function shown(element: HTMLElement): boolean {
  return !element.closest('[hidden], [inert], [data-ending-style]') && element.getClientRects().length > 0;
}

function popup(): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>(panel)).filter(shown).at(-1);
}

/** Remembered controls live only for this page, not across document reloads. */
export function installRegionKeys(): () => void {
  const remembered = new WeakMap<HTMLElement, HTMLElement>();
  const original = new WeakMap<HTMLInputElement, string>();
  let previous: HTMLElement | null = null;
  let frame = 0;

  function remember(event: FocusEvent): void {
    const node = event.target;
    if (!(node instanceof HTMLElement)) return;
    if (node instanceof HTMLInputElement) original.set(node, node.value);
    const root = node.closest<HTMLElement>(area);
    if (!root || node.closest('[data-link-card], [data-link-field], [data-base-ui-focus-guard]')) return;
    remembered.set(root, node);
    previous = root;
  }

  function stop(root: HTMLElement): HTMLElement | undefined {
    if (root.matches('main')) {
      const section = document.getElementById(`ds-page-${useView.getState().section}`);
      return section && shown(section) ? section : root;
    }
    const last = remembered.get(root);
    if (last && root.contains(last) && isTabbable(last) && shown(last)) return last;
    const selected = root.querySelector<HTMLElement>('[aria-current="page"]');
    if (selected && shown(selected)) return selected;
    return tabbableElements(root).find(shown);
  }

  function move(from: HTMLElement | null, step: number): void {
    const roots = Array.from(document.querySelectorAll<HTMLElement>(area)).filter(shown);
    const start = roots.indexOf(from ?? document.querySelector('main')!);
    for (let distance = 1; distance <= roots.length; distance++) {
      const root = roots[(start + distance * step + roots.length * 2) % roots.length]!;
      // The annotation toolbar (comment mode) keeps its controls in its own shadow root.
      if (root.matches('[data-annotate-toolbar]')) {
        if (focusAnnotateToolbar(root.parentElement ?? document)) break;
        continue;
      }
      const control = stop(root);
      if (!control) continue;
      control.focus({ preventScroll: root.matches('main') });
      if (document.activeElement === control) break;
    }
  }

  function step(event: KeyboardEvent): void {
    if (event.key !== 'F6' || event.metaKey || event.ctrlKey || event.defaultPrevented || isComposingKey(event)) return;
    event.preventDefault();
    if (event.repeat || document.querySelector('[aria-modal=true], [role=alertdialog], [data-modal-dialog]')) return;
    const active = document.activeElement;
    const from = active?.closest<HTMLElement>(area) ?? previous;
    if (active instanceof HTMLInputElement && active.matches(field) && active.value.trim() && active.value !== original.get(active)) {
      sendKey(active, 'Enter');
      if (active.isConnected && active === document.activeElement) return;
    }
    const direction = event.shiftKey ? -1 : 1;
    const top = popup();
    if (!top) return move(from, direction);
    if (active instanceof HTMLInputElement && active.form && top.contains(active) && active.value !== original.get(active)) {
      flushSync(() => active.form?.requestSubmit());
      if (active.isConnected && top.contains(document.activeElement)) return;
    }
    const dismissed = new Set<HTMLElement>();
    let layer = popup();
    while (layer && !dismissed.has(layer)) {
      dismissed.add(layer);
      const current = document.activeElement;
      sendKey(current && layer.contains(current) ? current : layer, 'Escape');
      layer = popup();
    }
    // The popup can return focus to its trigger during teardown.
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!popup()) move(from, direction);
    });
  }

  const observer = new MutationObserver(() => {
    if (previous?.matches('[data-system-notice]') && document.activeElement === document.body && !remembered.get(previous)?.isConnected) {
      const fallback = stop(previous) ?? document.querySelector<HTMLElement>('main');
      fallback?.focus({ preventScroll: true });
    }
  });
  function watchNotices(event: FocusEvent): void {
    observer.disconnect();
    const box = event.target instanceof HTMLElement && event.target.closest('[data-system-notice]');
    if (box) observer.observe(box, { childList: true, subtree: true });
  }
  function drag(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files') || document.querySelector('[aria-modal=true], [data-modal-dialog]')) return;
    const menu = popup();
    if (menu?.matches('[role=menu], [role=listbox]')) sendKey(menu, 'Escape');
  }
  document.addEventListener('focusin', watchNotices);
  document.addEventListener('dragenter', drag);
  document.addEventListener('focusin', remember);
  window.addEventListener('keydown', step);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    document.removeEventListener('focusin', watchNotices);
    document.removeEventListener('dragenter', drag);
    document.removeEventListener('focusin', remember);
    window.removeEventListener('keydown', step);
  };
}
