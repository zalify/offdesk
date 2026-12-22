import { isDashboardAnchor } from '@openartifactsai/protocol';
import { parseParameters } from '@openartifactsai/data-core';
import type { DataEngine } from '../data/engine.ts';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { getShownInputs, getShownContent } from '../state/shown.ts';
import { maybeSession } from '../services/session.ts';
import { onShellCommand } from '../services/shell.ts';
import { controllingTab, openPanel, onViewInput } from './tabs.ts';
import { isInlineView } from '../platform/inline-view.ts';

export function pageFragment(value: string): string | null {
  const hash = value.startsWith('#') ? value : '#' + value;
  return isDashboardAnchor(hash) ? hash : null;
}

export function dashboardLink(address: string, id: string): string | null {
  const fragment = pageFragment(id);
  if (!fragment) return null;
  const url = new URL(address);
  return url.origin + url.pathname + fragment;
}

const initial = typeof location === 'undefined' ? null : pageFragment(location.hash);
const storageKey = (): string => 'dashboard.navigation:' + location.pathname;

function remembered(): string[] {
  try {
    return (sessionStorage.getItem(storageKey()) ?? '').split('|');
  } catch {
    return [];
  }
}

function remember(hash: string, source: 'page' | 'link'): void {
  if (isInlineView()) return;
  const values = remembered();
  values[source === 'page' ? 0 : 1] = hash;
  try {
    sessionStorage.setItem(storageKey(), values.join('|'));
  } catch {
    // Links also work when the browser has disabled tab storage.
  }
}

export function reportPlace(fragment: string): void {
  if (isInlineView()) return;
  const hash = fragment ? pageFragment(fragment) : '';
  if (hash === null) return;
  remember(hash, 'page');
  maybeSession()?.shell?.currentAnchor?.(hash);
}

function invisiblePanel(root: HTMLElement, target: Element): Element | null {
  let panel: Element | null = null;
  for (let item: Element | null = target; item && item !== root; item = item.parentElement) {
    if (item.id && (item.getClientRects().length === 0 || getComputedStyle(item).visibility === 'hidden')) panel = item;
  }
  return panel;
}

function selectTab(hash: string): void {
  const oldURL = location.href;
  try {
    history.replaceState(history.state, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }));
  } catch {
    // Some embedding contexts disable history. The tab control can still be activated.
  }
}

function frameCard(root: HTMLElement, card: HTMLElement): () => void {
  const chain = new Set<HTMLElement>();
  for (let node = card.parentElement; node && root.contains(node); node = node.parentElement) {
    chain.add(node);
    node.setAttribute('data-card-path', '');
  }
  card.setAttribute('data-card-focus', '');
  return () => {
    card.removeAttribute('data-card-focus');
    for (const parent of chain) parent.removeAttribute('data-card-path');
  };
}

interface Navigation {
  root: HTMLElement;
  engine: DataEngine;
  remount(): void;
}

/** A redraw can replace the focused control. A duplicate name or intervening focus change wins. */
function keepKeyboardFocus(root: HTMLElement): () => void {
  const current = document.activeElement;
  if (!(current instanceof HTMLElement) || !root.contains(current) || !current.matches(':focus-visible')) return () => {};
  const identity = (node: Element) => node.id || JSON.stringify([
    node.getAttribute('aria-label'), node.getAttribute('aria-labelledby'), node.getAttribute('name'),
    node.getAttribute('value'), node.getAttribute('data-draw'), node.matches('select') ? '' : node.textContent,
  ]);
  const key = identity(current);
  const find = () => [...root.getElementsByTagName(current.localName)].filter(node => identity(node) === key);
  if (find().length !== 1) return () => {};
  return () => {
    if (document.activeElement !== document.body || !document.hasFocus()) return;
    const [control, extra] = find();
    if (control instanceof HTMLElement && !extra) control.focus({ preventScroll: true });
  };
}

