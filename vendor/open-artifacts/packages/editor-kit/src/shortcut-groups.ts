/**
 * What a keyboard shortcuts sheet lists, before it is shown: groups of rows, each a label and the chords that do it.
 * With single-key shortcuts off, a chord that is one character alone is left out, and so is a row with no chord left.
 */

/** A chord as the editors write it (the UI kit's `KeyChord`): a key and the modifiers held with it. */
export interface HelpChord {
  key: string;
  mod?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export interface HelpRow {
  label: string;
  keys: readonly HelpChord[];
}

export interface HelpGroup {
  name: string;
  rows: readonly HelpRow[];
}

/** One group of rows as a sheet shows them: a title and each row's chords as labels. */
export interface ShownGroup {
  title: string;
  rows: { label: string; keys: string[] }[];
}

/** A key that is a character alone (no ⌘, Ctrl or Alt), which the single-key switch turns off. */
export const isSingleKey = (chord: HelpChord): boolean => !chord.mod && !chord.ctrl && !chord.alt && [...chord.key].length === 1;

/** The groups as the sheet shows them: single keys left out while they are off, and rows with no key left out. */
export function sheetGroups(groups: readonly HelpGroup[], singleKeys: boolean, label: (chord: HelpChord) => string): ShownGroup[] {
  return groups
    .map((group) => ({
      title: group.name,
      rows: group.rows
        .map((each) => ({ label: each.label, keys: each.keys.filter((chord) => singleKeys || !isSingleKey(chord)).map(label) }))
        .filter((each) => each.keys.length > 0),
    }))
    .filter((group) => group.rows.length > 0);
}
