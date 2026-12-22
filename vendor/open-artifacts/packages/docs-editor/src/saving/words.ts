import { type SyncStatus, cutWords } from '../sync/tab-sync.ts';
import { KEPT_TRAY_WORDS } from './kept-words.ts';

/**
 * `outdated`: the page's server no longer has the page open, and a reload saves what waits; `outdated_unkept`: the
 * same, but what waits is only on the page.
 */
export type SaveBannerKind = 'offline' | 'unsaved' | 'stopped' | 'outdated' | 'outdated_unkept';

/** The banner a tab's save state calls for, if any: none while saving goes well. `outdated`: the doc's `outdated` (its server no longer has the page open). */
export function bannerFor(status: SyncStatus | undefined, outdated?: { kept: boolean } | null): SaveBannerKind | null {
  if (outdated) return outdated.kept ? 'outdated' : 'outdated_unkept';
  if (status === 'stopped') return 'stopped';
  if (status === 'unsaved') return 'unsaved';
  if (status === 'reconnecting') return 'offline';
  return null;
}

export const BANNER_WORDS: Record<SaveBannerKind, string> = {
  offline: 'Connection lost. Keep this tab open to sync changes when you go online.',
  unsaved: 'Some edits aren’t saved. They’re only on this page, so keep it open.',
  stopped:
    'Saving has stopped. Your recent edits are only on this page, and reloading may lose or change some of them. Copy what you need, then reload.',
  outdated: 'This page is out of date, so it can’t save: Open Artifacts restarted or closed this doc. Reload to keep editing. Edits that weren’t saved are kept in this browser and saved after the reload.',
  outdated_unkept: 'This page is out of date, so it can’t save: Open Artifacts restarted or closed this doc. Your recent edits are only on this page. Copy what you need, then reload.',
};

export const RELOAD_WORDS = { title: 'Reload this page?', description: 'What it shows now may not come back. Copy what you need first.' };

// ---- a locked doc ----------------------------------------------------------------------------------------------------

export const LOCKED_WORDS = 'This document is locked; nobody can edit it until an owner unlocks it.';

export const READ_ONLY_WORDS = 'Read-only — locked file or view-only access';

/** The lock banner's title. */
export const lockedByWords = (name: string | undefined): string => (name ? `Locked by ${name}` : 'Locked');

export const LOCK_MENU_WORDS = { lock: 'Lock document', unlock: 'Unlock document', locked: 'Document locked', unlocked: 'Document unlocked' };

// ---- edits the server would not take ---------------------------------------------------------------------------------

export const TOO_LARGE_WORDS = {
  title: 'That change is over a size limit, so it wasn’t saved.',
  description: 'This document is at its size limit; remove something before adding more.',
};

/**
 * The notice for edits a tab dropped: `whole` the words they would have added (quoted cut short), `reason` the refusal
 * no retry gets past, `kept` whether the words are kept at the top of the page. Pure.
 */
export function droppedNotice(whole: string, reason?: string, kept = false): { title: string; description: string } {
  const words = cutWords(whole);
  const where = kept && words ? ` ${KEPT_TRAY_WORDS.kept}` : '';
  if (reason === 'doc_too_large') return where ? { ...TOO_LARGE_WORDS, description: TOO_LARGE_WORDS.description + where } : TOO_LARGE_WORDS;
  if (reason === 'locked') return { title: words ? 'Some words weren’t saved' : 'Not saved', description: words ? `“${words}” wasn’t saved. ${LOCKED_WORDS}${where}` : LOCKED_WORDS };
  return { title: 'Some words weren’t saved', description: `“${words}” couldn’t be saved: the text it went into had changed.${where}` };
}

// ---- an undo or redo that couldn't be saved --------------------------------------

export type RescueState = 'asking' | 'restoring' | 'restored' | 'not_seen' | 'changed_since' | 'refused';

/** The button that saves what the page shows over the saved tab, in the dialog and on the banner. */
export const SAVE_DOCUMENT = 'Save document';

const ASKING = {
  title: 'Some text isn’t saved',
  body: 'Unless you save it, text from your undo or redo will be missing from the document once you reload or close this page. Saving replaces the saved document with what you see on this page, for everyone with access.',
};

export const RESCUE_WORDS: Record<RescueState, { title: string; body: string }> = {
  asking: ASKING,
  restoring: ASKING,
  restored: { title: 'Document saved', body: 'Your text is saved again. Reload the page to keep editing.' },
  not_seen: {
    title: 'Don’t reload yet',
    body: 'The save was sent, but this page can’t confirm that everything is saved. The text here may be the only whole copy. Close this, copy what you need, then reload and check the document.',
  },
  changed_since: {
    title: 'Not saved',
    body: 'Something changed while you were deciding, so the save wasn’t made. Some text may be only on this screen. Copy what you need before you reload.',
  },
  refused: {
    title: 'Not saved',
    body: 'The document couldn’t be saved and wasn’t changed. Some text is only on this screen. Copy what you need before you reload.',
  },
};

/** The question when what the page shows holds suggestions: they reach only some of the people who can open it. */
export const RESCUE_WITH_SUGGESTIONS = {
  body: 'Unless you save it, text from your undo or redo will be missing from the document once you reload or close this page. Saving replaces the saved document with what you see on this page.',
  who: 'People who can edit or comment will see what you save, but people with view-only access may not be able to open the document.',
};

export const RESCUE_RETRY_WORDS = ` To try again, close this dialog, then choose “${SAVE_DOCUMENT}” at the top of the page.`;

/** The banner over a tab that stopped saving while what the page shows can still be saved. */
export const STOPPED_SAVABLE_WORDS = `This page stopped saving and is read-only. Copy what you need, then choose “${SAVE_DOCUMENT}” before you reload, or you may lose text.`;

/**
 * What the rescue dialog says in `state`; `retry`: the banner's “Save document” stands; `suggestions`: what the page
 * shows holds suggestions, and the question says who will see them. Pure.
 */
export function rescueWords(state: RescueState, retry: boolean, suggestions = false): { title: string; body: string; who?: string } {
  const words = RESCUE_WORDS[state];
  if ((state === 'asking' || state === 'restoring') && suggestions) return { title: words.title, body: RESCUE_WITH_SUGGESTIONS.body, who: RESCUE_WITH_SUGGESTIONS.who };
  return state === 'refused' && retry ? { title: words.title, body: `${words.body}${RESCUE_RETRY_WORDS}` } : words;
}
