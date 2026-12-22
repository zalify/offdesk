/**
 * Comments on the design system, on the editor kit's comments controller
 * (`createComments`, the one every editor uses). The host stores the threads
 * (the `comments` capability); `lib/comment-anchors.ts` says what each is on.
 * Commenters and up write.
 *
 * Comment mode (the Shell's Comment button or the top bar's) turns clicks on
 * tokens, styles, components, assets and sections into new threads: the
 * shared composer opens at the item's pin. Every thread has a numbered pin
 * beside its item (`components/Comments.tsx`). The annotation tools draw on
 * the pages (`annotate.ts`): marks hang on the item they are drawn round.
 *
 * The controller's anchor is a {@link CommentTarget} (a wrapped
 * `SystemAnchor`), because its draft uses `null` for "no draft" while a
 * `SystemAnchor` uses it for the whole system.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { itemLabel } from '../i18n/items.ts';
import { canSendComment, createComments } from '@openartifactsai/editor-kit';
import type { CommentThread, JsonRecord } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { anchorLabel, parseAnchor, serializeAnchor, type SystemAnchor } from '../lib/comment-anchors.ts';
import { focusTarget, useView } from '../state/view.ts';
import { useAgent } from './agent.ts';
import { forgetChoice, pinPointOf, systemAnnotate, systemPlace, watchWaitingMarks } from './annotate.ts';
import { maybeSession, session } from './session.ts';

export { anchorLabel, openCount, parseAnchor, serializeAnchor, threadsByAnchor, type SystemAnchor } from '../lib/comment-anchors.ts';

/** What a thread is on, as the comments controller holds it. */
export interface CommentTarget {
  anchor: SystemAnchor;
}

/** Where a thread sits, for the agent. */
function locationOf(anchor: SystemAnchor): JsonRecord {
  if (!anchor) return { section: 'overview' };
  const target = focusTarget(anchor);
  return { kind: anchor.kind, name: anchor.name, ...(anchor.family ? { family: anchor.family } : {}), section: target.section };
}

/** Shows the item a thread is on: its page first (a file opened in Files), then the item scrolled into view. */
function showItem(anchor: SystemAnchor): void {
  if (!anchor) return;
  const target = focusTarget(anchor);
  const view = useView.getState();
  if (anchor.kind === 'file') view.openFile(anchor.name);
  else if (target.section === 'files') view.openFile(null);
  else view.go(target.section, target.anchor);
  if (anchor.kind !== 'page') view.setFocus(anchor);
}

export const systemComments = createComments<CommentTarget>({
  labels: { uiText, uiFormat },
  notify: (message) => toast.add(message),
  parse: (text) => ({ anchor: parseAnchor(text) }),
  serialize: (target) => serializeAnchor(target.anchor),
  label: (target) => anchorLabel(target.anchor),
  displayLabel: (target) => itemLabel(target.anchor),
  location: (target) => locationOf(target.anchor),
  // A row of the "All comments" panel: the item comes into view, and the card opens at its pin.
  reveal(target) {
    showItem(target.anchor);
    // An item that no longer has a pin needs the fallback card, which is
    // hidden while the list is open.
    const comments = useComments.getState();
    if (comments.listOpen && !pinPointOf(target.anchor)) comments.setListOpen(false);
  },
  canComment: () => maybeSession()?.viewer.role !== 'viewer',
  onModeChange(on) {
    if (!on) closeComments();
  },
  place: (target) => systemPlace(target.anchor),
  annotate: {
    ...systemAnnotate,
    anchorOf: (box) => ({ anchor: systemAnnotate.anchorOf(box) }),
    boxOf: (target, space) => systemAnnotate.boxOf(target.anchor, space),
  },
  canSendToAgent: () => canSendComment(maybeSession(), useAgent.getState().status),
  canRemove: () => maybeSession()?.canRemoveComments ?? false,
  agentName: () => useAgent.getState().status.name || uiText('the agent'),
  agentWakesIdle: () => useAgent.getState().status.wakesIdle,
  agentUnowned: () => useAgent.getState().status.unowned,
  noun: uiText('design system'),
  maxThreads: 500,
  // The whole system: written from the "All comments" panel, its card beside the panel.
  wholeArtifact: () => ({ anchor: null }),
  // A comment set aside shows as a pin on its item, and pressing that takes it up again.
  parksDrafts: true,
});

// The page marks go on is chosen by their first press, and chosen again once they are posted or dropped.
const marksStore = systemComments.annotate!.store;
watchWaitingMarks(() => marksStore.getState().history.present.length > 0);
marksStore.subscribe((state, previous) => {
  if (state.history.present.length === 0 && previous.history.present.length > 0) forgetChoice();
});

/** The comments store. */
export const useComments = systemComments.store;

/** True when this viewer may write comments (commenters and up). */
export const canComment = systemComments.canComment;

/** True when this viewer may hand threads to the agent. */
export const canSendToAgent = systemComments.canSendToAgent;

/** Loads the threads and keeps them current; `?comment=<id>` (the protocol's `SHELL_PARAMS.comment`) opens one. */
export async function startComments(): Promise<void> {
  const capability = session().comments ?? null;
  await systemComments.start(capability, new URLSearchParams(location.search).get('comment'));
}

/* -------------------------------------------------------------------------- */
/* The list and the items                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Opens the composer at an item's pin, for those who may comment (`undefined`: opens the "All comments" panel
 * instead; `null`, the whole system: the panel, with its composer).
 */
export function openComments(target?: SystemAnchor): void {
  const comments = useComments.getState();
  if (target === undefined || target === null) {
    comments.setListOpen(true);
    if (target === null && canComment()) systemComments.composeWhole();
    return;
  }
  if (canComment()) comments.setDraft({ anchor: target });
}

/** Closes the open card and the composer. */
export function closeComments(): void {
  const comments = useComments.getState();
  comments.setDraft(null);
  comments.setActive(null);
}

/** Shows the item a thread is on, and opens the thread. */
export function revealThread(thread: CommentThread): void {
  systemComments.reveal(thread);
}

/** Moves a thread to another item (its token was renamed). */
export async function moveThread(id: string, anchor: SystemAnchor): Promise<void> {
  await systemComments.move(id, { anchor });
}

/** Hands every open thread not yet sent to the agent. */
export const sendAllToAgent = systemComments.sendAllToAgent;
