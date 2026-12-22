/**
 * The controls at the right of an artboard's title: which ones show, and
 * what the Export menu there offers.
 *
 * In order: the error mark, Tweaks, Open full window (an artboard that does
 * not play), Export, and Play. Play opens a menu (Play on canvas, Play full
 * screen); while the artboard plays it turns into Edit (Stop for a viewer).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import type { BoardEntry } from '@openartifactsai/design-core';
import type { ScaleOption } from '../services/export.ts';

/** What the Play control is now: a menu, Edit, Stop, or none. */
export type BoardPlay = 'play' | 'edit' | 'stop' | null;

/** The Play control of `path`: any artboard that plays shows Edit or Stop; an interactive one offers Play. */
export function boardPlay(path: string, entry: Pick<BoardEntry, 'is_interactive'>, playing: string | null, editable: boolean): BoardPlay {
  if (playing === path) return editable ? 'edit' : 'stop';
  return entry.is_interactive === true ? 'play' : null;
}

/** Whether Play full screen opens the artboard in Prototype view (else it opens full window). */
export function playsInPrototype(entry: Pick<BoardEntry, 'is_interactive' | 'frameless'>, editable: boolean): boolean {
  return editable && entry.is_interactive === true && entry.frameless !== true;
}

/** One row of an artboard's Export menu. */
export interface BoardExportItem {
  id: 'png1' | 'png2' | 'pdf' | 'html' | 'allPdf' | 'allPng' | 'selectedPdf' | 'project';
  label: string;
  description?: string;
  disabled?: boolean;
  /** Why it is disabled. */
  reason?: string;
  separatorBefore?: boolean;
}

const NO_ARTBOARDS = uiText('Nothing to export on this page \u2014 loose pieces aren\u2019t pages.');

/**
 * The Export menu of one artboard: PNG 1× and 2× (with their sizes), PDF and
 * HTML of it (a Flow artboard's PDF on paper pages, `paper`); then every
 * artboard of its page as a PDF or PNGs, the selected artboards as a PDF
 * (only while two or more are selected), and the entire project. Each row
 * names what it holds and says the format in its description; a disabled row
 * says why in `reason`.
 */
export function boardExportItems(input: { png: readonly ScaleOption[]; paper: 'a4' | 'letter' | null; pageArtboards: number; selectedArtboards: number }): BoardExportItem[] {
  const png = (id: 'png1' | 'png2', scale: number): BoardExportItem => {
    const option = input.png.find((o) => o.scale === scale);
    const size = option ? `${option.width} × ${option.height}` : undefined;
    return {
      id,
      label: `PNG ${scale}×`,
      ...(size ? { description: option!.fits ? size : uiFormat`${size} \u2014 too large` } : {}),
      ...(option && !option.fits ? { disabled: true } : {}),
    };
  };
  const paperName = input.paper === 'a4' ? 'A4' : uiText('Letter');
  const n = input.pageArtboards;
  const picked = input.selectedArtboards;
  const none = n === 0 ? { disabled: true, reason: NO_ARTBOARDS } : {};
  const items: BoardExportItem[] = [
    png('png1', 1),
    png('png2', 2),
    { id: 'pdf', label: 'PDF', description: input.paper ? uiFormat`Paginated onto ${paperName} pages (.pdf)` : uiText('One page at this artboard\u2019s size (.pdf)') },
    { id: 'html', label: 'HTML', description: uiText('Web page with its images and code (.zip)') },
    {
      id: 'allPdf',
      label: uiText('All artboards'),
      description: n === 0 ? '.pdf' : n === 1 ? (input.paper ? uiFormat`1 artboard, paginated onto ${paperName} pages (.pdf)` : uiText('1 artboard, one page (.pdf)')) : uiFormat`All ${n} artboards in order of canvas position (.pdf)`,
      ...none,
      separatorBefore: true,
    },
    {
      id: 'allPng',
      label: uiText('All artboards'),
      description: n === 0 ? uiText('.png in a .zip') : n === 1 ? uiText('1 artboard on this page (.png in a .zip)') : uiFormat`All ${n} artboards on this page (.png in a .zip)`,
      ...none,
    },
  ];
  if (picked >= 2) items.push({ id: 'selectedPdf', label: uiText('Selected artboards'), description: uiFormat`${picked} artboards in order of canvas position (.pdf)` });
  items.push({ id: 'project', label: uiText('Entire project'), description: uiText('The project\u2019s source files and uploads (.zip)'), separatorBefore: true });
  return items;
}
