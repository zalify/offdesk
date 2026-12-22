/**
 * The parts of a screen sketch as screen readers hear them while the
 * keyboard is on it: one sentence a part ("Heading: Sign in." "Button."),
 * lists with their items ("Tabs: Home (current), Files."), the rest
 * counted ("and 3 others"). Only parts that have a role and drew something.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { screenSketchParts, type BoardElement, type SketchPart, type SketchPartRole } from '@openartifactsai/whiteboard-core';

/** Parts said by name; lists past this many are still said. */
const MOST_PARTS = 12;
/** Items of a list said by name (the current one is said wherever it is). */
const MOST_ITEMS = 8;
/** Letters of a part's words said before they are cut. */
const MOST_LETTERS = 40;

/** A part's words, cut to {@link MOST_LETTERS} and set apart from the sentence around them. */
function spokenPartWords(words: string): string {
  const letters = [...words.slice(0, 4 * MOST_LETTERS)];
  const said = letters.length > MOST_LETTERS ? `${letters.slice(0, MOST_LETTERS - 1).join('').trimEnd()}\u2026` : words.replace(/[.?!]$/, '');
  return `\u2068${said}\u2069`;
}

/** "and 1 other", "and 3 others". */
function andOthers(count: number): string {
  return (count === 1 ? uiFormat`and ${count} other` : uiFormat`and ${count} others`);
}

const LIST_NAMES = { tabs: uiText('Tabs'), steps: uiText('Steps'), menu: uiText('Menu') } as const;

const BARE_NAMES = { heading: uiText('Heading.'), button: uiText('Button.'), field: uiText('Field.'), image: uiText('Image.'), table: uiText('Table.'), bar: uiText('Progress bar.') } as const;

/** What one part says ('' for a list without items). */
export function sketchPartSentence(role: SketchPartRole): string {
  if ('items' in role) {
    const named = role.items
      .map((item, index) => ({ on: item.on, name: item.words === '' ? String(index + 1) : spokenPartWords(item.words) }))
      .filter((item, index) => item.on || index < MOST_ITEMS)
      .slice(0, 2 * MOST_ITEMS)
      .map((item) => (item.on ? `${item.name} (current)` : item.name));
    if (named.length === 0) return '';
    const all = named.length < role.items.length ? [...named, andOthers(role.items.length - named.length)] : named;
    return `${LIST_NAMES[role.kind]}: ${all.join(', ')}.`;
  }
  if (role.kind === 'checkbox') {
    const state = role.on ? uiText('checked') : uiText('not checked');
    return role.words === '' ? uiFormat`Checkbox, ${state}.` : uiFormat`Checkbox: ${spokenPartWords(role.words)}, ${state}.`;
  }
  if (role.kind === 'radio') {
    const state = role.on ? uiText('selected') : uiText('not selected');
    return role.words === '' ? uiFormat`Radio button, ${state}.` : uiFormat`Radio button: ${spokenPartWords(role.words)}, ${state}.`;
  }
  if (role.words === '') return BARE_NAMES[role.kind];
  const words = spokenPartWords(role.words);
  if (role.kind === 'heading') return uiFormat`Heading: ${words}.`;
  if (role.kind === 'button') return uiFormat`Button: ${words}.`;
  return uiFormat`Field: ${words}.`;
}

/** What a sketch's parts say, in drawing order ('' when none has a role). */
export function sketchPartsSummary(parts: readonly SketchPart[]): string {
  const roles = parts.flatMap((part) => (part.role !== undefined && part.empty !== true ? [part.role] : []));
  const kept = roles.filter((role, index) => index < MOST_PARTS || 'items' in role).slice(0, 2 * MOST_PARTS);
  const said = kept.map(sketchPartSentence).filter((sentence) => sentence !== '');
  return (kept.length < roles.length ? [...said, andOthers(roles.length - kept.length)] : said).join(' ');
}

/** The parts summary of a drawn screen sketch ('' for anything else). */
export function screenSketchSummary(element: BoardElement | undefined): string {
  if (element?.type !== 'image' || element.sketch === undefined || element.sketchAt === undefined) return '';
  return sketchPartsSummary(screenSketchParts(element.id, element.sketch, element.sketchAt.w) ?? []);
}

/** The DOM id of a sketch's hidden parts summary. */
export function sketchPartsId(id: string): string {
  return `wb-${id}-parts`;
}
