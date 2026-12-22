/** The words of the edit bar, drafts, remix and hand edits. */

import { uiFormat, uiText } from '../i18n/locale.ts';

export const SAVE_LABEL = uiText('Save');
export const SAVED_LABEL = uiText('Saved');
export const SAVING_LABEL = uiText('Saving\u2026');
export const UNDO_LABEL = uiText('Undo');
export const REDO_LABEL = uiText('Redo');
export const CANCEL_LABEL = uiText('Cancel');
export const NOTHING_TO_UNDO_YET_LABEL = uiText('Nothing to undo yet');
export const NOTHING_TO_UNDO_LABEL = uiText('Nothing to undo');
export const NOTHING_TO_REDO_LABEL = uiText('Nothing to redo');
export const CANT_UNDO_WHILE_SAVING = uiText('Can\u2019t undo while saving');
export const CANT_REDO_WHILE_SAVING = uiText('Can\u2019t redo while saving');
export const CANT_CANCEL_WHILE_SAVING = uiText('Can\u2019t cancel while saving');
export const NOTHING_TO_SAVE_YET = uiText('Nothing to save yet');
export const UNSAVED_CHANGES_GROUP = uiText('Unsaved changes');

export function countChanges(count: number): string {
  return count === 1 ? uiText('1 change') : uiFormat`${count} changes`;
}

export function saveChangesLabel(count: number): string {
  return uiFormat`Save ${countChanges(count)}`;
}

export function cancelChangesTip(count: number): string {
  return count === 0 ? CANCEL_LABEL : uiFormat`Cancel: discard ${countChanges(count)}`;
}

export function saveChangesTip(count: number): string {
  return count === 1 ? uiText('Make this change live for everyone with access') : uiText('Make these changes live for everyone with access');
}

/** What the edit bar says instead of its hand-edit words (a draft, or a remix request with no draft yet). */
export interface EditBarWords {
  group: string;
  noUndo: string;
  noRedo: string;
  cancel: string;
  saves: string;
  noSave: string;
}

export const DRAFT_BAR_WORDS: EditBarWords = {
  group: uiText('Draft'),
  noUndo: uiText('Showing the saved artifact'),
  noRedo: uiText('Showing the draft'),
  cancel: uiText('Cancel: discard the draft'),
  saves: uiText('Save this draft for everyone with access'),
  noSave: uiText('Redo to show the draft, then save'),
};

export const STYLE_BAR_WORDS: EditBarWords = {
  group: uiText('Style'),
  noUndo: uiText('Use Cancel to discard style changes'),
  noRedo: uiText('No style change to redo'),
  cancel: uiText('Cancel: discard these style changes'),
  saves: uiText('Make this style live for others too'),
  noSave: uiText('No style change to save'),
};

export const REMIX_REQUEST_WORDS: EditBarWords = {
  group: uiText('Draft request'),
  noUndo: uiText('Showing the saved artifact'),
  noRedo: uiText('No new draft to show yet'),
  cancel: uiText('Cancel the request'),
  saves: uiText('Save this draft for everyone with access'),
  noSave: uiText('No new draft to save yet'),
};

/** Why the pencil is off. */
export const EDIT_UNAVAILABLE_REASONS = {
  older_version: uiText('Go back to the latest version to edit'),
  agent_working: uiText('The agent is working. You can edit when it\u2019s done.'),
  draft_open: uiText('Save or cancel the draft to edit'),
  comments_on: uiText('Leave comment mode to edit.'),
  needs_agent: uiText('Ask the agent to make this artifact editable.'),
} as const;
export type EditUnavailableReason = keyof typeof EDIT_UNAVAILABLE_REASONS;
export const EDIT_TOOL_TOOLTIP = uiText('Edit the page');
export const SAVE_OR_CANCEL_FIRST_LABEL = uiText('Save or cancel your changes first.');
export const EDIT_WAITING_MESSAGE = EDIT_UNAVAILABLE_REASONS.agent_working;
export const READY_TO_EDIT_LABEL = uiText('Ready to edit');
export const CHANGES_DISCARDED_LABEL = uiText('Changes discarded');

