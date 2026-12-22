import { attributeValue, elementPath, type HtmlElement, type TemplateModel } from '@openartifactsai/dc';
import { isElementLocked } from './locks.ts';
import { loneShapeOf } from './lone-shape.ts';
import { readShaft, shaftData, type Shaft } from './line-route.ts';
import type { BoardOp } from './ops.ts';

const endpoints = ['x1', 'y1', 'x2', 'y2'];

function asLine(shape: HtmlElement): Shaft | null {
  if (shape.tag === 'path') return readShaft(attributeValue(shape, 'd') ?? '');
  if (shape.tag !== 'line') return null;
  const coords = endpoints.map(key => Number(attributeValue(shape, key) ?? 0));
  if (!coords.every(Number.isFinite)) return null;
  return readShaft(`M ${coords[0]} ${coords[1]} L ${coords[2]} ${coords[3]}`);
}

/** Only simple static strokes can be reshaped. Preserve paint, markers and metadata on conversion to a path. */
export function lineElement(model: TemplateModel, element: HtmlElement) {
  const shape = element.tag === 'svg' ? loneShapeOf(element) : element;
  if (!shape) return null;
  const line = asLine(shape);
  const tid = model.tidOf.get(shape);
  if (!line || tid === undefined) return null;
  for (let node = shape.parent; node; node = node.parent) if (node.tag === 'sc-for') return null;
  const target = { tid, path: elementPath(model, shape) };
  const change = (next: Shaft): BoardOp => {
    if (shape.tag === 'path') return { kind: 'attr', target, name: 'd', value: shaftData(next) };
    const kept = shape.attrs.filter(attr => !endpoints.includes(attr.name) && attr.name !== 'd').map(attr => model.text.slice(attr.start, attr.end));
    const inside = shape.closeStart < 0 ? '' : model.text.slice(shape.openEnd, shape.closeStart);
    if (next.bend && !attributeValue(shape, 'fill')) kept.push('fill="none"');
    const tag = next.bend ? 'path' : 'line';
    const values = [...next.from, ...next.to];
    const data = next.bend ? `d="${shaftData(next)}"` : endpoints.map((key, i) => `${key}="${values[i]}"`).join(' ');
    const html = `<${tag} ${[data, ...kept].join(' ')}>${inside}</${tag}>`;
    return { kind: 'replace', edits: [{ target, html }] };
  };
  return { shape, target, line, change, locked: isElementLocked(shape) };
}
