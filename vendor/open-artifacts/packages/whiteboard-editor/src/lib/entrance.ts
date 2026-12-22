
import { elementsWithinBox, orderElementsForReading, type BoardElement, type ElementMeasures } from '@openartifactsai/whiteboard-core';

export interface Entrance {
  id: string;
  kind: 'line' | 'media' | 'frame' | 'writing';
  delay: number;
  duration: number;
}

/** Only new content participates. Ignore updates to a box's position and style. */
export function entrances(previous: readonly BoardElement[], next: readonly BoardElement[], wrote: (id: string) => boolean, measures?: ElementMeasures): Entrance[] {
  const before = new Map(previous.map(el => [el.id, el]));
  const added = next.filter(el => {
    if (!wrote(el.id) || el.type === 'timer' || el.type === 'sticker') return false;
    const was = before.get(el.id);
    if (!was || was.type !== el.type) return true;
    if (was.type === 'image' && el.type === 'image') return was.src !== el.src;
    if (was.type === 'table' && el.type === 'table') return was.rows !== el.rows && JSON.stringify(was.rows) !== JSON.stringify(el.rows);
    return 'text' in was && 'text' in el && was.text !== el.text;
  });
  if (!added.length || added.length > 160) return [];
  const parent = new Map<string, string>();
  for (const el of added) {
    if (el.type !== 'container') continue;
    for (const id of elementsWithinBox(el, added, measures, el.id)) parent.set(id, el.id);
  }
  const slots = new Map<string, number>();
  return orderElementsForReading(added, measures).map(el => {
    const group = el.groups?.at(-1) ?? parent.get(el.id) ?? el.id;
    const rank = slots.get(group) ?? slots.size;
    slots.set(group, rank);
    const kind = el.type === 'image' || el.type === 'html' || el.type === 'link' ? 'media'
      : el.type === 'container' ? 'frame' : el.type === 'arrow' || el.type === 'stroke' ? 'line' : 'writing';
    const text = 'text' in el ? el.text : '';
    const amount = Math.min(text.length, 1200);
    const lag = kind === 'frame' ? 0 : kind === 'line' ? 145 : parent.has(el.id) ? 90 : 0;
    return {
      id: el.id, kind, delay: 160 + Math.min(3, rank) * 300 + lag,
      duration: kind === 'writing' ? 340 + Math.min(800, amount * 9) : kind === 'media' ? 600 : 300,
    };
  });
}