export const SAVE_FAILED_MESSAGE = uiText('Couldn\u2019t save your changes.');
export const TRY_AGAIN_LABEL = uiText('Try again.');
export const CANCEL_AND_ASK_MESSAGE = uiText('Cancel them, then ask the agent to make the same changes.');
export const EDIT_ACCESS_LOST_MESSAGE = uiText('You may no longer be able to edit this artifact.');
export const EDIT_BEHIND_MESSAGE = uiText('This artifact changed. Save to overwrite that change, or Cancel to see it.');

export const DRAFT_READ_ONLY_MESSAGE = uiText('You can\u2019t edit this artifact right now, so the draft can\u2019t be saved.');
export const DRAFT_UNREADABLE_MESSAGE = uiText('The draft couldn\u2019t be read, so nothing was saved. Try again.');
export const DRAFT_CHANGED_MESSAGE = uiText('The draft changed since it was shown, so nothing was saved. Look it over and save again.');
export const DRAFT_GONE_MESSAGE = uiText('This draft was already saved or discarded.');
export const DRAFT_PARTLY_SAVED_MESSAGE = uiText('Saving stopped partway, so the artifact may be partly changed. Press Save again to finish.');
export const DRAFT_DISCARD_FAILED_MESSAGE = uiText('Couldn\u2019t discard the draft. Try again.');
export const DRAFT_START_FAILED_MESSAGE = uiText('Couldn\u2019t start the draft. Pick a format in Properties again.');
export const DRAFT_BEHIND_MESSAGE =
  uiText('This artifact changed after the draft was made. Save replaces that change with the draft. Cancel discards the draft and keeps the change.');
export const DRAFT_SHOWN_MESSAGE = uiText('Showing the draft. Only people who can edit can see it until you save.');
export const DRAFT_HIDDEN_MESSAGE = uiText('Showing the saved artifact.');
export const DRAFT_DISCARDED_LABEL = uiText('Draft discarded');
export const REQUEST_CANCELED_LABEL = uiText('Request canceled');
export const CANCEL_REQUEST_FAILED_MESSAGE = uiText('Couldn\u2019t cancel the request. Try again.');
export const DRAFT_READY_MESSAGE = uiText('The draft is ready to save or cancel.');
export const DRAFT_WORKING_LABEL = uiText('The agent is working');

export const DRAFT_PICK_FORMAT_MESSAGE = uiText('Pick a format for a new draft. Nothing changes until you save.');
export const DRAFT_PICK_FORMAT_REPLACES_MESSAGE =
  uiText('Pick a format for a new draft to replace your current one. Nothing else changes until you save.');
export const REMIX_FORMAT_TITLE = uiText('Format');
export const VIEW_DRAFT_LABEL = uiText('View draft');

export function draftWaitingMessage(name: string): string {
  return name === '' ? uiText('Someone else has a draft waiting.') : uiFormat`${name} has a draft waiting.`;
}

export type DraftQuestion = 'save' | 'discard';

/**
 * The save / discard dialog's title; `whose` is null for the viewer's own draft (the shared draft asks before it is
 * published), "" when the owner's name is unknown.
 */
export function draftQuestionTitle(what: DraftQuestion, whose: string | null): string {
  if (what === 'save') return whose === null ? uiText('Publish this draft?') : whose ? uiFormat`Save ${whose}\u2019s draft?` : uiText('Save someone else\u2019s draft?');
  if (whose === null) return uiText('Discard this draft?');
  return whose === '' ? uiText('Discard someone else\u2019s draft?') : uiFormat`Discard ${whose}\u2019s draft?`;
}

export const DRAFT_SAVE_DESCRIPTION = uiText('Everyone with access will see it. The agent may still be working on it in the chat it came from.');
export const DRAFT_DISCARD_DESCRIPTION = uiText('The artifact stays as it is. The draft can\u2019t be brought back.');
export const KEEP_DRAFT_LABEL = uiText('Keep draft');
export const DISCARD_LABEL = uiText('Discard');

export const ASK_AGENT_LABEL = uiText('Ask the agent');
export const CONVERT_TITLE = uiText('Ask the agent to make this artifact editable?');
export const CONVERT_DESCRIPTION = uiText('This artifact can\u2019t be edited by hand yet. Ask the agent to rewrite it so it can be.');
export const NOT_NOW_LABEL = uiText('Not now');
export const KEEP_EDITING_LABEL = uiText('Keep editing');
export const ASK_TITLE = uiText('Save your changes first?');
export const DISCARD_AND_ASK_LABEL = uiText('Discard and ask');
export const SAVE_AND_ASK_LABEL = uiText('Save and ask');

