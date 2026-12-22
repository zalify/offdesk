import { draftTextHash } from '@openartifactsai/data-core';
import { getScrollContainer, getViewportBounds } from '../edit/pieces.ts';

export interface Marks<T> {
  phrases: Map<string, T>;
  readings: Map<string, T>;
  edges: Map<string, T>;
}

export function detectEdit<T>(old: Marks<T>, current: Marks<T>, eligible: (item: T) => boolean, size: (item: T) => number) {
  const added = (key: keyof Marks<T>) => Array.from(current[key], ([id, item]) => ({ id, item }))
    .filter(({ id, item }) => !old[key].has(id) && eligible(item)).map(pair => pair.item);
  const readings = added('readings');
  if (readings.length > current.readings.size / 2) return null;
  const phrases = added('phrases');
  const edges = added('edges');
  const rearranged = !phrases.length && edges.length > 0;
  const pool = rearranged ? edges : phrases.length ? phrases : readings;
  const scores = new Map<T, number>();
  for (const item of pool) scores.set(item, rearranged ? 1 + (scores.get(item) ?? 0) : size(item));
  const [best] = [...scores].sort((a, b) => b[1] - a[1]);
  return best ? { item: best[0], wait: rearranged && best[1] < 2 } : null;
}

const labelOf = (node: Element) => node.closest('[id]')?.id ?? '';
const ignore = 'script, style, template, [hidden], [aria-busy=true]';
const instructions = 'x y width height cx cy rx ry r x1 y1 x2 y2 d points transform opacity'.split(' ');

function chartKey(picture: Element): string {
  const lines: string[] = [];
  for (const shape of [picture, ...picture.querySelectorAll('*')]) {
    const paint = getComputedStyle(shape);
    lines.push(shape.localName, paint.fill, paint.stroke, ...instructions.map(field => shape.getAttribute(field) ?? ''));
  }
  return lines.join('|') + picture.textContent;
}

function appearance(element: Element, root: HTMLElement): string {
  const style = getComputedStyle(element);
  const parts = [labelOf(element), style.color, style.fontWeight, style.fontSize];
  for (let node: Element | null = element; node && root.contains(node); node = node.parentElement) {
    parts.push(getComputedStyle(node).backgroundColor);
  }
  return parts.join('/');
}

function snapshot(root: HTMLElement): Marks<Element> {
  const empty = (): Marks<Element> => ({ phrases: new Map(), readings: new Map(), edges: new Map() });
  const marks = empty();
  const blocks = new Map<Element, string>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node instanceof Element && node.matches(ignore) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  let nodes = 0;
  while (walker.nextNode()) {
    if (++nodes > 30_000 || blocks.size > 3000) return empty();
    const node = walker.currentNode;
    if (node instanceof Element) {
      if (node.localName === 'svg' && !node.parentElement?.closest('svg')) blocks.set(node, '');
      continue;
    }
    const parent = node.parentElement;
    if (!parent || parent.closest('svg')) continue;
    const text = node.textContent?.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const block = parent.closest('p,li,dd,dt,tr,figcaption,h1,h2,h3,h4,h5,h6') ?? parent;
    blocks.set(block, (blocks.get(block) ?? '') + text);
  }
  const remember = (group: Map<string, Element>, key: string, node: Element) => {
    if (!group.has(key)) group.set(key, node);
  };
  for (const [block, text] of blocks) {
    if (!block.getClientRects().length) continue;
    const precision = text || chartKey(block);
    const words = text ? text.replace(/[0-9]/g, '') : precision;
    const style = appearance(block, root);
    remember(marks.phrases, draftTextHash(words + style), block);
    remember(marks.readings, draftTextHash(precision + style), block);
  }
  for (const node of root.querySelectorAll('[id]:not(svg *)')) {
    if (marks.edges.size >= 600) break;
    if (!node.closest(ignore) && node.getClientRects().length) {
      marks.edges.set(JSON.stringify([node.id, 'after', node.previousElementSibling?.id]), node);
      marks.edges.set(JSON.stringify([node.id, 'before', node.nextElementSibling?.id]), node);
    }
  }
  return marks;
}

function area(item: Element): number {
  const rect = item.getBoundingClientRect();
  return item.matches(':hover') ? 0 : rect.width * rect.height;
}

function scrollToChange(root: HTMLElement, target: Element): (() => void) | undefined {
  const node = root.contains(target) ? target : target.id ? root.querySelector('#' + CSS.escape(target.id)) : null;
  if (!(node instanceof HTMLElement || node instanceof SVGElement) || !node.getClientRects().length) return;
  const bounds = getViewportBounds(getScrollContainer(root));
  const rect = node.getBoundingClientRect();
  const bottom = bounds.top + bounds.height - 160;
  const middle = (bottom + bounds.top) / 2;
  const large = rect.height > bottom - bounds.top;
  if (large ? rect.top < middle && rect.bottom > middle : rect.top >= bounds.top && rect.bottom <= bottom) return;
  const port = getScrollContainer(root) ?? document.documentElement;
  const start = port.scrollTop;
  const end = Math.max(0, Math.min(
    port.scrollHeight - port.clientHeight,
    start + rect.top - bounds.top - (large ? 56 : (bounds.height - rect.height) / 2),
  ));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    port.scrollTo({ top: end, behavior: 'instant' });
    return;
  }
  // The browser can apply one last smooth-scroll step after Escape. Own the frames so input always wins.
  const began = performance.now();
  const step = (time: number) => {
    const amount = Math.max(0, Math.min(1, (time - began) / 340));
    port.scrollTo({ top: end + (start - end) * (1 - amount) ** 3, behavior: 'instant' });
    if (amount < 1) frame = requestAnimationFrame(step);
  };
  let frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}

/** Observe a drawing only between a stored edit and its first quiet frame. */
export function trackEdits(root: HTMLElement, showing: () => boolean) {
  let baseline = snapshot(root);
  let busy = new Set<string>();
  let quiet = 0;
  let deadline = 0;
  let delayed = 0;
  let continueDrawing = false;
  let started = 0;
  let last = -Infinity;
  let stopMoving: (() => void) | undefined;
  const changes = new MutationObserver(schedule);

  function schedule(): void {
    window.clearTimeout(quiet);
    quiet = window.setTimeout(measure, 300);
  }

  function cancel(): void {
    changes.disconnect();
    window.clearTimeout(quiet);
    window.clearTimeout(deadline);
  }

  function measure(): void {
    cancel();
    const live = snapshot(root);
    const change = detectEdit(baseline, live, element => !busy.has(labelOf(element)), area);
    baseline = live;
    if (!change || showing() || (change.wait && performance.now() - last < 5000)) return;
    window.clearTimeout(delayed);
    const visit = () => {
      if (showing()) return;
      stopMoving?.();
      stopMoving = scrollToChange(root, change.item);
      last = performance.now();
    };
    if (change.wait) delayed = window.setTimeout(visit, 5000);
    else visit();
  }

  return {
    changed(settled: boolean) {
      cancel();
      if (!continueDrawing) {
        busy = new Set(Array.from(root.querySelectorAll('[aria-busy=true]'), labelOf));
        started = performance.now();
      }
      continueDrawing = !settled;
      changes.observe(root, { childList: true, characterData: true, attributes: true, subtree: true });
      schedule();
      deadline = window.setTimeout(measure, Math.max(300, 2000 - (performance.now() - started)));
    },
    dispose() {
      stopMoving?.();
      cancel();
      window.clearTimeout(delayed);
    },
  };
}
