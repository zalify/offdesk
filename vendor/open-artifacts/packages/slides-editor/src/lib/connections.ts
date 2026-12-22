import {
  SLIDE_HEIGHT, SLIDE_WIDTH, isLocked, isPinned, nodeAt, pathKey, pinnedRectOf, rotationOf, round2, samePath, slideElementIds, updateNodeAt, walkNodes,
  type ConnectorNode, type NodePath, type Rect, type Slide, type SlideNode,
} from '@openartifactsai/slides-core';
import { attachEnd } from '../components/stage/links.ts';
import { drawnConnector } from '../render/anchors.ts';
import { rotate } from '../components/stage/geometry.ts';
import { resolveCoord, type Point } from '../render/geometry.ts';

/** Express a point on a box edge in local percentages, allowing one pixel of layout rounding. */
export function edgePosition(box: Rect, degrees: number, point: Point): Point | null {
  if (box.w < 1 || box.h < 1 || !point.every(Number.isFinite)) return null;
  const { x, y } = rotate({ x: point[0] - box.x - box.w / 2, y: point[1] - box.y - box.h / 2 }, -degrees);
  const axis = (distance: number, length: number): number => {
    if (Math.abs(distance) <= 1) return 0;
    if (Math.abs(distance - length) <= 1) return 100;
    return round2(100 * distance / length);
  };
  const u = axis(x + box.w / 2, box.w);
  const v = axis(y + box.h / 2, box.h);
  if (u < 0 || u > 100 || v < 0 || v > 100) return null;
  return u === 0 || u === 100 || v === 0 || v === 100 ? [u, v] : null;
}

export function visibleEdge(slide: Slide, path: NodePath, node: ConnectorNode): ConnectorNode {
  if (typeof document === 'undefined' || !(node.startTarget || node.endTarget)) return node;
  const root = document.querySelector('[data-open-artifacts-stage] [data-open-artifacts-slide]');
  if (root?.getAttribute('data-open-artifacts-slide') !== slide.id) return node;
  return drawnConnector(root.querySelector(`[data-open-artifacts-path="${pathKey(path)}"]`), node);
}

interface MovedBox {
  path: NodePath;
  old: Rect;
  angle: number;
}

/** Complete one edit while both versions of the slide are available. */
export function reconcileConnections(before: Slide, after: Slide): Slide {
  const edges = new Map<ConnectorNode, NodePath>();
  walkNodes(before, (node, path) => {
    if (node.kind === 'connector' && node.points) edges.set(node, path);
  });
  if (!edges.size) return after;

  const removed = slideElementIds(before);
  const kept = new Set<SlideNode>();
  walkNodes(after, (node) => {
    if (node.id) removed.delete(node.id);
    kept.add(node);
  });
  const boxes: MovedBox[] = [];
  walkNodes(before, (node, path) => {
    if (kept.has(node) || node.kind === 'connector' || node.kind === 'rule' || !isPinned(node)) return;
    const now = nodeAt(after, path);
    if (now?.kind !== node.kind || now.id !== node.id || !isPinned(now) || (now.kind === 'shape' && now.shape === 'line')) return;
    const old = pinnedRectOf(node);
    const next = pinnedRectOf(now);
    if (old && next && (rotationOf(node) !== rotationOf(now) || Math.max(
      Math.abs(next.x - old.x), Math.abs(next.y - old.y), Math.abs(next.w - old.w), Math.abs(next.h - old.h),
    ) > 0.25)) boxes.push({ path, old, angle: rotationOf(node) });
  });

  let result = after;
  if (!boxes.length && !removed.size) return result;
  walkNodes(after, (node, path) => {
    if (node.kind !== 'connector' || !node.points) return;
    const previousPath = edges.get(node);
    if (!previousPath) return;
    const edge = { ...node };
    const parent = previousPath.slice(0, -1);
    const host = nodeAt(before, parent);
    const w = host ? pinnedRectOf(host)?.w : SLIDE_WIDTH;
    const h = host ? pinnedRectOf(host)?.h : SLIDE_HEIGHT;
    const { x1, x2, y1, y2 } = node.points;
    const a: Point = [resolveCoord(x1, w ?? NaN), resolveCoord(y1, h ?? NaN)];
    const b: Point = [resolveCoord(x2, w ?? NaN), resolveCoord(y2, h ?? NaN)];
    let changed = false;
    for (const end of [0, 1] as const) {
      const field = end ? 'endTarget' : 'startTarget';
      const target = node[field];
      if (target) {
        if (removed.has(target.id)) {
          // Freeze the last drawn position, leaving the other end's units alone.
          const drawn = visibleEdge(before, previousPath, node).points!;
          edge.points = { ...edge.points!, ...(end ? { x2: drawn.x2, y2: drawn.y2 } : { x1: drawn.x1, y1: drawn.y1 }) };
          delete edge[field];
          changed = true;
        }
        continue;
      }
      if (isLocked(before, previousPath)) continue;
      // For a line originally placed by coordinates, moving an adjacent box
      // establishes the link. Moving the line itself never triggers this.
      const matches = boxes.flatMap(({ path: boxPath, old, angle }) => {
        if (!samePath(boxPath.slice(0, -1), parent)) return [];
        const position = edgePosition(old, angle, end ? b : a);
        if (!position || edgePosition(old, angle, end ? a : b)) return [];
        return [{ path: boxPath, position, area: old.w * old.h }];
      });
      const match = matches.sort((l, r) => l.area - r.area)[0];
      if (match) {
        result = attachEnd(result, edge, end, match);
        changed = true;
      }
    }
    if (changed) result = updateNodeAt(result, path, () => edge);
  });
  return result;
}