export function discardTitle(title: string): string {
  return uiFormat`Discard your changes to ${title}?`;
}

export function discardDescription(count: number): string {
  return count === 1 ? uiFormat`${count} change hasn\u2019t been saved.` : uiFormat`${count} changes haven\u2019t been saved.`;
}

export function askDescription(count: number): string {
  return count === 1
    ? uiText('The agent works from the saved artifact, so it won\u2019t see your 1 unsaved change.')
    : uiFormat`The agent works from the saved artifact, so it won\u2019t see your ${count} unsaved changes.`;
}

/** The reference the agent reads to make an older page editable by hand. */
export const ONE_WRITER_REFERENCE_PATH = 'reference/one-writer.md';

/** Sent to the agent when the person asks for the page to be made editable by hand. */
export const MAKE_EDITABLE_REQUEST = 'Rewrite this page so it can be edited by hand. Keep what it shows and how it looks.';

/** The selection sent with {@link MAKE_EDITABLE_REQUEST}: `misparsed` when its HTML does not read back the same. */
export function describeUneditablePage(misparsed: boolean): { label: string; chip: { about: 'convert' }; text: string } {
  return {
    label: 'Make editable',
    chip: { about: 'convert' },
    text:
      'From the dashboard’s page, to make this dashboard editable. ' +
      (misparsed
        ? 'Its HTML doesn’t read back as the same page once parsed and written out again (a misnested or unclosed tag, say), so it can’t be edited by hand.'
        : 'It can’t be edited by hand as it is stored.') +
      ` See ${ONE_WRITER_REFERENCE_PATH}.`,
  };
}

/** The shared draft: publishing, discarding, seeing it and restoring it. */
export const PUBLISH_LABEL = uiText('Publish');
export const PUBLISHED_LABEL = uiText('Published');
export const PUBLISHING_LABEL = uiText('Publishing\u2026');
export const SEE_PUBLISHED_LABEL = uiText('See published');
export const SEE_DRAFT_LABEL = uiText('See draft');
export const SEE_HISTORY_LABEL = uiText('See history');
export const AUTO_PUBLISH_LABEL = uiText('Auto-publish');
export const DISCARD_DRAFT_LABEL = uiText('Discard draft');
export const REVERT_LABEL = uiText('Revert');
export const VERSION_OPTIONS_LABEL = uiText('Version options');
export const DRAFT_OPTIONS_LABEL = uiText('Draft options');
export const DRAFT_SEEN_BY_ALL_LABEL = uiText('Everyone with access can see this draft');
export const REVERT_TITLE = uiText('Revert to the previous version?');
export const AUTO_PUBLISH_TITLE = uiText('Turn on auto-publish?');
export const AUTO_PUBLISH_DESCRIPTION = uiText('Unpublished changes go live now. After that, edits go live automatically.');
export const TURN_ON_LABEL = uiText('Turn on');
export const AUTO_PUBLISH_FAILED_MESSAGE = uiText('Couldn\u2019t change auto-publish.');
export const YOU_LABEL = 'you';
export const AGENT_LABEL = uiText('the agent');
export const SOMEONE_ELSE_LABEL = uiText('someone else');
export const SOMEONE_LABEL = uiText('Someone');

export const SHARED_SHOWN_MESSAGE = uiText('Showing the draft.');
export const SHARED_HIDDEN_MESSAGE = uiText('Showing the published artifact.');
export const SHARED_READY_MESSAGE = uiText('The draft is ready to publish or discard.');
export const SHARED_BEHIND_MESSAGE =
  uiText('This artifact changed after the draft was started. Look the draft over before you publish, since it may undo that change.');
