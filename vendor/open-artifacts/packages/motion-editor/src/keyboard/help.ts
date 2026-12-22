/**
 * The keyboard shortcuts sheet: what is listed and whether it is open. ⌘/ and the More menu's Keyboard shortcuts row
 * open it; with single-key shortcuts off, the rows that need a plain letter leave their letter out.
 */

import { uiText } from '../i18n/labels.ts';
import type { KeyChord } from '@openartifactsai/ui';
import type { HelpGroup, HelpRow } from '@openartifactsai/editor-kit';
import { create } from 'zustand';

export { isSingleKey, sheetGroups, type HelpGroup, type HelpRow } from '@openartifactsai/editor-kit';

export const KEYBOARD_SHORTCUTS = uiText('Keyboard shortcuts');
export const HELP_CHORD: KeyChord = { mod: true, key: '/' };

/** What the page offers now, which decides the rows. */
export interface HelpOffer {
  edits: boolean;
  comments: boolean;
  /** J, K and L. */
  shuttles: boolean;
  link: boolean;
  /** `objects`: the picked thing can be deleted and nudged; `arrange`: duplicated, locked and moved in front or behind. */
  tools: { title: boolean; shapes: boolean; split: boolean; objects: boolean; arrange: boolean };
}

const row = (label: string, ...keys: KeyChord[]): HelpRow => ({ label, keys });

/** The groups in order; a group left with no rows is not listed. */
export function helpGroups(offer: HelpOffer): HelpGroup[] {
  const groups: HelpGroup[] = [
    {
      name: uiText('General'),
      rows: [
        ...(offer.edits ? [row(uiText('Undo'), { mod: true, key: 'Z' }), row(uiText('Redo'), { mod: true, shift: true, key: 'Z' })] : []),
        row(uiText('Find'), { mod: true, key: 'F' }),
        ...(offer.edits ? [row(uiText('Find and replace'), { mod: true, shift: true, key: 'H' })] : []),
        ...(offer.comments ? [row(uiText('Comment'), { mod: true, alt: true, key: 'M' }, { key: 'C' })] : []),
        ...(offer.link ? [row(uiText('Copy link'), { mod: true, alt: true, key: 'L' })] : []),
        row(uiText('Show or hide panels'), { mod: true, key: '\\' }),
        row(KEYBOARD_SHORTCUTS, HELP_CHORD),
      ],
    },
    {
      name: uiText('Playback'),
      rows: [
        row(uiText('Play or pause'), { key: 'Space' }),
        row(uiText('Full screen'), { key: 'F' }),
        row(uiText('Back 5 seconds'), { key: 'ArrowLeft' }),
        row(uiText('Forward 5 seconds'), { key: 'ArrowRight' }),
        row(uiText('Back one frame'), { shift: true, key: 'ArrowLeft' }),
        row(uiText('Forward one frame'), { shift: true, key: 'ArrowRight' }),
        row(uiText('Go to the start'), { key: 'Home' }),
        row(uiText('Go to the end'), { key: 'End' }),
        ...(offer.shuttles
          ? [row(uiText('Pause and go back a second'), { key: 'J' }), row(uiText('Pause'), { key: 'K' }), row(uiText('Play, or play faster'), { key: 'L' })]
          : []),
      ],
    },
  ];
  if (offer.comments)
    groups.push({
      name: uiText('Placing a comment'),
      rows: [
        row(uiText('Select a point or area'), { key: 'P' }),
        row(uiText('Draw an area'), { shift: true, key: 'ArrowRight' }),
        row(uiText('Mark the start of a range'), { key: 'R' }, { shift: true, key: 'Enter' }),
        row(uiText('Comment here'), { key: 'Enter' }),
      ],
    });
  if (offer.edits) {
    groups.push(
      {
        name: uiText('Tools'),
        rows: [
          ...(offer.tools.title ? [row(uiText('Text'), { key: 'T' })] : []),
          ...(offer.tools.shapes
            ? [row(uiText('Rectangle'), { key: 'R' }), row(uiText('Ellipse'), { key: 'O' }), row(uiText('Line'), { key: 'L' }), row(uiText('Arrow'), { shift: true, key: 'L' })]
            : []),
          ...(offer.tools.split ? [row(uiText('Split at playhead'), { key: 'S' })] : []),
        ],
      },
      {
        name: uiText('Side by side'),
        rows: [
          row(uiText('Fit all'), { shift: true, key: '1' }),
          row(uiText('Zoom to selection'), { shift: true, key: '2' }),
          row(uiText('Zoom to 100%'), { mod: true, key: '0' }),
          row(uiText('Zoom in'), { mod: true, key: '+' }),
          row(uiText('Zoom out'), { mod: true, key: '-' }),
        ],
      },
      {
        name: uiText('Text formatting'),
        rows: [
          row(uiText('Bold'), { mod: true, key: 'B' }),
          row(uiText('Italic'), { mod: true, key: 'I' }),
          row(uiText('Increase font size'), { mod: true, shift: true, key: '.' }),
          row(uiText('Decrease font size'), { mod: true, shift: true, key: ',' }),
          row(uiText('Align left'), { mod: true, shift: true, key: 'L' }),
          row(uiText('Center text'), { mod: true, shift: true, key: 'E' }),
          row(uiText('Align right'), { mod: true, shift: true, key: 'R' }),
          row(uiText('Justify text'), { mod: true, shift: true, key: 'J' }),
        ],
      },
      {
        name: uiText('Objects'),
        rows: [
          ...(offer.tools.arrange
            ? [row(uiText('Duplicate'), { mod: true, key: 'D' }), row(uiText('Lock or unlock'), { mod: true, shift: true, key: 'L' })]
            : []),
          ...(offer.tools.objects ? [row(uiText('Delete'), { key: 'Backspace' })] : []),
          ...(offer.tools.arrange
            ? [
                row(uiText('Bring to front'), { key: ']' }),
                row(uiText('Send to back'), { key: '[' }),
                row(uiText('Bring forward'), { mod: true, key: ']' }),
                row(uiText('Send backward'), { mod: true, key: '[' }),
              ]
            : []),
          ...(offer.tools.objects ? [row(uiText('Move a little'), { key: 'ArrowRight' }), row(uiText('Move more'), { shift: true, key: 'ArrowRight' })] : []),
        ],
      },
    );
  }
  return groups.filter((group) => group.rows.length > 0);
}

export const useShortcutHelp = create<{ open: boolean }>()(() => ({ open: false }));

export const setShortcutHelp = (open: boolean): void => useShortcutHelp.setState({ open });
export const toggleShortcutHelp = (): void => useShortcutHelp.setState((state) => ({ open: !state.open }));
