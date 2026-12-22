/**
 * The title an export is named after. The host's name for the board wins once it gives one of its own (not a name a
 * host gives an artifact nobody named), for as long as the board's own title stays what it was when that name came;
 * a board renamed since is named after itself.
 */

/** Names a host gives an artifact nobody named: an export is never named after one. */
import { uiText } from '../i18n/locale.ts';
const UNNAMED: ReadonlySet<string> = new Set(['', uiText('Untitled'), uiText('Slides'), uiText('Design'), uiText('Migrated Design'), uiText('Whiteboard'), uiText('Motion'), uiText('Design System')]);

/** The host's own name for the board, and the board's title when exports were first named after it. */
export interface HostName {
  readonly name: string;
  readonly boardTitle?: string;
}

/** What is known after the host said `said`: the same name keeps what was known; a default name is no name. */
export function hostNameAfter(known: HostName | null, said: string): HostName | null {
  const name = said.trim();
  if (known !== null && known.name === name) return known;
  return UNNAMED.has(name) ? null : { name };
}

/** The title an export of a board titled `boardTitle` gets, with what is known afterwards. */
export function exportTitleOf(known: HostName | null, boardTitle: string): { title: string; known: HostName | null } {
  if (known === null) return { title: boardTitle, known };
  const pinned = known.boardTitle === undefined ? { ...known, boardTitle } : known;
  return { title: pinned.boardTitle === boardTitle ? pinned.name : boardTitle, known: pinned };
}