export const SHARED_READ_ONLY_MESSAGE = uiText('You can\u2019t edit this artifact right now, so the draft can\u2019t be published.');
export const SHARED_UNREADABLE_MESSAGE = uiText('The draft couldn\u2019t be read, so nothing was published. Try again.');
export const SHARED_CHANGED_MESSAGE = uiText('The draft changed since it was shown, so nothing was published. Look it over and publish again.');
export const SHARED_GONE_MESSAGE = uiText('This draft was already published or discarded.');
export const SHARED_PARTLY_PUBLISHED_MESSAGE = uiText('Publishing stopped partway, so the artifact may be partly changed. Publish again to finish.');
export const SHARED_AGENT_WORKING_MESSAGE = uiText('The agent is working. You can publish when it\u2019s done.');
export const SHARED_OTHERS_HOLD_MESSAGE =
  uiText('The draft also has someone else\u2019s changes, so it wasn\u2019t published automatically. You can still publish it.');
export const SHARED_LEFT_MESSAGE = uiText('Someone changed the draft in the meantime. Their changes are still in it.');
export const STEP_MOVED_MESSAGE = uiText('Someone has changed the draft since, so it was left as it is.');
export const STEP_FAILED_MESSAGE = uiText('Couldn\u2019t change the draft. Try again.');
export const CHANGE_UNDONE_LABEL = uiText('Change undone');
export const CHANGE_REDONE_LABEL = uiText('Change redone');
export const DRAFT_DISCARDED_TOAST = uiText('Draft discarded.');
export const DRAFT_RESTORED_MESSAGE = uiText('Draft restored.');
export const DRAFT_RESTORE_FAILED_MESSAGE = uiText('Couldn\u2019t restore the draft. Try again from History.');
export const DRAFT_RESTORE_GONE_MESSAGE = uiText('This draft was already restored, or is too old to restore.');
export const REPLACE_NEWER_TITLE = uiText('Replace newer changes in the draft?');
export const REPLACE_NEWER_DESCRIPTION = uiText('The draft has changes to the same parts. Restoring replaces them, and they can\u2019t be brought back.');
export const KEEP_NEWER_LABEL = uiText('Keep newer changes');
export const RESTORE_DRAFT_LABEL = uiText('Restore');
export const UNDO_TOAST_LABEL = uiText('Undo');
export const REVERTED_LABEL = uiText('Restored.');
export const REVERT_MOVED_MESSAGE = uiText('This artifact just changed, so nothing was reverted. Try again.');
export const OPEN_DRAFT_LABEL = uiText('Draft');
export const PAGE_CHANGED_ELSEWHERE_MESSAGE = uiText('Someone else changed this page. Your edits are still here, unsaved. Copy what you need before discarding them.');

/** "{when} by {name}" for the version menu's heading. */
export function versionMadeBy(when: string, name: string): string {
  return name === '' ? when : uiFormat`${when} by ${name}`;
}

/** What the question before reverting says under its title. */
export function revertDescription(version: string): string {
  return uiFormat`${version}. Everyone will see it.`;
}

/** The toast when someone else settles the shared draft. */
export function sharedSettledMessage(what: 'saved' | 'discarded', left: boolean, name: string): string {
  if (what === 'saved') return uiFormat`${name} published the draft.`;
  return left ? uiFormat`${name} discarded the draft. Some changes are still in it.` : uiFormat`${name} discarded the draft.`;
}

/** What the publish / discard question says; `names` is null without others' changes, "" when their names are unknown. */
export function sharedQuestionDescription(what: DraftQuestion, names: string | null): string {
  if (what === 'save') {
    return names ? uiFormat`It holds changes by ${names}. Everyone with access will see them.` : uiText('It holds other people\u2019s changes. Everyone with access will see them.');
  }
  if (names === null) return uiText('The artifact stays as it is. The draft can be restored from History.');
  return names === ''
    ? uiText('It holds other people\u2019s changes. The artifact stays as it is, and the draft can be restored from History.')
    : uiFormat`It holds changes by ${names}. The artifact stays as it is, and the draft can be restored from History.`;
}

/** A discarded draft's row in History. */
export function discardedDraftTitle(name: string): string {
  return uiFormat`${name} discarded a draft`;
}

/** The spoken name of a discarded draft's Restore button. */
export function restoreDraftLabel(when: string): string {
  return uiFormat`Restore the draft from ${when}`;
}

/** Why the remix formats wait. */
export const REMIX_SHARED_HELD_MESSAGE = uiText('Publish or discard the draft to pick a format.');
export const REMIX_STYLE_HELD_MESSAGE = uiText('Save or cancel your style changes to pick a format or change the design system.');
