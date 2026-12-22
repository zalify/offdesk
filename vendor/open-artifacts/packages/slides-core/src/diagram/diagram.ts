/**
 * Editable structured diagrams (`<div data-group data-diagram="<kind>">`).
 *
 * Supports 9 layouts: `list`, `row`, `steps`, `grid`, `cycle`, `hub`, `tree`,
 * `pyramid`, and `venn`. Steps are represented as ordinary pinned boxes/shapes
 * plus connectors inside the diagram container so they remain standard, human-
 * editable slide HTML while allowing layout switching, adding/removing steps,
 * indenting substeps, and reordering with automatic reflow.
 */

import type { BoxNode, ConnectorNode, SlideNode, StyleMap, TextNode } from '../model.ts';
import { nodeText } from '../model.ts';

export const DIAGRAM_KINDS = [
  'list',
  'row',
  'steps',
  'grid',
  'cycle',
  'hub',
  'tree',
  'pyramid',
  'venn',
] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];

export interface DiagramStep {
  id: string;
  label: string;
  level: number;
  node: SlideNode;
}

export function isDiagramKind(raw: unknown): raw is DiagramKind {
  return typeof raw === 'string' && (DIAGRAM_KINDS as readonly string[]).includes(raw);
}

export function isDiagramNode(node: SlideNode | undefined): node is BoxNode {
  return Boolean(node && node.kind === 'box' && node.group === true && node.diagram !== undefined);
}

function pxNum(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
}

/** Extracts ordered diagram steps from a diagram box (ignoring auto-generated connectors). */
export function readDiagramSteps(diagram: BoxNode): DiagramStep[] {
  const steps: DiagramStep[] = [];
  for (let i = 0; i < diagram.children.length; i++) {
    const child = diagram.children[i]!;
    if (child.kind === 'connector') continue;
    const level = Math.max(0, Math.min(3, child.diagramLevel ?? 0));
    steps.push({
      id: child.id ?? `step-${i + 1}`,
      label: nodeText(child).trim() || `Step ${steps.length + 1}`,
      level,
      node: child,
    });
  }
  return steps;
}

function makeStepNode(label: string, template: SlideNode | undefined, id: string, level: number): SlideNode {
  const baseStyle: StyleMap = template
    ? { ...template.style }
    : {
        position: 'absolute',
        background: '#eef4ff',
        border: '2px solid #257de0',
        'border-radius': '12px',
        padding: '16px 20px',
        'font-size': '24px',
        color: '#1a1a1a',
        'text-align': 'center',
        'align-content': 'center',
      };
  const node: TextNode = {
    kind: 'text',
    tag: 'p',
    id,
    ...(level > 0 ? { diagramLevel: level } : {}),
    style: baseStyle,
    runs: [{ text: label }],
  };
  return node;
}

function makeConnector(x1: number, y1: number, x2: number, y2: number, color: string, headEnd: 'filled' | 'none' = 'filled'): ConnectorNode {
  return {
    kind: 'connector',
    points: {
      x1: { value: Math.round(x1), unit: 'px' },
      y1: { value: Math.round(y1), unit: 'px' },
      x2: { value: Math.round(x2), unit: 'px' },
      y2: { value: Math.round(y2), unit: 'px' },
    },
    headStart: 'none',
    headEnd,
    route: 'straight',
    style: { color, 'border-width': '3px' },
  };
}

function setBox(node: SlideNode, x: number, y: number, w: number, h: number, extraStyle?: StyleMap): SlideNode {
  return {
    ...node,
    style: {
      ...node.style,
      position: 'absolute',
      left: `${Math.round(x)}px`,
      top: `${Math.round(y)}px`,
      width: `${Math.round(w)}px`,
      height: `${Math.round(h)}px`,
      ...(extraStyle ?? {}),
    },
  };
}

/**
 * Reflows all steps of a diagram box into the requested {@link DiagramKind},
 * recomputing step boxes and connectors inside the diagram's current dimensions.
 */
