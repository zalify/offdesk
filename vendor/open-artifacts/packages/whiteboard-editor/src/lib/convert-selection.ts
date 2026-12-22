
import { uiText } from '../i18n/locale.ts';
import { arrowEndIds, elementsWithinBox, type BoardElement, type ElementMeasures } from '@openartifactsai/whiteboard-core';

export type Subject = 'flow' | 'pictures' | 'table' | 'words';
export type Format = 'slides' | 'docs' | 'sheets' | 'design' | 'data' | 'motion';

export interface SelectionBrief {
  subject: Subject;
  ids: string[];
}

/** Point the agent at a section's contents unless specific items inside were picked too. */
export function selectionBrief(elements: readonly BoardElement[], picked: readonly string[], measures?: ElementMeasures): SelectionBrief | undefined {
  const ids = new Set(picked);
  const sections = elements.filter(el => el.type === 'container' && ids.has(el.id));
  if (!sections.length && ids.size < 2) return;
  const nearby = new Set<string>();
  const stickers = new Set(elements.filter(el => el.type === 'sticker').map(el => el.id));
  for (const section of sections) {
    if (section.type !== 'container') continue;
    const contents = elementsWithinBox(section, elements, measures, section.id);
    if (contents.some(id => ids.has(id))) {
      for (const id of contents) if (!stickers.has(id) && !ids.has(id)) nearby.add(id);
    } else {
      for (const id of contents) ids.add(id);
    }
  }
  for (const id of ids) nearby.delete(id);
  if (nearby.size > 20) return;
  const counts = { text: 0, shape: 0, note: 0, table: 0, media: 0, connections: 0 };
  const selected: string[] = [];
  for (const el of elements) {
    if (el.type === 'arrow') {
      const ends = arrowEndIds(el);
      if (ends.length === 2 && ends.every(id => ids.has(id))) counts.connections++;
    }
    if (!ids.has(el.id)) continue;
    selected.push(el.id);
    switch (el.type) {
      case 'text': case 'shape': case 'note': case 'table': counts[el.type]++; break;
      case 'image': case 'stroke': case 'html': counts.media++; break;
    }
  }
  const { text, shape, note, table, media, connections } = counts;
  if (text + shape + note + table + media < 2) return;
  // Ask can name up to fifty items. A single selected section can stand for all its children.
  const scope = selected.length > 50 && sections.length === 1 && picked.length === 1 ? [sections[0]!.id] : selected;
  if (scope.length > 50) return;
  const subject = connections >= 2 && shape >= 3 && shape > note ? 'flow'
    : media > 0 && media >= note + shape + table ? 'pictures'
    : table > 0 && note + shape < 3 ? 'table' : 'words';
  return { subject, ids: scope };
}

export const destinations: Record<Subject, readonly Format[]> = {
  table: ['sheets', 'data', 'slides', 'docs', 'design', 'motion'],
  pictures: ['slides', 'design', 'motion', 'docs', 'data', 'sheets'],
  flow: ['design', 'slides', 'docs', 'motion', 'data', 'sheets'],
  words: ['docs', 'slides', 'design', 'data', 'sheets', 'motion'],
};

export function conversionRefusal(busy: boolean, comment: boolean, draft: boolean, eligible: boolean): string | undefined {
  if (comment) return uiText('Close the comment to use Turn into.');
  if (busy) return uiText('Turn into isn\u2019t available until the chat is free.');
  if (draft) return uiText('Finish your current request before using Turn into.');
  if (!eligible) return uiText('Change your selection to use Turn into.');
  return undefined;
}
