import type { DashboardFile } from '@openartifactsai/data-core';
import type { PageSourceState } from './source-state.ts';

/** A reload may reuse measurements, never data or markup, from this document at this width. */
export interface PageSize {
  key: string;
  total: number;
  boxes: [number, number][];
}

export function readSize(text: string | null, key: string): PageSize | null {
  if (!text) return null;
  try {
    const size: Partial<PageSize> | null = JSON.parse(text);
    if (size?.key !== key || !Number.isFinite(size.total) || !size.total || size.total < 0) return null;
    if (!Array.isArray(size.boxes) || size.boxes.length > 400) return null;
    const boxes = size.boxes.filter((pair) => Array.isArray(pair) && Number.isInteger(pair[0]) && pair[0] >= 0 && pair[0] < 400 &&
      Number.isFinite(pair[1]) && pair[1] > 0 && pair[1] <= size.total! + 24);
    return { key, total: size.total, boxes };
  } catch {
    return null;
  }
}

export interface LoadingSpace {
  before(): void;
  after(): void;
  dispose(): void;
}

export function measureLoadingSpace(
  root: HTMLElement,
  files: readonly DashboardFile[],
  loading: () => (PageSourceState | undefined)[],
  scrollParent: Element | null,
): LoadingSpace | undefined {
  if (!loading().includes('loading') || !root.isConnected) return;
  const storage = 'data.pageSize:' + location.pathname;
  const elements: { node: HTMLElement; height: number; descendants: number }[] = [];
  const height = (el: HTMLElement): number => Number.parseFloat(getComputedStyle(el).height);
  const count = (el: HTMLElement): number => el.getElementsByTagName('*').length;
  for (const node of root.getElementsByTagName('*')) {
    if (!(node instanceof HTMLElement)) continue;
    elements.push({ node, height: height(node), descendants: count(node) });
    if (elements.length === 400) break;
  }
  const identify = (): string => JSON.stringify([root.clientWidth, location.hash, elements.length, files.map((file) => file.text.length)]);
  const key = identify();
  let saved: PageSize | null = null;
  try {
    saved = readSize(localStorage.getItem(storage), key);
  } catch {
    // Storage is optional in embedded or private views.
  }
  const events = new AbortController();
  let used = false;
  const interact = (): void => { used = true; };
  for (const event of ['keydown', 'pointerdown']) root.addEventListener(event, interact, { signal: events.signal, capture: true });

  // A temporary animation takes no place in the style attribute the editor saves.
  const hints: Animation[] = [];
  function release(): void {
    for (const item of hints.splice(0)) item.cancel();
  }
  function restore(): void {
    if (!saved || hints.length) return;
    for (const [index, minimum] of saved.boxes) {
      const target = elements[index]?.node;
      if (target?.isConnected && target.animate) hints.push(target.animate([{ minHeight: minimum + 'px' }], { fill: 'forwards' }));
    }
    if (height(root) > saved.total + 24) {
      release();
      saved = null;
    }
  }
  function dispose(): void {
    events.abort();
    release();
  }

  restore();
  return {
    dispose,
    before() {
      if (!scrollParent?.scrollTop || used || identify() !== key) release();
    },
    after() {
      if (events.signal.aborted) return;
      const states = loading();
      if (states.includes('loading')) {
        if (!used && key === identify()) restore();
        return;
      }
      events.abort();
      if (hints.length) requestAnimationFrame(release);
      try {
        if (states.includes('error')) return localStorage.removeItem(storage);
        if (used || hints.length || key !== identify()) return;
        const boxes: PageSize['boxes'] = [];
        elements.forEach(({ node, height: before, descendants }, index) => {
          if (!node.isConnected || count(node) <= descendants) return;
          const current = height(node);
          if (current > before) boxes.push([index, current]);
        });
        const total = height(root);
        if (Number.isFinite(total)) localStorage.setItem(storage, JSON.stringify({ key, total, boxes }));
      } catch {
        // Loading must succeed even when a storage quota is full.
      }
    },
  };
}