export function reflowDiagram(diagram: BoxNode, kind: DiagramKind = diagram.diagram ?? 'steps'): BoxNode {
  const steps = readDiagramSteps(diagram);
  if (steps.length === 0) return { ...diagram, diagram: kind };

  const W = Math.max(240, pxNum(diagram.style.width, 1520));
  const H = Math.max(160, pxNum(diagram.style.height, 640));
  const strokeColor = diagram.children.find((c): c is ConnectorNode => c.kind === 'connector')?.style.color ?? '#475569';
  const placed: SlideNode[] = [];
  const links: ConnectorNode[] = [];
  const n = steps.length;

  switch (kind) {
    case 'list': {
      const gap = Math.min(20, Math.max(8, Math.round(H * 0.03)));
      const rowH = Math.max(48, Math.floor((H - gap * (n - 1)) / n));
      steps.forEach((step, i) => {
        const indent = step.level * 48;
        placed.push(setBox(step.node, indent, i * (rowH + gap), Math.max(120, W - indent), rowH));
      });
      break;
    }

    case 'row':
    case 'steps': {
      const gap = kind === 'steps' ? Math.max(36, Math.round(W * 0.04)) : Math.max(20, Math.round(W * 0.02));
      const boxW = Math.max(100, Math.floor((W - gap * (n - 1)) / n));
      const boxH = Math.min(H, Math.max(96, Math.round(H * 0.48)));
      const top = Math.round((H - boxH) / 2);
      steps.forEach((step, i) => {
        const x = i * (boxW + gap);
        placed.push(setBox(step.node, x, top, boxW, boxH));
        if (kind === 'steps' && i > 0) {
          links.push(makeConnector(x - gap + 4, top + boxH / 2, x - 4, top + boxH / 2, strokeColor, 'filled'));
        }
      });
      break;
    }

    case 'grid': {
      const cols = Math.min(n, Math.max(2, Math.ceil(Math.sqrt(n))));
      const rows = Math.ceil(n / cols);
      const gap = 24;
      const cellW = Math.max(100, Math.floor((W - gap * (cols - 1)) / cols));
      const cellH = Math.max(72, Math.floor((H - gap * (rows - 1)) / rows));
      steps.forEach((step, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        placed.push(setBox(step.node, col * (cellW + gap), row * (cellH + gap), cellW, cellH));
      });
      break;
    }

    case 'cycle': {
      const boxW = Math.min(260, Math.max(130, Math.round(W / Math.max(3, n * 0.85))));
      const boxH = Math.min(120, Math.max(72, Math.round(H * 0.22)));
      const rx = Math.max(40, (W - boxW) / 2 - 12);
      const ry = Math.max(40, (H - boxH) / 2 - 12);
      const cx = W / 2;
      const cy = H / 2;
      const centers: Array<[number, number]> = [];
      steps.forEach((step, i) => {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        const x = cx + Math.cos(a) * rx - boxW / 2;
        const y = cy + Math.sin(a) * ry - boxH / 2;
        centers.push([x + boxW / 2, y + boxH / 2]);
        placed.push(setBox(step.node, x, y, boxW, boxH));
      });
      for (let i = 0; i < n && n > 1; i++) {
        const [ax, ay] = centers[i]!;
        const [bx, by] = centers[(i + 1) % n]!;
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy) || 1;
        const trim = Math.min(len * 0.3, Math.max(boxW, boxH) * 0.45);
        links.push(makeConnector(ax + (dx / len) * trim, ay + (dy / len) * trim, bx - (dx / len) * trim, by - (dy / len) * trim, strokeColor, 'filled'));
      }
      break;
    }

    case 'hub': {
      const hubW = Math.min(280, Math.round(W * 0.24));
      const hubH = Math.min(130, Math.round(H * 0.24));
      const cx = W / 2;
      const cy = H / 2;
      placed.push(setBox(steps[0]!.node, cx - hubW / 2, cy - hubH / 2, hubW, hubH));
      const spokes = steps.slice(1);
      const spokeW = Math.min(240, Math.max(120, Math.round(W * 0.2)));
      const spokeH = Math.min(110, Math.max(68, Math.round(H * 0.19)));
      const rx = Math.max(60, (W - spokeW) / 2 - 8);
      const ry = Math.max(60, (H - spokeH) / 2 - 8);
      spokes.forEach((step, i) => {
        const a = (i / Math.max(1, spokes.length)) * Math.PI * 2 - Math.PI / 2;
        const sx = cx + Math.cos(a) * rx;
        const sy = cy + Math.sin(a) * ry;
        placed.push(setBox(step.node, sx - spokeW / 2, sy - spokeH / 2, spokeW, spokeH));
        links.push(makeConnector(cx, cy, sx, sy, strokeColor, 'none'));
      });
      break;
    }

    case 'tree': {
      const rootW = Math.min(340, Math.round(W * 0.3));
      const rowH = Math.min(120, Math.max(72, Math.round(H * 0.24)));
      placed.push(setBox(steps[0]!.node, (W - rootW) / 2, 0, rootW, rowH));
      const leaves = steps.slice(1);
      if (leaves.length > 0) {
        const gap = 24;
        const leafW = Math.max(110, Math.floor((W - gap * (leaves.length - 1)) / leaves.length));
        const leafY = H - rowH;
        const busY = Math.round((rowH + leafY) / 2);
        links.push(makeConnector(W / 2, rowH, W / 2, busY, strokeColor, 'none'));
        const centers: number[] = [];
        leaves.forEach((step, i) => {
          const lx = i * (leafW + gap);
          const lcx = lx + leafW / 2;
          centers.push(lcx);
          placed.push(setBox(step.node, lx, leafY, leafW, rowH));
          links.push(makeConnector(lcx, busY, lcx, leafY, strokeColor, 'filled'));
        });
        if (centers.length > 1) {
          links.push(makeConnector(centers[0]!, busY, centers[centers.length - 1]!, busY, strokeColor, 'none'));
        }
      }
      break;
    }

    case 'pyramid': {
      const gap = 12;
      const tierH = Math.max(52, Math.floor((H - gap * (n - 1)) / n));
      steps.forEach((step, i) => {
        const frac = n === 1 ? 1 : 0.36 + (0.64 * i) / (n - 1);
        const tw = Math.round(W * frac);
        placed.push(setBox(step.node, (W - tw) / 2, i * (tierH + gap), tw, tierH));
      });
      break;
    }

    case 'venn': {
      const count = Math.min(n, 4);
      const diam = Math.round(Math.min(W * 0.56, H * 0.82));
      const cx = W / 2;
      const cy = H / 2;
      const offset = diam * 0.28;
      steps.forEach((step, i) => {
        let ox = 0;
        let oy = 0;
        if (count === 2) {
          ox = i === 0 ? -offset : offset;
        } else if (count >= 3) {
          const a = (i / n) * Math.PI * 2 - Math.PI / 2;
          ox = Math.cos(a) * offset;
          oy = Math.sin(a) * offset;
        }
        placed.push(
          setBox(step.node, cx + ox - diam / 2, cy + oy - diam / 2, diam, diam, {
            'border-radius': '9999px',
            opacity: '0.82',
          }),
        );
      });
      break;
    }
  }

  return {
    ...diagram,
    diagram: kind,
    children: [...links, ...placed],
  };
}

