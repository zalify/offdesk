/** What is known about a control right after a key command pressed while it had focus. */
export interface KeyCommandFocus {
  /** The control is still in the page. */
  stillThere: boolean;
  /** Focus is still on it. */
  stillFocused: boolean;
  /** Focus fell to the page itself (the control went away with it). */
  focusLost: boolean;
  /** It is a control of the selection's bar. */
  inSelectionBar: boolean;
  /** The command changed what is selected. */
  selectionChanged: boolean;
  /** Something is selected now. */
  somethingSelected: boolean;
  /** A text editor opened (it has the focus it needs). */
  editing: boolean;
}

/**
 * Where focus belongs after a key command pressed on one of the page's
 * controls: back on the board when the control is gone (focus would be
 * nowhere), or when the control is in the selection bar and the command
 * picked something else (the keyboard follows the new selection);
 * otherwise it stays where it is.
 */
export function focusAfterKeyCommand(facts: KeyCommandFocus): 'board' | 'stay' {
  if (facts.editing) return 'stay';
  if (!facts.stillThere) return facts.focusLost ? 'board' : 'stay';
  if (facts.stillFocused && facts.inSelectionBar && facts.selectionChanged && facts.somethingSelected) return 'board';
  return 'stay';
}
