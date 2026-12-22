/** Connection gestures work in slide coordinates, independent of editor zoom. */
import {
  isAncestorPath, isPinned, mintedId, nodeAt, pinNode, pxValue, round2, samePath,
  slideElementIds, updateNodeAt, walkNodes, type ConnectorBend, type ConnectorNode, type ConnectorTarget,
  type NodePath, type Slide, type SlideNode,
} from '@openartifactsai/slides-core';
import { SIDE_CENTERS, drawnConnector, screenProjector } from '../../render/anchors.ts';
import { connectorGeometry, parseStroke, type Point } from '../../render/geometry.ts';
import { elementOf, hostRect, measure, withConnectorEnds } from './geometry.ts';
import type { StageContext } from './gestures.ts';

interface Port {
  path: NodePath;
  position: Point;
  x: number;
  y: number;
}

function mapper(ctx: StageContext): (p: Point) => Point {
  const origin = ctx.root.getBoundingClientRect();
  return ([x, y]) => [(x - origin.x) / ctx.scale, (y - origin.y) / ctx.scale];
}

/** Read geometry once per drag, before any drafts or guides can move the targets. */
export function snapPorts(ctx: StageContext, slide: Slide, edge?: NodePath): Port[] {
  const result: Port[] = [];
  const convert = mapper(ctx);
  walkNodes(slide, (node, path) => {
    if (node.kind === 'connector' || node.kind === 'rule' || (node.kind === 'shape' && node.shape === 'line')) return;
    if (edge && (samePath(edge, path) || isAncestorPath(path, edge))) return;
    const el = elementOf(ctx.root, path);
    if (!el?.getClientRects().length) return;
    const project = screenProjector(el);
    for (const position of SIDE_CENTERS) {
      const [x, y] = convert(project(position));
      result.push({ path, position, x, y });
    }
  });
  return result;
}

export function nearestPort(ports: readonly Port[], point: { x: number; y: number }, radius: number): Port | null {
  if (radius < 0) return null;
  let best = radius * radius;
  // For an exact tie the topmost (last painted) port should win.
  return ports.reduce<Port | null>((winner, port) => {
    const distance = (port.x - point.x) ** 2 + (port.y - point.y) ** 2;
    if (!(distance <= best)) return winner;
    best = distance;
    return port;
  }, null);
}

/** Mint an id only for a real attachment, in the same undo step as moving the end. */
export function attachEnd(slide: Slide, node: ConnectorNode, end: 0 | 1, port: Pick<Port, 'path' | 'position'> | null): Slide {
  const key = end ? 'endTarget' : 'startTarget';
  delete node[key];
  if (!port) return slide;
  const target = nodeAt(slide, port.path);
  if (!target) return slide;
  let id = target.id;
  if (!id) {
    const taken = slideElementIds(slide);
    let n = 1;
    do id = mintedId(slide.id, n++); while (taken.has(id));
    slide = updateNodeAt(slide, port.path, (old) => ({ ...old, id }));
  }
  node[key] = { id, position: port.position } satisfies ConnectorTarget;
  return slide;
}

interface Run {
  node: ConnectorNode;
  a: Point;
  b: Point;
}

/** A line turns into an arrowless connector the first time it is bent. */
export function lineRun(ctx: StageContext, slide: Slide, path: NodePath): Run | null {
  const original = nodeAt(slide, path);
  const el = elementOf(ctx.root, path);
  if (!original || !el) return null;
  if (original.kind === 'connector') {
    const drawn = drawnConnector(el, original);
    const box = measure(ctx.root, el, ctx.scale);
    const { points } = connectorGeometry(drawn, box.w, box.h);
    const inSlide = ([x, y]: Point): Point => [box.x + x, box.y + y];
    return { a: inSlide(points[0]!), b: inSlide(points.at(-1)!), node: original };
  }
  if (original.kind !== 'shape' || original.shape !== 'line' || !isPinned(original)) return null;
  const convert = mapper(ctx);
  const project = screenProjector(el);
  const a = convert(project([0, 50]));
  const b = convert(project([100, 50]));
  const host = hostRect(ctx.root, slide, path, ctx.scale);
  const relative = ([x, y]: Point) => ({ x: x - host.x, y: y - host.y });
  const stroke = parseStroke(original.style.border);
  const { shape: _, style, ...common } = original;
  const edge: ConnectorNode = {
    ...common, kind: 'connector', headStart: 'none', headEnd: 'none', route: 'straight', wasLine: true,
    style: { color: stroke?.color ?? style.background ?? '#000000', 'border-style': stroke?.line ?? 'solid', 'border-width': pxValue(stroke?.width ?? 2) },
  };
  if (style.opacity) edge.style.opacity = style.opacity;
  return { a, b, node: withConnectorEnds(edge, relative(a), relative(b)) };
}

export function setCurve(node: ConnectorNode, bend?: ConnectorBend): SlideNode {
  if (bend) return { ...node, bend };
  const { bend: previous, ...straight } = node;
  const { points, wasLine, route, headStart, headEnd, from, startTarget, endTarget, style, ...common } = straight;
  if (!wasLine || !points || route !== 'straight' || startTarget || endTarget || headEnd !== 'none' || headStart !== 'none' ||
      Object.values(points).some((n) => n.unit !== 'px')) return previous ? straight : node;
  const dx = points.x2.value - points.x1.value;
  const dy = points.y2.value - points.y1.value;
  const length = Math.hypot(dx, dy);
  const height = parseFloat(style['border-width'] ?? '2') || 2;
  const x = (points.x1.value + points.x2.value - length) / 2;
  const y = (points.y1.value + points.y2.value - height) / 2;
  const line: SlideNode = {
    ...common, kind: 'shape', shape: 'line',
    style: { border: `${height}px ${style['border-style'] ?? 'solid'} ${style.color ?? '#000000'}` },
  };
  if (style.opacity) line.style.opacity = style.opacity;
  const angle = round2(Math.atan2(dy, dx) * 180 / Math.PI);
  if (angle) line.style.transform = `rotate(${angle}deg)`;
  return pinNode(line, { x, y, w: length, h: height });
}