/** Adds a step (or indented substep) after `afterIndex` and reflows the diagram. */
export function addDiagramStep(
  diagram: BoxNode,
  label: string,
  options: { afterIndex?: number; level?: number } = {},
): BoxNode {
  const steps = readDiagramSteps(diagram);
  const after = options.afterIndex ?? steps.length - 1;
  const level = Math.max(0, Math.min(3, options.level ?? 0));
  const template = steps[Math.max(0, Math.min(after, steps.length - 1))]?.node;
  const usedIds = new Set(steps.map((s) => s.id));
  let seq = steps.length + 1;
  while (usedIds.has(`step-${seq}`)) seq++;
  const added = makeStepNode(label, template, `step-${seq}`, level);
  const nextNodes = steps.map((s) => s.node);
  nextNodes.splice(Math.max(0, Math.min(after + 1, nextNodes.length)), 0, added);
  const connectors = diagram.children.filter((c) => c.kind === 'connector');
  return reflowDiagram({ ...diagram, children: [...connectors, ...nextNodes] });
}

/** Removes the step at `index` (if more than one remains) and reflows. */
export function removeDiagramStep(diagram: BoxNode, index: number): BoxNode {
  const steps = readDiagramSteps(diagram);
  if (steps.length <= 1 || index < 0 || index >= steps.length) return diagram;
  const nextNodes = steps.filter((_, i) => i !== index).map((s) => s.node);
  const connectors = diagram.children.filter((c) => c.kind === 'connector');
  return reflowDiagram({ ...diagram, children: [...connectors, ...nextNodes] });
}

/** Moves the step at `index` earlier (`delta = -1`) or later (`delta = 1`) and reflows. */
export function moveDiagramStep(diagram: BoxNode, index: number, delta: -1 | 1): BoxNode {
  const steps = readDiagramSteps(diagram);
  const target = index + delta;
  if (index < 0 || index >= steps.length || target < 0 || target >= steps.length) return diagram;
  const nextNodes = steps.map((s) => s.node);
  const [moved] = nextNodes.splice(index, 1);
  nextNodes.splice(target, 0, moved!);
  const connectors = diagram.children.filter((c) => c.kind === 'connector');
  return reflowDiagram({ ...diagram, children: [...connectors, ...nextNodes] });
}

/** Changes a step's indentation level (`0..3`) and reflows. */
export function setDiagramStepLevel(diagram: BoxNode, index: number, level: number): BoxNode {
  const steps = readDiagramSteps(diagram);
  if (index < 0 || index >= steps.length) return diagram;
  const clamped = Math.max(0, Math.min(3, Math.round(level)));
  const nextNodes = steps.map((s, i) => {
    if (i !== index) return s.node;
    const copy = { ...s.node };
    if (clamped > 0) copy.diagramLevel = clamped;
    else delete copy.diagramLevel;
    return copy;
  });
  const connectors = diagram.children.filter((c) => c.kind === 'connector');
  return reflowDiagram({ ...diagram, children: [...connectors, ...nextNodes] });
}
