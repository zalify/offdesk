/** Suggestions, drawing previews and the source to keep when the preview is accepted. */
import { renderVisual } from '@openartifactsai/docs-core';
import { type Publication, record } from './model.ts';

type VisualKind = 'chart' | 'diagram' | 'picture' | 'widget';
const forms: Record<VisualKind, string[]> = {
  chart: ['Bar chart', 'Line chart', 'Area chart', 'Horizontal bar chart', 'Stacked bar chart', 'Pie chart', 'Scatter chart'],
  diagram: ['Flow', 'Vertical flow', 'Timeline'],
  picture: [],
  widget: [],
};

export function visualKindOf(visual: unknown): VisualKind {
  if (record(visual)) {
    if (record(visual.definition)) return 'chart';
    if (typeof visual.svg === 'string') return (visual.svg.match(/<text\b/gi)?.length ?? 0) > 2 ? 'diagram' : 'picture';
    if (record(visual.nodes)) return 'diagram';
  }
  return 'widget';
}

export const changeButtonLabel = (kind: VisualKind) => 'Ask Agent to change this ' + kind;
export const changedAnnouncement = (kind: VisualKind) => kind[0]!.toUpperCase() + kind.slice(1) + ' changed';

function objectReply(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    return record(value) ? value : null;
  } catch {
    return null;
  }
}

export function changeIdeas(kind: VisualKind, text = '') {
  const answer = objectReply(text);
  const changes = new Set<string>();
  for (const value of Array.isArray(answer?.changes) ? answer.changes : []) {
    if (typeof value !== 'string') continue;
    const title = value.normalize().trim().replace(/\s+/g, ' ');
    if (!title || title.length > 40 || title.includes('://') || title.includes('@')) continue;
    // Buttons hold short, plain labels. Reject markup and invisible formatting.
    if (/^[\p{L}\p{N}\p{M}\p{P}\p{Sc} +]+$/u.test(title)) changes.add(title);
    if (changes.size === 2) break;
  }
  const options = forms[kind].filter(name => name !== answer?.current);
  const preferred = Array.isArray(answer?.types) ? answer.types.filter((name): name is string => options.includes(name)) : [];
  return { changes: [...changes], types: [...new Set([...preferred, ...options])] };
}

export function changeSource(item: Publication): string {
  if (!item.code) throw new Error('This drawing has no editable source.');
  return item.code;
}

export function prepareChange(item: Publication, text: string) {
  const proposed = objectReply(text);
  if (!proposed) throw new Error('The suggested change wasn\u2019t valid drawing JSON. Try again.');
  const saved = objectReply(changeSource(item))?.sources;
  const sources = record(proposed.sources) ? { ...proposed.sources } : {};
  const display = { ...sources };
  const loaded = record(item.visual) && record(item.visual.sources) ? item.visual.sources : {};
  const original = record(saved) ? saved : {};
  // Use the published rows to render locally. Only the original file reference and adapter can be saved.
  for (const key of new Set([...Object.keys(original), ...Object.keys(sources)])) {
    const before = original[key], after = sources[key];
    if (!(record(before) && before.kind === 'ref') && !(record(after) && after.kind === 'ref')) continue;
    if (!record(before) || before.kind !== 'ref' || !record(after) || after.kind !== 'ref' || before.ref !== after.ref)
      throw new Error('A preview cannot replace a linked data source.');
    sources[key] = before;
    display[key] = loaded[key];
  }
  const code = JSON.stringify(record(proposed.sources) ? { ...proposed, sources } : proposed);
  const { svg } = renderVisual(record(proposed.sources) ? { ...proposed, sources: display } : proposed);
  return { code, svg };
}