export function watchAnchor({ root, engine, remount }: Navigation): () => void {
  const framed = isInlineView();
  const events = new AbortController();
  let release: (() => void) | undefined;
  let timer = 0;
  let returnFocus = 0;
  let addressing = false;
  let lastCard: HTMLElement | undefined;
  let following = false;
  function stop(): void {
    root.removeAttribute('data-card-opening');
    window.clearTimeout(timer);
    following = false;
  }
  function reload(): void {
    const restore = keepKeyboardFocus(root);
    remount();
    cancelAnimationFrame(returnFocus);
    returnFocus = requestAnimationFrame(restore);
  }
  function find(id: string): HTMLElement | null {
    if (!id || id.length > 256) return null;
    return root.querySelector<HTMLElement>('#' + CSS.escape(id));
  }
  function visitTargets(ids: string[], container?: string): void {
    const attempts = new Map<string, number>();
    let deadline = performance.now() + 10_000;
    let located = false;
    let lastPosition: number | undefined;
    function open(id: string, panel?: Element): void {
      const stage = attempts.get(id) ?? 0;
      attempts.set(id, stage + 1);
      if (stage === 0) {
        addressing = true;
        try { selectTab('#' + encodeURIComponent(id)); }
        finally { addressing = false; }
      } else if (stage === 1 && panel) openPanel(root, panel);
      else if (stage === 2) reload();
    }
    function visit(): void {
      if (events.signal.aborted || !root.isConnected || performance.now() >= deadline) return stop();
      const enclosing = container ? find(container) : null;
      const candidates = ids.map(find).filter((el): el is HTMLElement => el !== null);
      if (!ids.length && enclosing) candidates.push(enclosing);
      const target = candidates.find(el => !invisiblePanel(root, el));
      if (!target) {
        const panel = enclosing && invisiblePanel(root, enclosing) || (candidates[0] && invisiblePanel(root, candidates[0]));
        if (framed && candidates[0]?.hasAttribute('data-embeddable')) root.setAttribute('data-card-opening', '');
        if (panel) open(panel.id, panel);
        else if (container && !enclosing) open(container);
      } else if (framed) {
        stop();
        if (target.hasAttribute('data-embeddable') && target !== lastCard) {
          release?.();
          release = frameCard(root, target);
          lastCard = target;
        }
        return;
      } else {
        if (!following && !target.hasAttribute('data-embeddable') &&
          (target.matches('[role="tabpanel"]') || controllingTab(root, target))) return stop();
        if (!located) deadline = performance.now() + 2000;
        const box = target.getBoundingClientRect();
        if (lastPosition === undefined || Math.abs(lastPosition - box.top) > 2) {
          const center = target !== enclosing && box.height < window.innerHeight * 0.8;
          target.scrollIntoView({ block: center ? 'center' : 'start', inline: 'nearest', behavior: 'instant' });
          lastPosition = target.getBoundingClientRect().top;
        }
        located = true;
      }
      timer = window.setTimeout(visit, 100);
    }
    visit();
  }
  function go(hash: string): void {
    if (addressing) return;
    const fragment = pageFragment(hash);
    if (!fragment) return;
    stop();
    remember(fragment, 'link');
    visitTargets([fragment.slice(1)]);
  }
  const { signal } = events;
  if (!framed) {
    const interrupt = () => { stop(); cancelAnimationFrame(returnFocus); };
    onViewInput(signal, interrupt);
    window.addEventListener('hashchange', () => go(location.hash), { signal });
  }
  const commands = framed ? null : onShellCommand(command => {
    if (command.cmd === 'goto_anchor') go(command.hash);
  });
  const requests = framed ? null : useAgentActivity.subscribe(({ place }, previous) => {
    if (place?.n === previous.place?.n) return;
    if (following || place) stop();
    if (!place || getShownInputs().editing || getShownContent().mode !== 'live') return;
    if (place.filters) {
      const picks = parseParameters(place.filters);
      if (Object.keys(picks).length || !Object.keys(place.filters).length) {
        engine.resetParams();
        reload();
        engine.showFilters(picks);
      }
    }
    if (place.at?.length || place.in) {
      following = true;
      visitTargets(place.at ?? [], place.in);
    }
  });
  if (initial && (framed || !remembered().includes(initial))) go(initial);
  return () => {
    stop();
    cancelAnimationFrame(returnFocus);
    events.abort();
    commands?.();
    requests?.();
    release?.();
  };
}
