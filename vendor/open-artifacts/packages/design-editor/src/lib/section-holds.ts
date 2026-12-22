import { isLockedObject, type Canvas } from '@openartifactsai/design-core';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { withContents } from './sections.ts';

/** What a section holds, as read out: the artboards by title, and how many other objects. */
export interface SectionHolds {
  name: string;
  titles: string[];
  objects: number;
  /** Some of what it holds is locked, so moving the section leaves that in place. */
  locks: boolean;
}

export function sectionHolds(canvas: Canvas, id: string, members?: { boards: readonly string[]; notes: readonly string[] }): SectionHolds {
  const section = canvas.notes[id];
  const held = members ?? withContents(canvas, [], [id]);
  const boards = held.boards;
  const notes = held.notes.filter(note => note !== id);
  const titles = boards
    .filter(path => canvas.boards[path] && !canvas.boards[path]!.frameless)
    .map(path => canvas.boards[path]!.title || path.replace(/^.*\//, '').replace(/\.dc\.html$/, ''));
  const locked = boards.some(path => isLockedObject(canvas.boards[path])) || notes.some(note => isLockedObject(canvas.notes[note]));
  return { name: section?.name || uiText('Section'), titles, objects: boards.length + notes.length - titles.length, locks: locked };
}

export const holdsNothing = (holds: SectionHolds): boolean => holds.titles.length === 0 && holds.objects === 0;

/** “Holds artboard “Home” and 2 objects”. */
export function holdsSentence(holds: SectionHolds): string {
  const { titles, objects } = holds;
  const title = titles[0] ?? '';
  const boards = titles.length;
  if (!boards) {
    if (!objects) return uiText('Holds nothing');
    return objects === 1 ? uiText('Holds 1 object') : uiFormat`Holds ${objects} objects`;
  }
  if (boards === 1) {
    if (!objects) return uiFormat`Holds artboard \u201c${title}\u201d`;
    return objects === 1 ? uiFormat`Holds artboard \u201c${title}\u201d and 1 object` : uiFormat`Holds artboard \u201c${title}\u201d and ${objects} objects`;
  }
  if (!objects) return uiFormat`Holds ${boards} artboards`;
  return objects === 1 ? uiFormat`Holds ${boards} artboards and 1 object` : uiFormat`Holds ${boards} artboards and ${objects} objects`;
}

export function sectionAddedSentence(holds: SectionHolds): string {
  if (holdsNothing(holds)) return uiText('Section added and selected. Arrow keys move it.');
  const held = holdsSentence(holds);
  return holds.locks
    ? uiFormat`Section added and selected. ${held}. Arrow keys move it, but not what is locked.`
    : uiFormat`Section added and selected. ${held}. Arrow keys move it all.`;
}

export const sectionSelectedSentence = (holds: SectionHolds): string =>
  uiFormat`Section \u201c${holds.name}\u201d selected. ${holdsSentence(holds)}`;

export function sectionDeletedSentence(holds: SectionHolds): string {
  const { name, titles, objects } = holds;
  const title = titles[0] ?? '';
  const boards = titles.length;
  if (!boards) return objects === 1 ? uiFormat`Section \u201c${name}\u201d deleted with 1 object` : uiFormat`Section \u201c${name}\u201d deleted with ${objects} objects`;
  if (boards === 1) {
    if (!objects) return uiFormat`Section \u201c${name}\u201d deleted with artboard \u201c${title}\u201d`;
    return objects === 1
      ? uiFormat`Section \u201c${name}\u201d deleted with artboard \u201c${title}\u201d and 1 object`
      : uiFormat`Section \u201c${name}\u201d deleted with artboard \u201c${title}\u201d and ${objects} objects`;
  }
  if (!objects) return uiFormat`Section \u201c${name}\u201d deleted with ${boards} artboards`;
  return objects === 1
    ? uiFormat`Section \u201c${name}\u201d deleted with ${boards} artboards and 1 object`
    : uiFormat`Section \u201c${name}\u201d deleted with ${boards} artboards and ${objects} objects`;
}

export const inSectionLabel = (name: string): string => uiFormat`in section \u201c${name}\u201d`;

/** For the layers list: what each section holds, and which section each artboard and object sits in (the smallest). */
export function sectionFacts(canvas: Canvas, ids: readonly string[]): { holds: Map<string, string>; filesIn: Map<string, string>; objectsIn: Map<string, string> } {
  const facts = { holds: new Map<string, string>(), filesIn: new Map<string, string>(), objectsIn: new Map<string, string>() };
  const sections = ids.filter(id => canvas.notes[id]?.kind === 'section')
    .sort((a, b) => area(canvas, b) - area(canvas, a));
  for (const id of sections) {
    const members = withContents(canvas, [], [id]);
    const holds = sectionHolds(canvas, id, members);
    const where = inSectionLabel(holds.name);
    facts.holds.set(id, holdsSentence(holds));
    for (const path of members.boards) facts.filesIn.set(path, where);
    for (const note of members.notes) if (note !== id) facts.objectsIn.set(note, where);
  }
  return facts;
}

function area(canvas: Canvas, id: string): number {
  const note = canvas.notes[id]!;
  return (note.w ?? 0) * (note.h ?? 0);
}
