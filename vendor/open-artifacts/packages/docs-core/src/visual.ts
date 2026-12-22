import { assertVisual, check } from './visual-definition.ts';
import { diagram, type RenderedVisual } from './visual-svg.ts';
import { renderDefinition } from './visual-chart.ts';

export type * from './visual-definition.ts';
export type { RenderedVisual } from './visual-svg.ts';

export function renderVisual(input: unknown): RenderedVisual {
  assertVisual(input);
  if ('svg' in input) return diagram(input.svg);
  return renderDefinition(input.definition, input.sources);
}

/** Returns a fresh visual; a value computed from a row has no text id. */
export function setVisualText(input: unknown, id: string, value: string): unknown {
  assertVisual(input);
  check(typeof id === 'string' && typeof value === 'string' && !!value.trim() && value.length <= 1024, 'Use a nonempty label of up to 1024 characters.');
  if ('svg' in input) return { svg: diagram(input.svg, { id, value }).svg };
  const { definition } = structuredClone(input);
  let edited = false;
  const changeTitle = (target?: { title?: string }) => {
    if (!target?.title) return;
    target.title = value;
    edited = true;
  };
  if (id === 'title') changeTitle(definition);
  if (id === 'note' && definition.note) {
    definition.note = value;
    edited = true;
  }
  if (definition.kind === 'chart') {
    if (id === 'x-title') changeTitle(definition.axes.x[0]);
    if (id === 'y-title') changeTitle(definition.axes.y?.[0]);
    if (id === 'y2-title') changeTitle(definition.axes.y?.[1]);
    definition.marks.forEach((mark, i) => {
      if (id === `mark-${i}`) changeTitle(mark);
    });
  }
  if (definition.kind === 'table')
    definition.cells.forEach((cell, i) => {
      if (id === `cell-${i}`) changeTitle(cell);
    });
  check(edited, `No label named ${id}.`);
  const changed = { ...input, definition };
  renderVisual(changed);
  return changed;
}
