/**
 * Text set in a font this computer doesn't have shows in a substitute, so its
 * words can't be edited faithfully. Starting to edit such text asks first.
 */

import { create } from 'zustand';
import { installedListed, isAddedFamily, isInstalledFamily } from './added-fonts.ts';
import type { ElementSelection } from '../state/view.ts';
import { boardApi, frameOf } from './frames.ts';

export interface MissingFont {
  board: string;
  item: ElementSelection;
  family: string;
  /** Words of a component instance: its font is the component's to change. */
  inComponent?: boolean;
}

export const useMissingFont = create<{ missing: MissingFont | null }>(() => ({ missing: null }));

/** The first family of a font-family list, unquoted. */
export const firstFamily = (value: string | undefined): string => (value ?? '').split(',')[0]!.trim().replace(/^["']|["']$/g, '');

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', '-apple-system', 'blinkmacsystemfont']);

/**
 * The family this text is set in when it is known to be missing here: fonts
 * installed here are listed, the family isn't among them, the design doesn't
 * carry its files and the page doesn't load it. Else null.
 */
export function lackedFamily(board: string, tid: number): string | null {
  if (!installedListed()) return null;
  const family = firstFamily(boardApi(board)?.inspect(tid)?.computed['font-family']);
  if (!family || GENERIC.has(family.toLowerCase()) || isInstalledFamily(family) || isAddedFamily(family)) return null;
  const doc = frameOf(board)?.contentDocument;
  if (!doc) return null;
  for (const face of doc.fonts) if (firstFamily(face.family).toLowerCase() === family.toLowerCase()) return null;
  return family;
}

/** Asks about the missing font instead of starting to edit; false when nothing is missing. */
export function askAboutMissingFont(board: string, item: ElementSelection, options: { inComponent?: boolean } = {}): boolean {
  const family = lackedFamily(board, item.tid);
  if (family === null) return false;
  useMissingFont.setState({ missing: { board, item, family, ...(options.inComponent ? { inComponent: true } : {}) } });
  return true;
}

export const closeMissingFont = (): void => useMissingFont.setState({ missing: null });
