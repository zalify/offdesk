/**
 * Connector coordinates belong to the connector's parent. Target locations
 * belong to their own boxes, possibly on a different branch of the layout.
 * Map through viewport coordinates to account for zoom and nested rotations.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';
import { round2, type ConnectorNode, type ConnectorTarget } from '@openartifactsai/slides-core';
import { resolveCoord, type Point } from './geometry.ts';

export const SIDE_CENTERS: readonly Point[] = [[0, 50], [100, 50], [50, 0], [50, 100]];

/** Maps a percentage pair in an element to a screen point. */
export function screenProjector(el: Element): (position: Point) => Point {
  const r = el.getBoundingClientRect();
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  // Start at the drawn center. Only the linear parts of the parent transforms matter.
  let axes = new DOMMatrix();
  for (let p: Element | null = el; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (style.transform && style.transform !== 'none') axes.preMultiplySelf(new DOMMatrix(style.transform));
    if (style.rotate && style.rotate !== 'none') axes.preMultiplySelf(new DOMMatrix().rotate(parseFloat(style.rotate)));
  }
  const { a, b, c, d } = axes;
  if (Math.abs(b) + Math.abs(c) < 1e-7) {
    return ([u, v]) => [cx + Math.sign(a) * r.width * (u / 100 - 0.5), cy + Math.sign(d) * r.height * (v / 100 - 0.5)];
  }
  const w = el instanceof HTMLElement ? el.offsetWidth : el.clientWidth;
  const h = el instanceof HTMLElement ? el.offsetHeight : el.clientHeight;
  return ([u, v]) => {
    const x = (u / 100 - 0.5) * w;
    const y = (v / 100 - 0.5) * h;
    return [cx + x * a + y * c, cy + x * b + y * d];
  };
}

/** Automatic sides choose the shortest route between the two sets of ports. */
export function nearestPorts(starts: readonly Point[], ends: readonly Point[]): [Point, Point] {
  let shortest = Infinity;
  let result: [Point, Point] = [starts[0]!, ends[0]!];
  for (const a of starts) for (const b of ends) {
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (dist < shortest - 0.5) {
      shortest = dist;
      result = [a, b];
    }
  }
  return result;
}

function rootFor(el: Element): Element | null {
  return el.closest('[data-open-artifacts-slide]');
}

/** Compute the painted coordinates without changing the document or its percentage fallbacks. */
export function drawnConnector(svg: Element | null, node: ConnectorNode): ConnectorNode {
  const coords = node.points;
  if (!coords || (!node.startTarget && !node.endTarget) || !svg || !(svg instanceof SVGSVGElement)) return node;
  const root = rootFor(svg);
  const ctm = svg.getScreenCTM();
  if (!root || !ctm || !svg.clientWidth || !svg.clientHeight || !svg.viewBox.baseVal.width) return node;
  if (Math.abs(ctm.a * ctm.d - ctm.b * ctm.c) < 1e-12) return node;
  const inverse = ctm.inverse();
  if (![inverse.a, inverse.b, inverse.c, inverse.d].every(Number.isFinite)) return node;
  const ports = (target: ConnectorTarget | undefined, fallback: Point): Point[] => {
    if (!target) return [fallback];
    const el = root.querySelector(`[data-slide-anchor="${CSS.escape(target.id)}"]`);
    if (!el || !el.getClientRects().length) return [fallback];
    const project = screenProjector(el);
    return (target.position ? [target.position] : SIDE_CENTERS).map((port) => {
      const [x, y] = project(port);
      // A browser may still return an SVGMatrix here.
      const p = new DOMPoint(x, y).matrixTransform(inverse);
      return [p.x, p.y];
    });
  };
  const [a, b] = nearestPorts(
    ports(node.startTarget, [resolveCoord(coords.x1, svg.clientWidth), resolveCoord(coords.y1, svg.clientHeight)]),
    ports(node.endTarget, [resolveCoord(coords.x2, svg.clientWidth), resolveCoord(coords.y2, svg.clientHeight)]),
  );
  const px = (value: number) => ({ value: round2(value), unit: 'px' as const });
  return { ...node, points: { x1: px(a[0]), y1: px(a[1]), x2: px(b[0]), y2: px(b[1]) } };
}

// A flow sibling can shift a target without resizing the target. Observe one
// slide at a time and share its geometry invalidations across linked lines.
const watches = new WeakMap<Element, SlideLayout>();

class SlideLayout {
  private readonly subscribers = new Set<() => void>();
  private readonly sizes = new ResizeObserver(() => this.publish());
  private readonly mutations = new MutationObserver(changes => {
    let dirty = false;
    for (const change of changes) {
      const target = change.target instanceof Element ? change.target : change.target.parentElement;
      if (target?.closest('.open-artifacts-connector') && change.type !== 'attributes') continue;
      dirty = true;
      // Track just the inserted and removed subtrees. Subscribing the entire
      // slide again would fire a size change for each unaffected sibling.
      change.removedNodes.forEach(node => this.track(node, false));
      change.addedNodes.forEach(node => this.track(node, true));
    }
    if (dirty) this.publish();
  });

  private readonly root: Element;

  constructor(root: Element) {
    this.root = root;
    this.track(root, true);
    this.mutations.observe(root, {
      subtree: true, childList: true, characterData: true,
      attributeFilter: ['style', 'data-slide-anchor', 'viewBox'],
    });
  }

  private track(node: Node, active: boolean): void {
    if (!(node instanceof Element)) return;
    const selector = '[data-open-artifacts-path]';
    const observe = (element: Element): void => {
      if (active) this.sizes.observe(element);
      else this.sizes.unobserve(element);
    };
    if (node.matches(selector)) observe(node);
    node.querySelectorAll(selector).forEach(observe);
  }

  private publish(): void {
    for (const update of this.subscribers) update();
  }

  subscribe(update: () => void): () => void {
    this.subscribers.add(update);
    return () => {
      if (!this.subscribers.delete(update) || this.subscribers.size) return;
      this.mutations.disconnect();
      this.sizes.disconnect();
      watches.delete(this.root);
    };
  }
}

function watch(root: Element, refresh: () => void): () => void {
  const layout = watches.get(root) ?? new SlideLayout(root);
  watches.set(root, layout);
  return layout.subscribe(refresh);
}

export function useDrawnConnector(ref: RefObject<SVGSVGElement | null>, node: ConnectorNode, w: number, h: number): ConnectorNode {
  const [painted, setPainted] = useState<{ original: ConnectorNode; drawn: ConnectorNode }>();
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg || !node.points || !(node.startTarget || node.endTarget)) return;
    const root = rootFor(svg);
    if (!root || !w || !h) return;
    const refresh = (): void => {
      const drawn = drawnConnector(svg, node);
      setPainted((last) => last?.original === node && JSON.stringify(last.drawn.points) === JSON.stringify(drawn.points) ? last : { original: node, drawn });
    };
    refresh();
    return watch(root, refresh);
  }, [ref, node, w, h]);
  return painted?.original === node ? painted.drawn : node;
}
